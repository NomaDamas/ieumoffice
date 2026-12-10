import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { copyFileReplacing } from '@genoffice/electron-utils/atomic-write'
import { flagBool, flagString } from '../args'
import { BATCH_OPTIONS, batchCounts, batchMode, batchResult, failedBatch } from '../batch'
import { HWP_PREVIEW_CHARS, hwpText } from '../formats/hwp'
import { auditHwpx, type HwpAuditOptions } from '../formats/hwp-audit'
import { diffHwpxText } from '../formats/hwp-diff'
import { renderHwpPages, type HwpEditSession } from '../formats/hwp-edit'
import { fillHwpxForm, mapHwpxForm, type HwpFormData } from '../formats/hwp-form'
import { cloneHwpxStyle, inspectHwpxStyle } from '../formats/hwp-like'
import { extension, readInput, resolveInput, resolveOutput, writeOutput } from '../fs'
import { readOpsInput } from '../ops-input'
import { cutIndex, previewChars } from '../preview'
import type { CommandContext, CommandDef } from '../registry'
import { CliError, EXIT, type CommandResult } from '../result'

export const hwpCommand: CommandDef = {
  name: 'hwp',
  summary:
    'Read or edit a Hangul (HWP / HWPX) document with the ops the in-app AI uses, without any app process (written back in its own format).',
  usage:
    'hwp read <file.hwp|file.hwpx> [--offset n] [--full | --max-chars n] | hwp apply <file.hwp|file.hwpx> --ops <file|-> [--bibliography path] [--out path] [--force] | hwp render <file.hwp|file.hwpx> [--pages 1,2] --out <dir> | hwp check <file.hwpx> [--kind plan|letter] [--letter] [--min-pt n] [--max-pages n] [--locked path] [--terms path] [--required csv] | hwp diff <before.hwpx> <after.hwpx> | hwp form <map|fill|replace> <file.hwpx> [--data path] [--old text --new text] [--out path] [--force] | hwp like <inspect|apply> <example.hwpx> [--content path] [--out path] [--force]',
  options: [
    {
      name: 'pages',
      value: 'csv',
      description: 'render: comma-separated 1-based page numbers to export as SVG (default 1)',
    },
    {
      name: 'data',
      value: 'path',
      description: 'form fill: JSON file mapping replace, cells, below, rows, total, after, drop, drop_guides',
    },
    {
      name: 'old',
      value: 'text',
      description: 'form replace: exact source text to replace while preserving run formatting',
    },
    {
      name: 'new',
      value: 'text',
      description: 'form replace: replacement text',
    },
    {
      name: 'content',
      value: 'path',
      description: 'like apply: plain text content file with # title, > meta, Ⅰ./1./□/○/-, | table |',
    },
    {
      name: 'kind',
      value: 'plan|letter',
      description: 'check: document prose profile (plan or letter)',
    },
    {
      name: 'letter',
      description: 'check: enforce official Korean letter notation (금액·붙임·끝)',
    },
    {
      name: 'min-pt',
      value: 'n',
      description: 'check: minimum body font size in pt (default 7.5)',
    },
    {
      name: 'max-pages',
      value: 'n',
      description: 'check: maximum allowed page count',
    },
    {
      name: 'locked',
      value: 'path',
      description: 'check: text file of locked paragraphs that must remain unchanged',
    },
    {
      name: 'terms',
      value: 'path',
      description: 'check: JSON map of term variant groups to check for consistency',
    },
    {
      name: 'required',
      value: 'csv',
      description: 'check: comma-separated required headings or phrases',
    },
    {
      name: 'offset',
      value: 'n',
      description: 'read: start character (default 0)',
    },
    {
      name: 'full',
      description: 'read: the whole text, unclipped',
    },
    {
      name: 'max-chars',
      value: 'n',
      description: `read: characters to return (default ${HWP_PREVIEW_CHARS})`,
    },
    {
      name: 'ops',
      value: 'file',
      description:
        'apply: JSON array of ops, each { "op": "<name>", ...fields } (replace_text, insert_paragraphs, insert_table, fill_cells, format_text, fill_field, insert_note ...); "-" reads stdin. See `ieumoffice guide hwp`.',
    },
    {
      name: 'dry-run',
      description: 'apply: run the batch in memory and report each step without writing',
    },
    {
      name: 'bibliography',
      value: 'path',
      description:
        'apply: bibliography JSON file to use instead of the app library (hwp-bibliography.json)',
    },
    ...BATCH_OPTIONS,
    {
      name: 'out',
      value: 'path',
      description:
        'apply: write here instead of in place (.hwp or .hwpx; the extension picks the format)',
    },
    {
      name: 'force',
      description:
        'apply: overwrite an existing --out file, or write while GenOffice has the file open',
    },
  ],
  async run(args, ctx) {
    const [verb, file, second] = args.positionals
    if (verb === 'read') return read(file, args, ctx)
    if (verb === 'apply') return apply(file, args, ctx)
    if (verb === 'render') return renderCommand(file, args, ctx)
    if (verb === 'check') return check(file, args, ctx)
    if (verb === 'diff') return diff(file, second, ctx)
    if (verb === 'form') return formCommand(file, second, args, ctx)
    if (verb === 'like') return likeCommand(file, second, args, ctx)
    throw new CliError(
      EXIT.usage,
      'expected "hwp read", "hwp apply", "hwp render", "hwp check", "hwp diff", "hwp form <map|fill|replace>", or "hwp like <inspect|apply>"',
      undefined,
      {
        reason: verb === undefined ? 'missing_argument' : 'invalid_argument',
        suggestion: 'run `ieumoffice help hwp`',
      },
    )
  },
}

type Args = Parameters<CommandDef['run']>[0]

function hwpInput(
  file: string | undefined,
  ctx: CommandContext,
): { path: string; ext: 'hwp' | 'hwpx' } {
  const path = resolveInput(file, ctx)
  const ext = extension(path)
  if (ext !== 'hwp' && ext !== 'hwpx') {
    throw new CliError(EXIT.usage, `not an HWP or HWPX document: ${path}`, undefined, {
      reason: 'unsupported',
      suggestion: 'use docs read, sheet read, slides read or pdf read for other formats',
    })
  }
  return { path, ext }
}

async function read(
  file: string | undefined,
  args: Args,
  ctx: CommandContext,
): Promise<CommandResult> {
  const { path, ext } = hwpInput(file, ctx)
  const offset = parseOffset(args.flags.offset)
  const max = previewChars(args, HWP_PREVIEW_CHARS)
  let text: string
  try {
    text = await hwpText(readInput(path))
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    throw new CliError(EXIT.file, message, undefined, { reason: 'unsupported' })
  }
  if (offset > text.length) {
    throw new CliError(
      EXIT.usage,
      `--offset ${offset} is past the end of the text (${text.length} characters)`,
      { valid_range: [0, text.length] },
      { reason: 'out_of_range' },
    )
  }
  const high = text.charCodeAt(offset - 1)
  const low = text.charCodeAt(offset)
  if (high >= 0xd800 && high <= 0xdbff && low >= 0xdc00 && low <= 0xdfff) {
    throw new CliError(EXIT.usage, `--offset ${offset} splits a Unicode character`, undefined, {
      reason: 'invalid_argument',
      suggestion: `use --offset ${offset - 1} or --offset ${offset + 1}`,
    })
  }
  const end = Math.min(text.length, cutIndex(text, offset, offset + max))
  const detail: Record<string, unknown> = {
    format: ext,
    chars: text.length,
    offset,
    text: text.slice(offset, end),
  }
  if (end < text.length) {
    detail.truncated = `characters ${end}-${text.length} not read; pass --offset ${end} for the next part, or --full for everything`
    detail.next_offset = end
  }
  const part = offset > 0 || end < text.length ? `, read ${offset}-${end}` : ''
  return { summary: `${basename(path)}: ${text.length} characters${part}`, detail }
}

function parseOffset(raw: string | true | undefined): number {
  if (raw === undefined) return 0
  const n = typeof raw === 'string' ? Number(raw) : NaN
  if (!Number.isInteger(n) || n < 0) {
    throw new CliError(
      EXIT.usage,
      `--offset must be a non-negative integer (got ${raw})`,
      undefined,
      {
        reason: 'invalid_argument',
      },
    )
  }
  return n
}

/** The ops of `--ops`: a JSON array, or `{ "ops": [...] }`. */
export function hwpOpsOf(args: Args, ctx: CommandContext): unknown[] {
  const { text, source } = readOpsInput(args, ctx)
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (err) {
    throw new CliError(
      EXIT.usage,
      `${source}: not valid JSON (${(err as Error).message})`,
      undefined,
      { reason: 'invalid_json' },
    )
  }
  const ops = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object' && Array.isArray((parsed as { ops?: unknown }).ops)
      ? (parsed as { ops: unknown[] }).ops
      : null
  if (!ops?.length) {
    throw new CliError(EXIT.usage, `${source}: expected a non-empty array of ops`, undefined, {
      reason: 'invalid_argument',
      suggestion: 'run `ieumoffice guide hwp` for the ops',
    })
  }
  return ops
}

/** `hwp` or `hwpx` for an output path; anything else is refused before any work. */
export function hwpOutputFormat(path: string): 'hwp' | 'hwpx' {
  const ext = extension(path)
  if (ext !== 'hwp' && ext !== 'hwpx') {
    throw new CliError(EXIT.usage, `--out must end in .hwp or .hwpx: ${path}`, undefined, {
      reason: 'invalid_argument',
      suggestion: 'name the output <name>.hwp or <name>.hwpx',
    })
  }
  return ext
}

/**
 * Run a batch on an open document and write it. A file that is overwritten keeps the bytes
 * it held beside it as `<name>.bak` first, as the app's first save of a file does.
 */
export async function runHwpBatch(
  session: HwpEditSession,
  ops: unknown[],
  args: Args,
  /** `input`: the file the document was opened from (none for a new document) */
  target: { output: string; format: 'hwp' | 'hwpx'; input?: string },
): Promise<CommandResult> {
  const { applyHwpOps, saveHwpSession, hwpBackupPath } = await import('../formats/hwp-edit')
  const mode = batchMode(args)
  let outcome
  try {
    outcome = await applyHwpOps(session, ops, mode)
  } catch (err) {
    throw err instanceof CliError ? failedBatch(err, ops.length) : err
  }
  const { results, failures } = outcome
  const counts = batchCounts(ops.length, results.length, failures.length)
  if (!results.length) {
    const first = failures[0]!
    throw new CliError(
      EXIT.usage,
      `no ops were applied: op ${first.index} (${first.op}) rejected: ${first.error}`,
      { failures, batch: counts },
      { reason: first.reason, suggestion: 'run `ieumoffice guide hwp` for the ops' },
    )
  }
  if (flagBool(args, 'dry-run')) {
    return batchResult(
      {
        summary: `dry run: ${results.length} of ${ops.length} ops validated, nothing written`,
        detail: { results },
      },
      counts,
      failures,
    )
  }
  // a batch of reads (list_tables, read_table ...) leaves an existing file as it was: no
  // rewrite, no .bak. A new document is written all the same.
  const changed = results.some((r) => r.changed)
  if (!changed && target.output === target.input) {
    return batchResult(
      {
        summary: `${results.length} of ${ops.length} ops read the document; nothing changed, nothing written`,
        detail: { results },
      },
      counts,
      failures,
    )
  }
  // A same-format copy of a read-only batch needs no reserialization.
  const original = !changed && target.input ? readInput(target.input) : undefined
  const copy =
    original && session.mods.savePlan.bytesMatchFormat(original, target.format)
      ? original
      : undefined
  const saved = copy
    ? { bytes: copy, tailsLost: false, memosLost: 0 }
    : await saveHwpSession(session, target.format)
  let backupPath: string | undefined
  if (existsSync(target.output)) {
    backupPath = hwpBackupPath(target.output)
    await copyFileReplacing(target.output, backupPath)
  }
  writeOutput(target.output, saved.bytes)
  const warnings: string[] = []
  if (session.trackingDropped && !copy) {
    warnings.push(
      'the document held tracked changes: it was edited and written as it reads now, without them',
    )
  }
  if (saved.tailsLost) {
    warnings.push(
      'master pages or memos of the original could not be carried over; open the file in Hangul to check',
    )
  }
  if (saved.memosLost > 0) {
    warnings.push(`${saved.memosLost} memo(s) of the document were not written`)
  }
  return batchResult(
    {
      summary: `applied ${results.length} of ${ops.length} ops to ${basename(target.output)}`,
      outputPath: target.output,
      detail: {
        format: target.format,
        results,
        ...(backupPath ? { backup_path: backupPath } : {}),
        ...(warnings.length ? { warnings } : {}),
      },
    },
    counts,
    failures,
  )
}

async function apply(
  file: string | undefined,
  args: Args,
  ctx: CommandContext,
): Promise<CommandResult> {
  const { path } = hwpInput(file, ctx)
  const out = args.flags.out
  if (out === true) {
    throw new CliError(EXIT.usage, 'missing --out <path>', undefined, {
      reason: 'missing_argument',
    })
  }
  const bibFlag = args.flags.bibliography
  if (bibFlag === true) {
    throw new CliError(EXIT.usage, 'missing --bibliography <path>', undefined, {
      reason: 'missing_argument',
    })
  }
  const bibliographyPath = typeof bibFlag === 'string' ? resolveInput(bibFlag, ctx) : undefined
  const ops = hwpOpsOf(args, ctx)
  const output = resolveOutput(out, ctx, {
    fallback: path,
    force: flagBool(args, 'force'),
    // in-place edits overwrite by design; --out onto another existing file needs --force
    fresh: out !== undefined,
  })
  const format = hwpOutputFormat(output)
  const { openHwpForEdit, closeHwpSession } = await import('../formats/hwp-edit')
  const session = await openHwpForEdit(
    readInput(path),
    ctx.env,
    bibliographyPath ? { bibliographyPath } : undefined,
  )
  try {
    return await runHwpBatch(session, ops, args, { output, format, input: path })
  } finally {
    closeHwpSession(session)
  }
}

async function check(
  file: string | undefined,
  args: Args,
  ctx: CommandContext,
): Promise<CommandResult> {
  const { path, ext } = hwpInput(file, ctx)
  if (ext !== 'hwpx') {
    throw new CliError(EXIT.usage, `hwp check requires a .hwpx document: ${path}`, undefined, {
      reason: 'unsupported',
      suggestion: 'convert the file to .hwpx first with `ieumoffice hwp apply --out file.hwpx`',
    })
  }
  const kindRaw = flagString(args, 'kind')
  if (kindRaw !== undefined && kindRaw !== 'plan' && kindRaw !== 'letter') {
    throw new CliError(EXIT.usage, `--kind must be "plan" or "letter" (got ${kindRaw})`, undefined, {
      reason: 'invalid_argument',
    })
  }
  const minPtRaw = flagString(args, 'min-pt')
  const maxPagesRaw = flagString(args, 'max-pages')
  const lockedFlag = flagString(args, 'locked')
  const termsFlag = flagString(args, 'terms')
  const requiredRaw = flagString(args, 'required')

  const opts: HwpAuditOptions = {
    ...(kindRaw ? { kind: kindRaw } : {}),
    ...(flagBool(args, 'letter') ? { letter: true } : {}),
    ...(minPtRaw ? { minPt: Number(minPtRaw) } : {}),
    ...(maxPagesRaw ? { maxPages: Number(maxPagesRaw) } : {}),
    ...(lockedFlag
      ? {
          lockedParagraphs: readFileSync(resolveInput(lockedFlag, ctx), 'utf8')
            .split(/\r?\n/)
            .map((l) => l.trim())
            .filter((l) => l.length > 0),
        }
      : {}),
    ...(termsFlag
      ? {
          terms: JSON.parse(readFileSync(resolveInput(termsFlag, ctx), 'utf8')) as Record<
            string,
            string[]
          >,
        }
      : {}),
    ...(requiredRaw
      ? {
          requiredTerms: requiredRaw
            .split(',')
            .map((s) => s.trim())
            .filter((s) => s.length > 0),
        }
      : {}),
  }

  const report = await auditHwpx(readInput(path), opts)
  return {
    summary: `${basename(path)}: ${report.fixCount} fix, ${report.warnCount} warn (~${report.estimatedPages}p)`,
    detail: {
      passed: report.passed,
      fix_count: report.fixCount,
      warn_count: report.warnCount,
      estimated_pages: report.estimatedPages,
      text_length: report.textLength,
      checks: report.checks,
    },
  }
}

async function diff(
  beforeFile: string | undefined,
  afterFile: string | undefined,
  ctx: CommandContext,
): Promise<CommandResult> {
  const before = hwpInput(beforeFile, ctx)
  const after = hwpInput(afterFile, ctx)
  if (before.ext !== 'hwpx' || after.ext !== 'hwpx') {
    throw new CliError(EXIT.usage, 'hwp diff requires two .hwpx documents', undefined, {
      reason: 'unsupported',
    })
  }
  const result = await diffHwpxText(readInput(before.path), readInput(after.path))
  return {
    summary: result.identical
      ? `${basename(before.path)} vs ${basename(after.path)}: identical`
      : `${basename(before.path)} vs ${basename(after.path)}: ${result.changedCount} changed line(s)`,
    detail: {
      identical: result.identical,
      changed_count: result.changedCount,
      before_lines: result.beforeLines,
      after_lines: result.afterLines,
      changes: result.changes,
    },
  }
}

async function formCommand(
  subverb: string | undefined,
  file: string | undefined,
  args: Args,
  ctx: CommandContext,
): Promise<CommandResult> {
  const { path, ext } = hwpInput(file, ctx)
  if (ext !== 'hwpx') {
    throw new CliError(EXIT.usage, `hwp form requires a .hwpx document: ${path}`, undefined, {
      reason: 'unsupported',
    })
  }
  if (subverb === 'map') {
    const mapped = await mapHwpxForm(readInput(path))
    return {
      summary: `${basename(path)}: mapped ${mapped.notes.length} form slot(s)`,
      detail: {
        notes: mapped.notes,
        skeleton: mapped.skeleton,
      },
    }
  }
  if (subverb === 'fill') {
    const dataFlag = flagString(args, 'data')
    if (!dataFlag) {
      throw new CliError(EXIT.usage, 'hwp form fill requires --data <path>', undefined, {
        reason: 'missing_argument',
      })
    }
    const data = JSON.parse(readFileSync(resolveInput(dataFlag, ctx), 'utf8')) as HwpFormData
    const outFlag = flagString(args, 'out')
    const output = resolveOutput(outFlag, ctx, {
      fallback: path,
      force: flagBool(args, 'force'),
      fresh: outFlag !== undefined,
    })
    const result = await fillHwpxForm(readInput(path), data)
    writeOutput(output, result.bytes)
    return {
      summary: `filled ${Object.keys(result.filled).length} slot(s) into ${basename(output)}`,
      outputPath: output,
      detail: {
        filled: result.filled,
        dropped: result.dropped,
        unmatched: result.unmatched,
        problems: result.problems,
      },
    }
  }
  if (subverb === 'replace') {
    const oldText = flagString(args, 'old')
    const newText = flagString(args, 'new')
    if (!oldText || newText === undefined) {
      throw new CliError(EXIT.usage, 'hwp form replace requires --old <text> and --new <text>', undefined, {
        reason: 'missing_argument',
      })
    }
    const outFlag = flagString(args, 'out')
    const output = resolveOutput(outFlag, ctx, {
      fallback: path,
      force: flagBool(args, 'force'),
      fresh: outFlag !== undefined,
    })
    const result = await fillHwpxForm(readInput(path), { replace: { [oldText]: newText } })
    writeOutput(output, result.bytes)
    return {
      summary: `replaced ${result.filled[oldText] ?? 0} occurrence(s) in ${basename(output)}`,
      outputPath: output,
      detail: {
        filled: result.filled,
        unmatched: result.unmatched,
      },
    }
  }
  throw new CliError(
    EXIT.usage,
    'expected "hwp form map <file.hwpx>", "hwp form fill <file.hwpx> --data <path>", or "hwp form replace <file.hwpx> --old <text> --new <text>"',
    undefined,
    { reason: 'invalid_argument' },
  )
}

async function likeCommand(
  subverb: string | undefined,
  file: string | undefined,
  args: Args,
  ctx: CommandContext,
): Promise<CommandResult> {
  const { path, ext } = hwpInput(file, ctx)
  if (ext !== 'hwpx') {
    throw new CliError(EXIT.usage, `hwp like requires a .hwpx example document: ${path}`, undefined, {
      reason: 'unsupported',
    })
  }
  if (subverb === 'inspect') {
    const inspection = await inspectHwpxStyle(readInput(path))
    return {
      summary: `${basename(path)}: ${inspection.kinds.length} style kind(s), ${inspection.paragraphCount} paragraph(s)`,
      detail: {
        section_count: inspection.sectionCount,
        paragraph_count: inspection.paragraphCount,
        has_table: inspection.hasTable,
        table_shape: inspection.tableShape,
        kinds: inspection.kinds,
      },
    }
  }
  if (subverb === 'apply') {
    const contentFlag = flagString(args, 'content')
    if (!contentFlag) {
      throw new CliError(EXIT.usage, 'hwp like apply requires --content <path>', undefined, {
        reason: 'missing_argument',
      })
    }
    const outFlag = flagString(args, 'out')
    if (!outFlag) {
      throw new CliError(EXIT.usage, 'hwp like apply requires --out <path>', undefined, {
        reason: 'missing_argument',
      })
    }
    const output = resolveOutput(outFlag, ctx, {
      force: flagBool(args, 'force'),
      fresh: true,
    })
    const content = readFileSync(resolveInput(contentFlag, ctx), 'utf8')
    const result = await cloneHwpxStyle(readInput(path), content)
    writeOutput(output, result.bytes)
    return {
      summary: `cloned style of ${basename(path)} into ${basename(output)} (${result.paragraphCount} paragraphs)`,
      outputPath: output,
      detail: {
        paragraph_count: result.paragraphCount,
        table_count: result.tableCount,
        warnings: result.warnings,
      },
    }
  }
  throw new CliError(
    EXIT.usage,
    'expected "hwp like inspect <example.hwpx>" or "hwp like apply <example.hwpx> --content <path> --out <path>"',
    undefined,
    { reason: 'invalid_argument' },
  )
}

function parsePageList(raw: string | undefined): number[] | undefined {
  if (!raw || raw.trim().length === 0) return undefined
  const pages: number[] = []
  for (const token of raw.split(',')) {
    const trimmed = token.trim()
    if (!trimmed) continue
    const range = /^(\d+)\s*-\s*(\d+)$/.exec(trimmed)
    if (range) {
      const start = Number(range[1])
      const end = Number(range[2])
      if (start < 1 || end < start || end - start > 10) {
        throw new CliError(EXIT.usage, `invalid --pages range: ${trimmed}`, undefined, {
          reason: 'invalid_argument',
        })
      }
      for (let p = start; p <= end; p++) pages.push(p)
      continue
    }
    if (!/^\d+$/.test(trimmed)) {
      throw new CliError(EXIT.usage, `invalid --pages value: ${trimmed}`, undefined, {
        reason: 'invalid_argument',
      })
    }
    const n = Number(trimmed)
    if (n < 1) {
      throw new CliError(EXIT.usage, `page numbers are 1-based: ${trimmed}`, undefined, {
        reason: 'out_of_range',
      })
    }
    pages.push(n)
  }
  return pages.length > 0 ? [...new Set(pages)].slice(0, 8) : undefined
}

async function renderCommand(
  file: string | undefined,
  args: Args,
  ctx: CommandContext,
): Promise<CommandResult> {
  const { path } = hwpInput(file, ctx)
  const outFlag = flagString(args, 'out')
  if (!outFlag) {
    throw new CliError(EXIT.usage, 'hwp render requires --out <dir>', undefined, {
      reason: 'missing_argument',
    })
  }
  const outDir = resolve(ctx.cwd, outFlag)
  const requested = parsePageList(flagString(args, 'pages'))
  const result = await renderHwpPages(readInput(path), requested)
  mkdirSync(outDir, { recursive: true })
  const rendered: Array<{ page: number; path: string; bytes: number }> = []
  for (const item of result.pages) {
    const outPath = join(outDir, `page-${String(item.page).padStart(3, '0')}.svg`)
    writeFileSync(outPath, item.svg, 'utf8')
    rendered.push({
      page: item.page,
      path: outPath,
      bytes: Buffer.byteLength(item.svg, 'utf8'),
    })
  }
  return {
    summary: `${basename(path)}: rendered ${rendered.length} of ${result.pageCount} page(s) to SVG`,
    detail: {
      page_count: result.pageCount,
      rendered_pages: rendered,
    },
  }
}
