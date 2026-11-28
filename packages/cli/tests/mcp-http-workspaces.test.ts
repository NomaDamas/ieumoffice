import { existsSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { assertAllowed } from '../src/fs'
import { trackBackgroundJob } from '../src/pdf-jobs'
import { FileStore } from '../src/mcp/files'
import { createHttpWorkspaces } from '../src/mcp/http-workspaces'
import { attachOutputs, materializeInputs } from '../src/mcp/remote'
import type { McpContext, Outcome } from '../src/mcp/run'
import type { ResolvedTool } from '../src/mcp/tools'

vi.mock('../src/cli', () => ({}))

const BASE = 'http://localhost:3001'
const FOLDER_LIMIT = 10
const LINK_LIMIT = 100

const good = (detail: Record<string, unknown> = {}, output_path?: string): Outcome => ({
  ok: { status: 'ok', command: 'test', summary: 'done', detail, output_path },
})

const bad = (message: string): Outcome => ({
  error: { status: 'error', command: 'test', code: 1, error: 'invalid_argument', message },
})

function outputLink(outcome: Outcome): string {
  const ok = outcome.ok
  if (ok && 'output_url' in ok && typeof ok.output_url === 'string') return ok.output_url
  throw new Error('the tool did not publish an output URL')
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

const inputTool = {
  positionals: [{ key: 'file', description: 'source file' }],
  params: [],
} as unknown as ResolvedTool

describe('modern HTTP workspaces', () => {
  let files: FileStore
  let workspaces: ReturnType<typeof createHttpWorkspaces>
  let ctx: McpContext

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(1000)
    files = new FileStore(mkdtempSync(join(tmpdir(), 'ieum-workspaces-test-')), LINK_LIMIT)
    workspaces = createHttpWorkspaces(files, { ttlMs: FOLDER_LIMIT, maxDecks: 2 })
    ctx = {
      cwd: files.root,
      scratchDir: files.root,
      log: () => {},
      mode: 'http',
      files,
      baseUrl: BASE,
      env: { GENOFFICE_ALLOWED_ROOTS: files.root },
    }
  })

  afterEach(() => {
    workspaces.close()
    files.dispose()
    vi.useRealTimers()
  })

  const call = (
    name: string,
    args: Record<string, unknown>,
    invoke: (args: Record<string, unknown>, ctx: McpContext) => Promise<Outcome>,
  ) =>
    workspaces.scope(name, args, ctx, invoke, (outcome, callCtx, present) => {
      if (outcome.ok) attachOutputs(outcome.ok, callCtx)
      return present?.(outcome) ?? outcome
    })

  function start() {
    let workspace = ''
    return call('deck_start', { dir: 'shared display name' }, async (args, callCtx) => {
      workspace = String(args.dir)
      expect(assertAllowed(workspace, callCtx.env, 'write')).toBe(workspace)
      return good({ deck: workspace, pages: [{ file: join(workspace, 'pages', '01.json') }] })
    }).then(({ ok }) => ({ id: String(ok?.detail?.deck), workspace, ok }))
  }

  it('publishes a new handle for each successful start and scrubs failed starts', async () => {
    let failedDir = ''
    const failed = await call('deck_start', { dir: 'same' }, async (args) => {
      failedDir = String(args.dir)
      return bad('Invalid outline: ' + join(failedDir, 'outline.json'))
    })
    expect(failed.error?.message).not.toContain(failedDir)
    expect(existsSync(failedDir)).toBe(false)

    const first = await start()
    const second = await start()
    expect(first.id).toMatch(/^deck-[0-9a-f]{32}$/)
    expect(first.id).not.toBe(second.id)
    expect(first.ok?.detail?.pages).toEqual([{ file: join('pages', '01.json') }])
    expect(() => assertAllowed(first.workspace, ctx.env, 'read')).toThrow()

    const unreachable = vi.fn(async () => good())
    expect((await call('deck_start', { dir: 'third' }, unreachable)).error?.error).toBe(
      'resource_limit',
    )
    expect((await call('deck_page', { dir: 'bad handle' }, unreachable)).error?.error).toBe(
      'invalid_argument',
    )
    expect(
      (await call('deck_page', { dir: 'deck-' + '0'.repeat(32) }, unreachable)).error?.error,
    ).toBe('file_not_found')
    expect(unreachable).not.toHaveBeenCalled()
  })

  it('serializes later changes to a handle across requests', async () => {
    const { id, workspace } = await start()
    const held = deferred<Outcome>()
    const firstStarted = deferred<void>()
    const first = call('deck_page', { dir: id }, async (args, callCtx) => {
      expect(args.dir).toBe(workspace)
      expect(assertAllowed(join(workspace, 'page.json'), callCtx.env, 'write')).toBe(
        join(workspace, 'page.json'),
      )
      firstStarted.resolve()
      return held.promise
    })
    await firstStarted.promise
    const secondInvocation = vi.fn(async (args) => good({ deck: args.dir }))
    const second = call('deck_page', { dir: id }, secondInvocation)
    await Promise.resolve()
    expect(secondInvocation).not.toHaveBeenCalled()
    held.resolve(good({ deck: workspace }))
    await first
    expect((await second).ok?.detail?.deck).toBe(id)
  })

  it('retains the live link after the deck handle expires and keeps a stable link across updates', async () => {
    const { id, workspace } = await start()
    const builtPath = join(workspace, 'deck.pptx')
    const build = await call('deck_build', { dir: id }, async () => {
      writeFileSync(builtPath, 'original')
      return good({ deck: workspace, next: 'slides_render ' + builtPath }, builtPath)
    })
    const link = outputLink(build)
    expect(link).toMatch(/^http.*\/files\//)
    expect(build.ok?.detail?.next).toContain(link)
    expect(build.ok?.detail?.next).not.toContain(workspace)
    expect(build.ok?.output_path).toBe('deck.pptx')

    const replaced = await call('deck_replace', { dir: id, pptx: link }, async (args) => {
      expect(args.pptx).toBe(builtPath)
      writeFileSync(builtPath, 'updated')
      return good({ next: 'slides_render ' + builtPath }, builtPath)
    })
    expect(outputLink(replaced)).toBe(link)
    vi.setSystemTime(1011)
    const expired = await call('deck_build', { dir: id }, async () => good())
    expect(expired.error?.error).toBe('file_not_found')
    const linked = await call('info', { file: link }, async (args, callCtx) => {
      await materializeInputs(inputTool, args, callCtx)
      const read = assertAllowed(String(args.file), callCtx.env, 'read')
      return good({ text: readFileSync(read, 'utf-8') })
    })
    expect(linked.ok?.detail?.text).toBe('updated')
    expect(() => assertAllowed(builtPath, ctx.env, 'read')).toThrow()
  })

  it('rejects unauthorized deck outputs but keeps the external URL policy for other tools', async () => {
    const { id, workspace } = await start()
    const other = await start()
    const output = join(other.workspace, 'deck.pptx')
    writeFileSync(output, 'other')
    const foreign = files.urlFor(files.expose(output), BASE)
    const invoke = vi.fn(async () => good())
    expect((await call('deck_replace', { dir: id, pptx: foreign }, invoke)).error?.error).toBe(
      'invalid_argument',
    )
    expect(
      (await call('deck_build', { dir: id, out: join(workspace, 'deck.pptx') }, invoke)).error
        ?.error,
    ).toBe('invalid_argument')
    expect(
      (await call('deck_build', { dir: id, out: join('..', 'elsewhere.pptx') }, invoke)).error
        ?.error,
    ).toBe('invalid_argument')
    expect(invoke).not.toHaveBeenCalled()
    symlinkSync(
      other.workspace,
      join(workspace, 'linked'),
      process.platform === 'win32' ? 'junction' : 'dir',
    )
    expect(
      (await call('deck_build', { dir: id, out: join('linked', 'deck.pptx') }, invoke)).error
        ?.error,
    ).toBe('invalid_argument')
    expect(invoke).not.toHaveBeenCalled()

    const local = await import('node:http')
    const server = local.createServer((_req, res) => res.end('server on another origin'))
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
    try {
      const port = (server.address() as { port: number }).port
      const external = foreign.replace(BASE, 'http://127.0.0.1:' + port)
      const result = await call('info', { file: external }, async (args, callCtx) => {
        await materializeInputs(inputTool, args, callCtx)
        return good({ text: readFileSync(String(args.file), 'utf-8') })
      })
      expect(result.ok?.detail?.text).toBe('server on another origin')
      expect((await call('deck_replace', { dir: id, pptx: external }, invoke)).error?.error).toBe(
        'invalid_argument',
      )
    } finally {
      await new Promise<void>((done, reject) =>
        server.close((error) => (error ? reject(error) : done())),
      )
    }
  })

  it('keeps an expired upload during an active read without keeping its URL or deleting other links', () => {
    const upload = files.uploadTarget('source.pdf')
    writeFileSync(upload, 'source bytes')
    const stored = files.expose(upload)
    const release = files.pin(upload)
    const sibling = join(dirname(upload), 'output.pdf')
    vi.setSystemTime(1060)
    writeFileSync(sibling, 'output bytes')
    const output = files.expose(sibling)
    vi.setSystemTime(1101)
    files.sweep()
    expect(files.get(stored.id)).toBeUndefined()
    expect(readFileSync(upload, 'utf-8')).toBe('source bytes')
    release()
    expect(readFileSync(sibling, 'utf-8')).toBe('output bytes')
    vi.setSystemTime(1161)
    files.sweep()
    expect(files.get(output.id)).toBeUndefined()
    expect(existsSync(dirname(upload))).toBe(false)
  })

  it.each([
    ['pdf_translate', 'pdf_status', 'report.pdf'],
    ['epub_translate', 'epub_status', 'report.epub'],
  ])(
    'keeps approved %s input through ordinary URL expiry for status only',
    async (startTool, statusTool, name) => {
      const upload = files.uploadTarget(name)
      writeFileSync(upload, 'original bytes')
      const stored = files.expose(upload)
      const source = files.urlFor(stored, BASE)
      const finished = deferred<unknown>()
      let sourcePath = ''
      let resultPath = ''
      await call(startTool, { file: source, yes: true, to: 'en' }, async (args, callCtx) => {
        await materializeInputs(inputTool, args, callCtx)
        sourcePath = String(args.file)
        resultPath = join(dirname(sourcePath), 'translated.' + name.split('.').at(-1))
        trackBackgroundJob({ handle: { cancel: () => {} }, finished: finished.promise })
        return good({ started: true })
      })
      vi.setSystemTime(1101)
      files.sweep()
      expect(files.get(stored.id)).toBeUndefined()
      expect(readFileSync(sourcePath, 'utf-8')).toBe('original bytes')

      await expect(
        call('info', { file: source }, async (args, callCtx) => {
          await materializeInputs(inputTool, args, callCtx)
          return good()
        }),
      ).rejects.toThrow('expired')
      writeFileSync(resultPath, 'translated bytes')
      finished.resolve({ detail: { outputs: [resultPath] } })
      await finished.promise

      const statusResult = await call(statusTool, { file: source }, async (args, callCtx) => {
        await materializeInputs(inputTool, args, callCtx)
        expect(assertAllowed(String(args.file), callCtx.env, 'read')).toBe(sourcePath)
        return good({ translations: [{ lang: 'en', job: { outputs: [resultPath] } }] })
      })
      const job = (
        statusResult.ok?.detail?.translations as {
          job: { outputs: string[]; output_urls: { path: string; url: string }[] }
        }[]
      )[0]!.job
      expect(job.outputs).toEqual([resultPath])
      expect(job.output_urls).toEqual([
        { path: resultPath, url: expect.stringContaining('/files/') },
      ])
      const reused = await call(
        'info',
        { file: job.output_urls[0]!.url },
        async (args, callCtx) => {
          await materializeInputs(inputTool, args, callCtx)
          return good({ text: readFileSync(String(args.file), 'utf-8') })
        },
      )
      expect(reused.ok?.detail?.text).toBe('translated bytes')

      vi.setSystemTime(1202)
      files.sweep()
      await expect(
        call(statusTool, { file: source }, async (args, callCtx) => {
          await materializeInputs(inputTool, args, callCtx)
          return good()
        }),
      ).rejects.toThrow('expired')
      expect(existsSync(sourcePath)).toBe(false)
      expect(existsSync(resultPath)).toBe(false)
    },
  )
})
