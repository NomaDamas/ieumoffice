import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { basename, extname, join } from 'node:path'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { realizedPath, setMcpPathAccess } from '../fs'
import { CliError, toJsonError, type JsonOk } from '../result'
import { fetchToFile, isHttpUrl, mimeOf, ownFileId } from './files'
import type { McpContext, Outcome } from './run'
import { PATH_KEYS, type ResolvedTool } from './tools'

/**
 * What changes when the client is on another machine (http mode): URL inputs
 * are fetched onto this side first, a missing `out` lands in the session
 * scratch directory, and every file a tool wrote is handed back as a download
 * URL plus, when small, the bytes themselves.
 */

const INLINE_MAX_BYTES = 2 * 1024 * 1024

export async function materializeInputs(
  tool: ResolvedTool,
  args: Record<string, unknown>,
  ctx: McpContext,
): Promise<void> {
  const keys = [
    ...(tool.positionals ?? []).filter((p) => PATH_KEYS.has(p.key)).map((p) => p.key),
    ...tool.params.filter((p) => p.kind === 'string' && PATH_KEYS.has(p.option)).map((p) => p.key),
  ]
  for (const key of keys) {
    const value = args[key]
    if (typeof value !== 'string') continue
    if (ctx.fileInput) args[key] = await ctx.fileInput(value, key)
    else if (isHttpUrl(value)) {
      args[key] = await inputFile(value, ctx)
    }
  }
}

async function inputFile(
  value: string,
  ctx: McpContext,
  hold?: (path: string) => void,
): Promise<string> {
  const fileId = ownFileId(value, ctx.baseUrl)
  if (!fileId || !ctx.files) return fetchToFile(value, ctx.scratchDir)
  const stored = ctx.files.live(fileId)
  if (!stored) throw new Error('the file URL has expired; upload the input again')
  hold?.(stored.path)
  return stored.path
}

/** Give one legacy tool call access to verified file URLs without changing its shared session. */
export async function withLegacyHttpInputs<T>(
  ctx: McpContext,
  invoke: (call: McpContext) => Promise<T>,
): Promise<T> {
  if (ctx.mode !== 'http' || ctx.fileInput || !ctx.files) return invoke(ctx)
  const files = ctx.files
  const env = { ...ctx.env }
  const granted = new Set<string>()
  const releases: (() => void)[] = []
  setMcpPathAccess(env, undefined, granted)
  const call: McpContext = {
    ...ctx,
    env,
    fileInput: (value) =>
      isHttpUrl(value)
        ? inputFile(value, ctx, (path) => {
            granted.add(realizedPath(path))
            releases.push(files.pin(path))
          })
        : Promise.resolve(value),
  }
  try {
    return await invoke(call)
  } finally {
    granted.clear()
    for (const release of releases) release()
  }
}

/** A remote client has no useful path to give; outputs go to the scratch dir and come back in the result. */
export function defaultOut(
  tool: ResolvedTool,
  args: Record<string, unknown>,
  ctx: McpContext,
): void {
  if (!tool.params.some((p) => p.key === 'out')) return
  if (args.out !== undefined && args.out !== null && args.out !== '') return
  const id = randomBytes(4).toString('hex')
  if (tool.command === 'render' || tool.verb === 'render') {
    args.out = join(ctx.scratchDir, `render-${id}`)
    return
  }
  if (tool.command !== 'create') return
  const type = tool.fixed?.[tool.fixed.indexOf('--type') + 1] ?? 'docx'
  const from = typeof args.from === 'string' ? basename(args.from, extname(args.from)) : ''
  args.out = join(ctx.scratchDir, `out-${id}`, `${from || 'document'}.${type}`)
}

export function urlErrorOutcome(tool: ResolvedTool, err: unknown): Outcome {
  if (err instanceof CliError) return { error: toJsonError(tool.command, err) }
  return {
    error: {
      status: 'error',
      command: tool.command,
      code: 2,
      error: 'file_not_found',
      message: err instanceof Error ? err.message : String(err),
      suggestion: 'upload the file with POST /files and pass the URL it returns',
    },
  }
}

/**
 * Adds `output_url` (and a `url` per `detail.files` / `detail.previews` entry)
 * to the envelope and returns the content blocks that carry the output file:
 * the bytes as an embedded resource when small, a resource_link otherwise.
 */
export function attachOutputs(ok: JsonOk, ctx: McpContext): CallToolResult['content'] {
  const files = ctx.files
  const base = ctx.baseUrl
  if (!files || !base) return []
  const content: CallToolResult['content'] = []
  const listed = [
    ...((ok.detail?.files as unknown[] | undefined) ?? []),
    ...((ok.detail?.previews as unknown[] | undefined) ?? []),
  ].filter((f): f is { path?: string; url?: string } => !!f && typeof f === 'object')
  for (const f of listed) {
    if (f.path && isFile(f.path)) f.url = files.urlFor(files.expose(f.path), base)
  }
  const out = ok.output_path
  if (!out || !isFile(out)) return content
  const stored = files.expose(out)
  const url = files.urlFor(stored, base)
  ;(ok as JsonOk & { output_url: string }).output_url = url
  const size = statSync(out).size
  const mimeType = mimeOf(out)
  if (size <= INLINE_MAX_BYTES) {
    content.push({
      type: 'resource',
      resource: { uri: url, mimeType, blob: readFileSync(out).toString('base64') },
    })
  } else {
    content.push({ type: 'resource_link', uri: url, name: stored.name, mimeType })
  }
  return content
}

function isFile(path: string): boolean {
  return existsSync(path) && statSync(path).isFile()
}
