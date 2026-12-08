import JSZip from 'jszip'
import { encodeXmlAttr, encodeXmlText } from './hwp-xml'
import {
  HWPX_FONT_SETS,
  HWPX_PRESETS,
  resolveHwpxTheme,
  tintHex,
  type HwpxFontSet,
  type HwpxPreset,
  type HwpxPresetName,
  type ResolvedHwpxTheme,
} from './hwpx-spec-themes'

const U = 7200 / 25.4
const mm = (val: number): number => Math.round(val * U)

export type HwpxBlockSpec = Record<string, unknown> | readonly [string, ...unknown[]]

export interface HwpxDocumentSpec {
  readonly preset?: HwpxPresetName
  readonly theme?: string | readonly [string, string] | null
  readonly fonts?: string | Partial<HwpxFontSet>
  readonly margins?: readonly [number, number, number, number]
  readonly running_head?: string
  readonly page_number?: boolean
  readonly title?: string
  readonly author?: string
  readonly blocks: readonly HwpxBlockSpec[]
}

export interface HwpxBuildResult {
  readonly bytes: Uint8Array
  readonly blockCount: number
  readonly tableCount: number
  readonly paragraphCount: number
  readonly preset: HwpxPresetName
}

interface CharStyleKey {
  readonly fontId: number
  readonly sizePt: number
  readonly color: string
  readonly bold: boolean
  readonly shade: string | null
  readonly underline: boolean
}

interface ParaStyleKey {
  readonly align: 'LEFT' | 'CENTER' | 'RIGHT' | 'JUSTIFY'
  readonly lineSpacing: number
  readonly prevPt: number
  readonly nextPt: number
  readonly indentMm: number
}

interface BorderSpec {
  readonly type: 'NONE' | 'SOLID' | 'DASH' | 'DOT'
  readonly width: string
  readonly color: string
}

interface BorderFillSpec {
  readonly left: BorderSpec
  readonly right: BorderSpec
  readonly top: BorderSpec
  readonly bottom: BorderSpec
  readonly fill: string | null
}

interface TableCellDef {
  readonly text: string
  readonly colSpan?: number
  readonly rowSpan?: number
  readonly borderFillId: number
  readonly align?: 'LEFT' | 'CENTER' | 'RIGHT' | 'JUSTIFY'
  readonly sizePt?: number
  readonly bold?: boolean
  readonly color?: string
  readonly fontRole?: keyof HwpxFontSet
  readonly heightMm?: number
  readonly padMm?: number
}

interface InlineRun {
  readonly text: string
  readonly bold?: boolean
  readonly color?: string
  readonly shade?: string | null
  readonly underline?: boolean
}

const NONE_BORDER: BorderSpec = { type: 'NONE', width: '0.1 mm', color: '#000000' }

function solidBorder(color: string, width = '0.12 mm'): BorderSpec {
  return { type: 'SOLID', width, color }
}

function dashBorder(color: string, width = '0.15 mm'): BorderSpec {
  return { type: 'DASH', width, color }
}

function parseInlineMarkup(raw: string, baseColor: string, baseBold: boolean): InlineRun[] {
  const runs: InlineRun[] = []
  const re =
    /(\*\*([^*]+)\*\*|\{([cbmh]):([0-9A-Fa-f]{6}):([^}]+)\}|\[\[([^\]]+)\]\])/g
  let last = 0
  for (const m of raw.matchAll(re)) {
    const idx = m.index ?? 0
    if (idx > last) {
      runs.push({ text: raw.slice(last, idx), bold: baseBold, color: baseColor })
    }
    if (m[2] !== undefined) {
      runs.push({ text: m[2], bold: true, color: baseColor })
    } else if (m[3] && m[4] && m[5] !== undefined) {
      const mode = m[3]
      const hex = `#${m[4].toUpperCase()}`
      if (mode === 'c') runs.push({ text: m[5], bold: baseBold, color: hex })
      else if (mode === 'b') runs.push({ text: m[5], bold: true, color: hex })
      else if (mode === 'm') runs.push({ text: m[5], bold: baseBold, color: baseColor, shade: hex })
      else if (mode === 'h') runs.push({ text: m[5], bold: true, color: '#FFFFFF', shade: hex })
    } else if (m[6] !== undefined) {
      const inner = m[6].trim()
      const label = inner.startsWith('○') ? inner : `[${inner}]`
      runs.push({ text: label, bold: true, color: '#B42318' })
    }
    last = idx + m[0].length
  }
  if (last < raw.length) {
    runs.push({ text: raw.slice(last), bold: baseBold, color: baseColor })
  }
  if (runs.length === 0) runs.push({ text: '', bold: baseBold, color: baseColor })
  return runs
}

class HwpxDocBuilder {
  readonly preset: HwpxPreset
  readonly theme: ResolvedHwpxTheme
  readonly fonts: HwpxFontSet
  readonly contentWidthMm: number
  readonly marginsMm: readonly [number, number, number, number]
  readonly runningHead: string
  readonly pageNumber: boolean
  docTitle: string
  readonly author: string

  private readonly fontNames: string[] = []
  private readonly fontIndex = new Map<string, number>()
  private readonly charProps: { id: number; spec: CharStyleKey }[] = []
  private readonly charIndex = new Map<string, number>()
  private readonly paraProps: { id: number; spec: ParaStyleKey }[] = []
  private readonly paraIndex = new Map<string, number>()
  private readonly borderFills: { id: number; spec: BorderFillSpec }[] = []
  private readonly borderIndex = new Map<string, number>()
  private readonly bodyXml: string[] = []
  private readonly previewLines: string[] = []
  private readonly tocEntries: { level: number; label: string }[] = []
  private tocPlaceholderIdx = -1
  private nextId = 10000
  tableCount = 0
  paragraphCount = 0

  constructor(spec: HwpxDocumentSpec) {
    const presetName: HwpxPresetName =
      spec.preset && spec.preset in HWPX_PRESETS ? spec.preset : 'formal'
    this.preset = HWPX_PRESETS[presetName]
    this.theme = resolveHwpxTheme(spec.theme, this.preset)
    if (typeof spec.fonts === 'string' && spec.fonts in HWPX_FONT_SETS) {
      this.fonts = HWPX_FONT_SETS[spec.fonts]!
    } else if (spec.fonts && typeof spec.fonts === 'object') {
      this.fonts = { ...this.preset.font, ...spec.fonts }
    } else {
      this.fonts = this.preset.font
    }
    this.marginsMm = spec.margins ?? [18, 16, 15, 15]
    this.contentWidthMm = Math.max(120, 210 - this.marginsMm[2] - this.marginsMm[3])
    this.runningHead = spec.running_head ?? ''
    this.pageNumber = spec.page_number !== false
    this.docTitle = spec.title ?? this.runningHead ?? '문서'
    this.author = spec.author ?? ''

    this.ensureFont(this.fonts.body)
    this.ensureFont(this.fonts.head)
    this.ensureFont(this.fonts.display)
    this.ensureFont(this.fonts.num)
    this.ensureFont(this.fonts.table)

    this.ensureBorderFill({
      left: NONE_BORDER,
      right: NONE_BORDER,
      top: NONE_BORDER,
      bottom: NONE_BORDER,
      fill: null,
    })
    this.ensureCharPr({
      fontId: this.ensureFont(this.fonts.body),
      sizePt: this.preset.size.body,
      color: this.preset.color.text,
      bold: false,
      shade: null,
      underline: false,
    })
    this.ensureParaPr({
      align: 'LEFT',
      lineSpacing: this.preset.line.body,
      prevPt: 0,
      nextPt: 2,
      indentMm: 0,
    })
  }

  private allocId(): number {
    this.nextId += 1
    return this.nextId
  }

  ensureFont(name: string): number {
    const existing = this.fontIndex.get(name)
    if (existing !== undefined) return existing
    const id = this.fontNames.length
    this.fontNames.push(name)
    this.fontIndex.set(name, id)
    return id
  }

  ensureCharPr(spec: CharStyleKey): number {
    const key = JSON.stringify(spec)
    const existing = this.charIndex.get(key)
    if (existing !== undefined) return existing
    const id = this.charProps.length
    this.charProps.push({ id, spec })
    this.charIndex.set(key, id)
    return id
  }

  ensureParaPr(spec: ParaStyleKey): number {
    const key = JSON.stringify(spec)
    const existing = this.paraIndex.get(key)
    if (existing !== undefined) return existing
    const id = this.paraProps.length
    this.paraProps.push({ id, spec })
    this.paraIndex.set(key, id)
    return id
  }

  ensureBorderFill(spec: BorderFillSpec): number {
    const key = JSON.stringify(spec)
    const existing = this.borderIndex.get(key)
    if (existing !== undefined) return existing
    const id = this.borderFills.length + 1
    this.borderFills.push({ id, spec })
    this.borderIndex.set(key, id)
    return id
  }

  borderGrid(fill: string | null, borderColor = this.theme.line, topW = '0.12 mm', botW = '0.12 mm'): number {
    return this.ensureBorderFill({
      left: solidBorder(borderColor, '0.12 mm'),
      right: solidBorder(borderColor, '0.12 mm'),
      top: solidBorder(borderColor, topW),
      bottom: solidBorder(borderColor, botW),
      fill,
    })
  }

  borderOpen(fill: string | null, topColor: string, botColor: string, topW = '0.12 mm', botW = '0.12 mm'): number {
    return this.ensureBorderFill({
      left: NONE_BORDER,
      right: NONE_BORDER,
      top: solidBorder(topColor, topW),
      bottom: solidBorder(botColor, botW),
      fill,
    })
  }

  borderBox(fill: string | null, color = this.theme.line, width = '0.2 mm'): number {
    return this.ensureBorderFill({
      left: solidBorder(color, width),
      right: solidBorder(color, width),
      top: solidBorder(color, width),
      bottom: solidBorder(color, width),
      fill,
    })
  }

  borderFillOnly(fill: string | null): number {
    return this.ensureBorderFill({
      left: NONE_BORDER,
      right: NONE_BORDER,
      top: NONE_BORDER,
      bottom: NONE_BORDER,
      fill,
    })
  }

  borderLeftAccent(fill: string | null, accentColor: string): number {
    return this.ensureBorderFill({
      left: solidBorder(accentColor, '0.7 mm'),
      right: NONE_BORDER,
      top: NONE_BORDER,
      bottom: NONE_BORDER,
      fill,
    })
  }

  private renderRunsXml(
    text: string,
    opts: {
      fontRole?: keyof HwpxFontSet
      sizePt?: number
      color?: string
      bold?: boolean
    } = {},
  ): string {
    const fontId = this.ensureFont(this.fonts[opts.fontRole ?? 'body'])
    const sizePt = opts.sizePt ?? this.preset.size.body
    const baseColor = opts.color ?? this.preset.color.text
    const baseBold = opts.bold ?? false
    const inlineRuns = parseInlineMarkup(text, baseColor, baseBold)
    return inlineRuns
      .map((r) => {
        const cpId = this.ensureCharPr({
          fontId,
          sizePt,
          color: r.color ?? baseColor,
          bold: r.bold ?? baseBold,
          shade: r.shade ?? null,
          underline: r.underline ?? false,
        })
        const lines = r.text.split('\n')
        const inner = lines.map((seg) => encodeXmlText(seg)).join('<hp:lineBreak/>')
        return `<hp:run charPrIDRef="${cpId}"><hp:t>${inner}</hp:t></hp:run>`
      })
      .join('')
  }

  addParagraph(
    text: string,
    opts: {
      align?: 'LEFT' | 'CENTER' | 'RIGHT' | 'JUSTIFY'
      sizePt?: number
      color?: string
      bold?: boolean
      fontRole?: keyof HwpxFontSet
      prevPt?: number
      nextPt?: number
      indentMm?: number
      lineSpacing?: number
      pageBreak?: boolean
    } = {},
  ): void {
    const ppId = this.ensureParaPr({
      align: opts.align ?? 'LEFT',
      lineSpacing: opts.lineSpacing ?? this.preset.line.body,
      prevPt: opts.prevPt ?? 0,
      nextPt: opts.nextPt ?? 2.5,
      indentMm: opts.indentMm ?? 0,
    })
    const pb = opts.pageBreak ? '1' : '0'
    const runs = this.renderRunsXml(text, opts)
    this.bodyXml.push(
      `<hp:p id="${this.allocId()}" paraPrIDRef="${ppId}" styleIDRef="0" pageBreak="${pb}" columnBreak="0" merged="0">${runs}</hp:p>`,
    )
    this.paragraphCount += 1
    if (text.trim()) this.previewLines.push(text.trim())
  }

  addTable(
    colWidthsMm: readonly number[],
    rows: readonly (readonly TableCellDef[])[],
    opts: {
      repeatHeader?: boolean
      pageBreak?: boolean
      prevPt?: number
      nextPt?: number
    } = {},
  ): void {
    if (rows.length === 0 || colWidthsMm.length === 0) return
    const scaled = this.normalizeColWidths(colWidthsMm)
    const totalW = scaled.reduce((a, b) => a + b, 0)
    const rowCount = rows.length
    const colCount = scaled.length
    const tblId = this.allocId()
    const repeat = opts.repeatHeader ? '1' : '0'
    let totalH = 0
    const trXmls: string[] = []

    for (let r = 0; r < rowCount; r += 1) {
      const row = rows[r]!
      let rowH = 0
      let colCursor = 0
      const tcXmls: string[] = []
      for (const cell of row) {
        const cs = cell.colSpan ?? 1
        const rs = cell.rowSpan ?? 1
        let cw = 0
        for (let k = 0; k < cs && colCursor + k < scaled.length; k += 1) {
          cw += scaled[colCursor + k]!
        }
        const ch = mm(cell.heightMm ?? 7.2)
        if (ch > rowH) rowH = ch
        const padMm = cell.padMm ?? Math.min(1.6, Math.max(0.6, cw / U / 5))
        const pad = mm(padMm)
        const ppId = this.ensureParaPr({
          align: cell.align ?? 'LEFT',
          lineSpacing: this.preset.line.table,
          prevPt: 0,
          nextPt: 0,
          indentMm: 0,
        })
        const cellLines = cell.text.split('\n')
        const cellParas = cellLines
          .map((line) => {
            const runs = this.renderRunsXml(line, {
              fontRole: cell.fontRole ?? 'table',
              sizePt: cell.sizePt ?? this.preset.size.table,
              color: cell.color ?? this.preset.color.text,
              bold: cell.bold ?? false,
            })
            return `<hp:p id="${this.allocId()}" paraPrIDRef="${ppId}" styleIDRef="0" pageBreak="0" columnBreak="0" merged="0">${runs}</hp:p>`
          })
          .join('')

        tcXmls.push(
          `<hp:tc name="" header="${r === 0 && opts.repeatHeader ? '1' : '0'}" hasMargin="1" protect="0" editable="0" dirty="0" borderFillIDRef="${cell.borderFillId}">` +
            `<hp:subList id="" textDirection="HORIZONTAL" lineWrap="BREAK" vertAlign="CENTER" linkListIDRef="0" linkListNextIDRef="0" textWidth="0" textHeight="0" hasTextRef="0" hasNumRef="0">${cellParas}</hp:subList>` +
            `<hp:cellAddr colAddr="${colCursor}" rowAddr="${r}"/>` +
            `<hp:cellSpan colSpan="${cs}" rowSpan="${rs}"/>` +
            `<hp:cellSz width="${cw}" height="${ch}"/>` +
            `<hp:cellMargin left="${pad}" right="${pad}" top="${mm(1.2)}" bottom="${mm(1.2)}"/>` +
            `</hp:tc>`,
        )
        colCursor += cs
      }
      totalH += rowH
      trXmls.push(`<hp:tr>${tcXmls.join('')}</hp:tr>`)
      const rowPreview = row
        .map((c) => c.text.replace(/\s+/g, ' ').trim())
        .filter((s) => s.length > 0)
        .join(' | ')
      if (rowPreview) this.previewLines.push(rowPreview)
    }

    const wrapPp = this.ensureParaPr({
      align: 'LEFT',
      lineSpacing: 120,
      prevPt: opts.prevPt ?? 2,
      nextPt: opts.nextPt ?? 3,
      indentMm: 0,
    })
    const tblXml =
      `<hp:tbl id="${tblId}" zOrder="0" numberingType="TABLE" textWrap="TOP_AND_BOTTOM" textFlow="BOTH_SIDES" lock="0" dropcapstyle="None" pageBreak="CELL" repeatHeader="${repeat}" rowCnt="${rowCount}" colCnt="${colCount}" cellSpacing="0" borderFillIDRef="1" noAdjust="0">` +
      `<hp:sz width="${totalW}" widthRelTo="ABSOLUTE" height="${totalH}" heightRelTo="ABSOLUTE" protect="0"/>` +
      `<hp:pos treatAsChar="1" affectLSpacing="0" flowWithText="1" allowOverlap="0" holdAnchorAndSO="0" vertRelTo="PARA" horzRelTo="COLUMN" vertAlign="TOP" horzAlign="LEFT" vertOffset="0" horzOffset="0"/>` +
      `<hp:outMargin left="0" right="0" top="0" bottom="0"/>` +
      `<hp:inMargin left="0" right="0" top="0" bottom="0"/>` +
      `${trXmls.join('')}` +
      `</hp:tbl>`

    this.bodyXml.push(
      `<hp:p id="${this.allocId()}" paraPrIDRef="${wrapPp}" styleIDRef="0" pageBreak="${opts.pageBreak ? '1' : '0'}" columnBreak="0" merged="0"><hp:run charPrIDRef="0">${tblXml}</hp:run></hp:p>`,
    )
    this.tableCount += 1
    this.paragraphCount += 1
  }

  private normalizeColWidths(colWidthsMm: readonly number[]): number[] {
    const safe = colWidthsMm.map((w) => Math.max(8, w))
    const sum = safe.reduce((a, b) => a + b, 0)
    const target = this.contentWidthMm
    const scale = sum > target || sum >= target * 0.85 ? target / sum : 1
    const units = safe.map((w) => mm(w * scale))
    if (scale !== 1) {
      const targetUnits = mm(target)
      const used = units.slice(0, -1).reduce((a, b) => a + b, 0)
      units[units.length - 1] = Math.max(mm(8), targetUnits - used)
    }
    return units
  }

  private autoCols(header: readonly string[], rows: readonly (readonly string[])[]): number[] {
    const n = Math.max(header.length, ...rows.map((r) => r.length), 1)
    const weights = Array.from({ length: n }, (_, ci) => {
      const hLen = (header[ci] ?? '').length
      const maxCell = Math.max(hLen, ...rows.map((r) => (r[ci] ?? '').length), 2)
      return Math.min(Math.max(maxCell, 4), 26)
    })
    const sum = weights.reduce((a, b) => a + b, 0)
    return weights.map((w) => Math.max(12, (this.contentWidthMm * w) / sum))
  }

  addBlock(rawBlock: HwpxBlockSpec): void {
    const { type, args, kw } = normalizeBlock(rawBlock)
    switch (type) {
      case 'cover':
        this.blockCover(args, kw)
        break
      case 'toc':
        this.blockToc(kw)
        break
      case 'page':
      case 'page_break':
        this.addParagraph('', { pageBreak: true, prevPt: 0, nextPt: 0 })
        break
      case 'chapter':
        this.blockChapter(args, kw)
        break
      case 'section':
        this.blockSection(args, kw)
        break
      case 'heading':
        this.blockHeading(args, kw)
        break
      case 'sub':
        this.addParagraph(String(kw.text ?? args[0] ?? ''), {
          fontRole: 'head',
          sizePt: this.preset.size.sub,
          bold: true,
          color: this.preset.color.ink,
          prevPt: 4,
          nextPt: 2,
          pageBreak: kw.page_break === true,
        })
        break
      case 'para':
        this.addParagraph(String(kw.text ?? args[0] ?? ''), {
          align: 'JUSTIFY',
          sizePt: typeof kw.size === 'number' ? kw.size : this.preset.size.body,
          prevPt: 1,
          nextPt: 3,
        })
        break
      case 'line':
        this.addParagraph(String(kw.text ?? args[0] ?? ''), {
          align: (String(kw.align ?? 'LEFT').toUpperCase() as 'LEFT' | 'CENTER' | 'RIGHT'),
          sizePt: typeof kw.size === 'number' ? kw.size : this.preset.size.body,
          bold: kw.bold === true,
          color: typeof kw.color === 'string' ? kw.color : this.preset.color.text,
        })
        break
      case 'bullets':
        this.blockBullets((kw.items ?? args[0] ?? []) as readonly string[])
        break
      case 'outline':
        this.blockOutline((kw.items ?? args[0] ?? []) as readonly unknown[])
        break
      case 'note':
        this.addParagraph(`※ ${String(kw.text ?? args[0] ?? '')}`, {
          sizePt: Math.max(8.5, this.preset.size.body - 0.8),
          color: this.preset.color.text,
          prevPt: 1,
          nextPt: 2,
        })
        break
      case 'caption':
        this.addParagraph(String(kw.text ?? args[0] ?? ''), {
          align: 'CENTER',
          sizePt: 9.0,
          bold: true,
          color: this.preset.color.muted,
          prevPt: 1,
          nextPt: 2,
        })
        break
      case 'references':
        this.blockReferences((kw.items ?? args[0] ?? []) as readonly string[])
        break
      case 'gap':
        this.addParagraph('', { prevPt: 0, nextPt: Number(kw.h ?? args[0] ?? 2) * 2 })
        break
      case 'divider':
        this.addTable(
          [this.contentWidthMm],
          [[{ text: '', borderFillId: this.borderOpen(null, this.theme.line, this.theme.line, '0.2 mm', '0.1 mm'), heightMm: 1.5 }]],
        )
        break
      case 'callout':
        this.blockCallout(String(kw.label ?? args[0] ?? '안내'), String(kw.text ?? args[1] ?? ''))
        break
      case 'summary':
        this.blockSummary((kw.points ?? args[0] ?? []) as readonly unknown[], String(kw.label ?? kw.title ?? '요약'))
        break
      case 'evidence':
        this.blockEvidence(
          (kw.items ?? args[0] ?? []) as readonly (readonly [string, string, string])[],
          String(kw.title ?? ''),
          String(kw.source ?? ''),
        )
        break
      case 'table':
        this.blockTable(args, kw)
        break
      case 'keyvalue':
        this.blockKeyValue((kw.pairs ?? args[0] ?? []) as readonly (readonly [string, string])[], Number(kw.label_w ?? 34))
        break
      case 'bar_table':
      case 'bars':
        this.blockBars(args, kw)
        break
      case 'likert':
        this.blockLikert((kw.items ?? args[0] ?? []) as readonly (readonly [string, readonly number[]])[])
        break
      case 'prepost':
        this.blockPrePost((kw.items ?? args[0] ?? []) as readonly (readonly [string, number, number])[], kw)
        break
      case 'stack':
        this.blockStack((kw.items ?? args[0] ?? []) as readonly (readonly [string, number])[], String(kw.unit ?? '%'))
        break
      case 'gantt':
        this.blockGantt(
          (kw.months ?? args[0] ?? []) as readonly string[],
          (kw.rows ?? args[1] ?? []) as readonly unknown[],
        )
        break
      case 'tiles':
        this.blockTiles((kw.items ?? args[0] ?? []) as readonly (readonly string[])[])
        break
      case 'flow':
      case 'steps':
      case 'chevrons':
        this.blockHorizontalCards((kw.steps ?? kw.items ?? args[0] ?? []) as readonly (readonly [string, string])[], true)
        break
      case 'cards':
        this.blockHorizontalCards((kw.items ?? args[0] ?? []) as readonly (readonly [string, string])[], false)
        break
      case 'org':
        this.blockOrg(kw.top ?? args[0], (kw.children ?? args[1] ?? []) as readonly (readonly [string, string])[])
        break
      case 'timeline':
        this.blockTimeline((kw.items ?? args[0] ?? []) as readonly (readonly [string, string, string])[])
        break
      case 'compare':
        this.blockCompare(kw.left ?? args[0], kw.right ?? args[1])
        break
      case 'swot':
        this.blockSwot(kw)
        break
      case 'system':
      case 'pyramid':
        this.blockStackedLayers((kw.rows ?? kw.items ?? args[0] ?? []) as readonly (readonly string[])[])
        break
      case 'pillars':
        this.blockPillars(kw)
        break
      case 'roadmap':
        this.blockRoadmap((kw.phases ?? args[0] ?? []) as readonly unknown[])
        break
      case 'matrix':
        this.blockMatrix(kw)
        break
      case 'funnel':
        this.blockFunnel((kw.items ?? args[0] ?? []) as readonly (readonly [string, number, string])[], String(kw.unit ?? ''))
        break
      case 'keyline':
        this.addTable(
          [this.contentWidthMm],
          [[{
            text: `◆ ${String(kw.text ?? args[0] ?? '')}`,
            borderFillId: this.borderOpen(this.theme.tint, this.theme.primary, this.theme.primary, '0.4 mm', '0.4 mm'),
            align: 'CENTER',
            bold: true,
            color: this.theme.primary,
            sizePt: 10.5,
            heightMm: 10,
          }]],
        )
        break
      case 'quote':
        this.blockCallout(String(kw.by ?? '인용'), String(kw.text ?? args[0] ?? ''))
        break
      case 'checklist':
        this.blockBullets(((kw.items ?? args[0] ?? []) as readonly string[]).map((s) => `□ ${s}`), '')
        break
      case 'tags':
        this.addParagraph(((kw.items ?? args[0] ?? []) as readonly string[]).map((t) => `[${t}]`).join('  '), {
          color: this.theme.primary,
          bold: true,
          sizePt: 9.2,
        })
        break
      case 'hero':
        this.blockHero(kw)
        break
      case 'info':
        this.blockInfo((kw.rows ?? args[0] ?? []) as readonly (readonly string[])[])
        break
      case 'approval':
        this.blockApproval((kw.roles ?? args[0] ?? ['담당', '팀장', '부서장']) as readonly string[])
        break
      case 'sign':
        this.blockSign(String(kw.org ?? args[0] ?? ''), String(kw.date ?? args[1] ?? ''))
        break
      case 'cutline':
        this.addTable(
          [this.contentWidthMm],
          [[{
            text: `--- ${String(kw.text ?? args[0] ?? '자르는 선')} ---`,
            borderFillId: this.ensureBorderFill({
              left: NONE_BORDER,
              right: NONE_BORDER,
              top: dashBorder(this.preset.color.muted),
              bottom: NONE_BORDER,
              fill: null,
            }),
            align: 'CENTER',
            sizePt: 8.5,
            color: this.preset.color.muted,
            heightMm: 6,
          }]],
        )
        break
      case 'slip':
        this.blockSlip(kw)
        break
      case 'calendar':
        this.blockCalendar(Number(kw.year ?? args[0] ?? 2026), Number(kw.month ?? args[1] ?? 1), (kw.marks ?? {}) as Record<string, string>)
        break
      case 'link_line':
        this.addParagraph(
          `${kw.label ? `${String(kw.label)}: ` : ''}${String(kw.text ?? kw.url ?? args[0] ?? '')}`,
          { color: this.theme.primary, sizePt: 9.2 },
        )
        break
      default:
        if (typeof kw.text === 'string' && kw.text) this.addParagraph(kw.text)
        break
    }
  }

  private blockCover(args: readonly unknown[], kw: Record<string, unknown>): void {
    const title = String(kw.title ?? args[0] ?? this.docTitle)
    const subtitle = String(kw.subtitle ?? '')
    const org = String(kw.org ?? '')
    const date = String(kw.date ?? '')
    const field = (kw.field ?? []) as readonly (readonly [string, string])[]
    const figures = (kw.figures ?? []) as readonly (readonly [string, string, string])[]
    this.docTitle = title.replace(/\s+/g, ' ').trim()

    if (field.length > 0) {
      this.addTable(
        [34, 60],
        field.map(([k, v]) => [
          { text: k, borderFillId: this.borderGrid(this.theme.headFill), bold: true, align: 'CENTER' },
          { text: v, borderFillId: this.borderGrid('#FFFFFF'), align: 'LEFT' },
        ]),
      )
    }

    const coverFill = this.borderBox(this.theme.primary, this.theme.primary, '0.4 mm')
    const coverRows: TableCellDef[][] = [
      [
        {
          text: title,
          borderFillId: coverFill,
          align: 'CENTER',
          fontRole: 'display',
          sizePt: 20,
          bold: true,
          color: '#FFFFFF',
          heightMm: 36,
          padMm: 6,
        },
      ],
    ]
    if (subtitle) {
      coverRows.push([
        {
          text: subtitle,
          borderFillId: this.borderBox(this.theme.tint, this.theme.primary, '0.2 mm'),
          align: 'CENTER',
          fontRole: 'head',
          sizePt: 12,
          bold: true,
          color: this.theme.primary,
          heightMm: 12,
        },
      ])
    }
    this.addTable([this.contentWidthMm], coverRows, { prevPt: 16, nextPt: 12 })

    if (figures.length > 0) {
      this.blockTiles(figures)
    }
    if (date) {
      this.addParagraph(date, { align: 'CENTER', sizePt: 12, bold: true, prevPt: 20, nextPt: 4 })
    }
    if (org) {
      this.addParagraph(org, {
        align: 'CENTER',
        fontRole: 'head',
        sizePt: 15,
        bold: true,
        color: this.preset.color.ink,
        prevPt: 4,
        nextPt: 6,
      })
    }
    this.addParagraph('', { pageBreak: true, prevPt: 0, nextPt: 0 })
  }

  private blockToc(kw: Record<string, unknown>): void {
    const title = String(kw.title ?? '차례')
    this.addParagraph(title, {
      fontRole: 'head',
      sizePt: this.preset.size.chapter,
      bold: true,
      color: this.theme.primary,
      prevPt: 2,
      nextPt: 6,
    })
    this.tocPlaceholderIdx = this.bodyXml.length
    this.bodyXml.push('')
    this.addParagraph('', { pageBreak: true, prevPt: 0, nextPt: 0 })
  }

  private blockChapter(args: readonly unknown[], kw: Record<string, unknown>): void {
    const num = String(kw.num ?? args[0] ?? '')
    const title = String(kw.title ?? args[1] ?? '')
    const lede = String(kw.lede ?? '')
    const full = num ? `${num}. ${title}` : title
    this.tocEntries.push({ level: 1, label: full })

    if (this.preset.name === 'plain') {
      this.addParagraph(full, {
        fontRole: 'head',
        sizePt: this.preset.size.chapter,
        bold: true,
        color: this.preset.color.ink,
        prevPt: 8,
        nextPt: 4,
        pageBreak: kw.page_break === true,
      })
    } else {
      const bf = this.borderBox(this.theme.primary, this.theme.primary, '0.2 mm')
      const rows: TableCellDef[][] = [
        [
          {
            text: full,
            borderFillId: bf,
            align: 'LEFT',
            fontRole: 'head',
            sizePt: this.preset.size.chapter,
            bold: true,
            color: '#FFFFFF',
            heightMm: 10.5,
            padMm: 3,
          },
        ],
      ]
      if (lede) {
        rows.push([
          {
            text: lede,
            borderFillId: this.borderOpen(this.theme.tint, this.theme.primary, this.theme.line),
            align: 'LEFT',
            sizePt: 9.2,
            color: this.preset.color.text,
            heightMm: 7.5,
            padMm: 3,
          },
        ])
      }
      this.addTable([this.contentWidthMm], rows, { pageBreak: kw.page_break === true, prevPt: 6, nextPt: 4 })
    }
  }

  private blockSection(args: readonly unknown[], kw: Record<string, unknown>): void {
    const num = String(kw.num ?? args[0] ?? '')
    const title = String(kw.title ?? args[1] ?? '')
    const full = num ? `${num}. ${title}` : title
    this.tocEntries.push({ level: 2, label: full })

    if (this.preset.name === 'plain') {
      this.addParagraph(full, {
        fontRole: 'head',
        sizePt: this.preset.size.section,
        bold: true,
        color: this.preset.color.ink,
        prevPt: 5,
        nextPt: 2.5,
      })
      return
    }
    this.addTable(
      [12, this.contentWidthMm - 12],
      [[
        {
          text: num || '•',
          borderFillId: this.borderBox(this.theme.primary, this.theme.primary, '0.15 mm'),
          align: 'CENTER',
          fontRole: 'head',
          sizePt: this.preset.size.section,
          bold: true,
          color: '#FFFFFF',
          heightMm: 8,
        },
        {
          text: title,
          borderFillId: this.borderOpen(this.theme.tint, this.theme.line, this.theme.primary, '0.12 mm', '0.3 mm'),
          align: 'LEFT',
          fontRole: 'head',
          sizePt: this.preset.size.section,
          bold: true,
          color: this.preset.color.ink,
          heightMm: 8,
        },
      ]],
      { prevPt: 4, nextPt: 3 },
    )
  }

  private blockHeading(args: readonly unknown[], kw: Record<string, unknown>): void {
    const title = String(kw.title ?? args[0] ?? '')
    this.tocEntries.push({ level: 1, label: title })
    this.addParagraph(title, {
      fontRole: 'head',
      sizePt: this.preset.size.chapter,
      bold: true,
      color: this.theme.primary,
      prevPt: 6,
      nextPt: 3,
      pageBreak: kw.page_break === true,
    })
  }

  private blockBullets(items: readonly string[], prefix = this.preset.bullet): void {
    for (const item of items) {
      this.addParagraph(prefix ? `${prefix} ${item}` : item, {
        indentMm: 3,
        lineSpacing: this.preset.line.bullet,
        prevPt: 0.5,
        nextPt: 1.5,
      })
    }
  }

  private blockOutline(items: readonly unknown[]): void {
    const marks = this.preset.outlineMarks
    const walk = (list: readonly unknown[], depth: number): void => {
      const mark = marks[Math.min(depth, marks.length - 1)]!
      for (const entry of list) {
        if (typeof entry === 'string') {
          this.addParagraph(`${mark} ${entry}`, {
            indentMm: depth * 4,
            bold: depth === 0 && this.preset.name !== 'plain',
            prevPt: depth === 0 ? 2 : 0.5,
            nextPt: 1.5,
          })
        } else if (Array.isArray(entry)) {
          const head = String(entry[0] ?? '')
          this.addParagraph(`${mark} ${head}`, {
            indentMm: depth * 4,
            bold: depth === 0,
            prevPt: depth === 0 ? 2 : 0.5,
            nextPt: 1.5,
          })
          if (Array.isArray(entry[1])) walk(entry[1], depth + 1)
        }
      }
    }
    walk(items, 0)
  }

  private blockReferences(items: readonly string[]): void {
    this.blockHeading(['참고문헌'], {})
    for (const item of items) {
      this.addParagraph(item, { indentMm: 5, sizePt: 9.0, prevPt: 0.5, nextPt: 1.5 })
    }
  }

  private blockCallout(label: string, text: string): void {
    this.addTable(
      [30, this.contentWidthMm - 30],
      [[
        {
          text: label,
          borderFillId: this.borderLeftAccent(this.theme.headFill, this.theme.primary),
          align: 'CENTER',
          fontRole: 'head',
          bold: true,
          color: this.theme.primary,
          heightMm: 9,
        },
        {
          text,
          borderFillId: this.borderFillOnly(this.theme.tint),
          align: 'LEFT',
          heightMm: 9,
        },
      ]],
    )
  }

  private blockSummary(points: readonly unknown[], label: string): void {
    const lines = points.map((pt) =>
      Array.isArray(pt) ? `▸ **${String(pt[0] ?? '')}**: ${String(pt[1] ?? '')}` : `▸ ${String(pt)}`,
    )
    this.addTable(
      [this.contentWidthMm],
      [
        [
          {
            text: label,
            borderFillId: this.borderBox(this.theme.primary, this.theme.primary, '0.2 mm'),
            align: 'LEFT',
            fontRole: 'head',
            bold: true,
            color: '#FFFFFF',
            heightMm: 8,
          },
        ],
        [
          {
            text: lines.join('\n'),
            borderFillId: this.borderBox(this.theme.tint, this.theme.line, '0.15 mm'),
            align: 'LEFT',
            heightMm: Math.max(12, lines.length * 6),
          },
        ],
      ],
    )
  }

  private blockEvidence(
    items: readonly (readonly [string, string, string])[],
    title: string,
    source: string,
  ): void {
    if (title) {
      this.addParagraph(`▪ ${title}`, { fontRole: 'head', bold: true, color: this.theme.primary, prevPt: 3, nextPt: 1.5 })
    }
    this.blockTiles(items)
    if (source) {
      this.addParagraph(`자료: ${source}`, { align: 'RIGHT', sizePt: 8.5, color: this.preset.color.muted, prevPt: 0, nextPt: 2 })
    }
  }

  private blockTable(args: readonly unknown[], kw: Record<string, unknown>): void {
    const colsRaw = (kw.cols ?? args[0]) as readonly number[] | null | undefined
    const header = (kw.header ?? args[1] ?? []) as readonly string[]
    const rows = (kw.rows ?? args[2] ?? []) as readonly (readonly string[])[]
    const aligns = (kw.aligns ?? []) as readonly string[]
    const total = kw.total === true
    const zebra = kw.zebra === true
    const hl = new Set((kw.hl ?? []) as readonly number[])
    const em = new Set((kw.em ?? []) as readonly number[])
    const caption = typeof kw.caption === 'string' ? kw.caption : ''
    const unit = typeof kw.unit === 'string' ? kw.unit : ''
    const source = typeof kw.source === 'string' ? kw.source : ''

    if (caption) {
      this.addParagraph(unit ? `${caption} (단위: ${unit})` : caption, {
        fontRole: 'head',
        sizePt: 9.2,
        bold: true,
        color: this.preset.color.ink,
        prevPt: 3,
        nextPt: 1,
      })
    } else if (unit) {
      this.addParagraph(`(단위: ${unit})`, { align: 'RIGHT', sizePt: 8.5, color: this.preset.color.muted })
    }

    const colWidths = Array.isArray(colsRaw) && colsRaw.length > 0 ? colsRaw : this.autoCols(header, rows)
    const headBf =
      this.preset.tableStyle === 'open'
        ? this.borderOpen(this.theme.headFill, this.theme.primary, this.theme.primary, '0.4 mm', '0.2 mm')
        : this.borderGrid(this.theme.headFill, this.theme.line, '0.35 mm', '0.2 mm')
    const bodyBf =
      this.preset.tableStyle === 'open'
        ? this.borderOpen('#FFFFFF', this.theme.line, this.theme.line)
        : this.borderGrid('#FFFFFF')
    const zebraBf =
      this.preset.tableStyle === 'open'
        ? this.borderOpen(this.theme.tint, this.theme.line, this.theme.line)
        : this.borderGrid(this.theme.tint)
    const hlBf = this.borderGrid(tintHex(this.theme.accent, 0.88))
    const totalBf = this.borderGrid(this.theme.plate, this.theme.primary, '0.25 mm', '0.4 mm')

    const tableRows: TableCellDef[][] = []
    if (header.length > 0) {
      tableRows.push(
        header.map((h) => ({
          text: String(h),
          borderFillId: headBf,
          align: 'CENTER',
          fontRole: 'head',
          bold: true,
          color: this.preset.color.ink,
          heightMm: 8,
        })),
      )
    }

    for (let ri = 0; ri < rows.length; ri += 1) {
      const row = rows[ri]!
      const isLastTotal = total && ri === rows.length - 1
      tableRows.push(
        row.map((val, ci) => {
          const text = String(val ?? '')
          const numericLike = /^[\d,.\-%+]+$/.test(text.trim())
          const defaultAlign = aligns[ci]
            ? (aligns[ci]!.toUpperCase() as 'LEFT' | 'CENTER' | 'RIGHT')
            : ci === 0
              ? 'CENTER'
              : numericLike
                ? 'RIGHT'
                : 'LEFT'
          const bf = isLastTotal ? totalBf : hl.has(ci) ? hlBf : zebra && ri % 2 === 1 ? zebraBf : bodyBf
          return {
            text,
            borderFillId: bf,
            align: defaultAlign,
            bold: isLastTotal || hl.has(ci) || em.has(ci),
            color: em.has(ci) ? this.theme.primary : this.preset.color.text,
          }
        }),
      )
    }

    this.addTable(colWidths, tableRows, { repeatHeader: kw.repeat_header !== false })
    if (source) {
      this.addParagraph(`자료: ${source}`, { align: 'RIGHT', sizePt: 8.5, color: this.preset.color.muted, prevPt: 0, nextPt: 2 })
    }
  }

  private blockKeyValue(pairs: readonly (readonly [string, string])[], labelW: number): void {
    const valW = Math.max(40, this.contentWidthMm - labelW)
    const labBf = this.borderGrid(this.theme.headFill)
    const valBf = this.borderGrid('#FFFFFF')
    this.addTable(
      [labelW, valW],
      pairs.map(([k, v]) => [
        { text: String(k), borderFillId: labBf, align: 'CENTER', bold: true },
        { text: String(v), borderFillId: valBf, align: 'LEFT' },
      ]),
    )
  }

  private blockBars(args: readonly unknown[], kw: Record<string, unknown>): void {
    const items = (kw.items ?? args[0] ?? []) as readonly (readonly [string, number | readonly number[]])[]
    const unit = String(kw.unit ?? '')
    const caption = typeof kw.caption === 'string' ? kw.caption : ''
    if (caption) {
      this.addParagraph(caption, { fontRole: 'head', sizePt: 9.2, bold: true, prevPt: 3, nextPt: 1 })
    }
    const vals = items.map(([, v]) => (Array.isArray(v) ? Math.max(...v) : Number(v)))
    const maxVal = Math.max(...vals, 1)
    const labelW = 36
    const valW = 24
    const barTrackW = this.contentWidthMm - labelW - valW

    const rows: TableCellDef[][] = items.map(([name, rawVal], idx) => {
      const v = Array.isArray(rawVal) ? Number(rawVal[0] ?? 0) : Number(rawVal)
      const blocks = Math.max(1, Math.min(20, Math.round((v / maxVal) * 20)))
      const barStr = '█'.repeat(blocks)
      return [
        { text: String(name), borderFillId: this.borderGrid(this.theme.tint), align: 'LEFT', bold: true },
        {
          text: barStr,
          borderFillId: this.borderGrid('#FFFFFF'),
          align: 'LEFT',
          color: this.theme.series[idx % 4]!,
          sizePt: 8.5,
        },
        {
          text: `${v}${unit}`,
          borderFillId: this.borderGrid('#FFFFFF'),
          align: 'RIGHT',
          bold: true,
          color: this.preset.color.ink,
        },
      ]
    })
    this.addTable([labelW, barTrackW, valW], rows)
  }

  private blockLikert(items: readonly (readonly [string, readonly number[]])[]): void {
    const header = ['문항', '매우 그렇다', '그렇다', '보통', '그렇지 않다', '전혀 아니다']
    const rows = items.map(([q, pcts]) => [q, ...pcts.slice(0, 5).map((p) => `${p}%`)])
    this.blockTable([], { header, rows, zebra: true })
  }

  private blockPrePost(items: readonly (readonly [string, number, number])[], kw: Record<string, unknown>): void {
    const labels = (kw.labels ?? ['사전', '사후']) as readonly [string, string]
    const unit = String(kw.unit ?? '%')
    const rows = items.map(([name, pre, post]) => {
      const diff = Number((post - pre).toFixed(1))
      return [name, `${pre}${unit}`, `${post}${unit}`, `${diff >= 0 ? '+' : ''}${diff}${unit}`]
    })
    this.blockTable([], { header: ['항목', labels[0], labels[1], '변화'], rows, em: [3] })
  }

  private blockStack(items: readonly (readonly [string, number])[], unit: string): void {
    if (items.length === 0) return
    const total = items.reduce((a, [, v]) => a + Math.max(0, Number(v)), 0) || 1
    const widths = items.map(([, v]) => Math.max(14, (this.contentWidthMm * Math.max(1, Number(v))) / total))
    const topRow: TableCellDef[] = items.map(([label, v], i) => ({
      text: `${label} ${v}${unit}`,
      borderFillId: this.borderBox(this.theme.series[i % 4]!, '#FFFFFF', '0.2 mm'),
      align: 'CENTER',
      bold: true,
      color: '#FFFFFF',
      sizePt: 8.5,
      heightMm: 9,
    }))
    this.addTable(widths, [topRow])
  }

  private blockGantt(months: readonly string[], rows: readonly unknown[]): void {
    if (months.length === 0 || rows.length === 0) return
    const taskW = Math.max(52, this.contentWidthMm - months.length * 14)
    const mW = (this.contentWidthMm - taskW) / months.length
    const cols = [taskW, ...months.map(() => mW)]
    const headRow: TableCellDef[] = [
      { text: '추진 내용', borderFillId: this.borderGrid(this.theme.headFill), align: 'CENTER', bold: true },
      ...months.map((m) => ({
        text: `${m}월`,
        borderFillId: this.borderGrid(this.theme.headFill),
        align: 'CENTER' as const,
        bold: true,
        sizePt: 8.5,
      })),
    ]
    const bodyRows: TableCellDef[][] = rows.map((entry, idx) => {
      const arr = Array.isArray(entry) ? entry : []
      const label = String(arr[0] ?? '')
      const active = new Set(((arr[1] ?? []) as readonly string[]).map(String))
      const fillBf = this.borderGrid(this.theme.series[idx % 4]!)
      const emptyBf = this.borderGrid('#FFFFFF')
      return [
        { text: label, borderFillId: this.borderGrid(this.theme.tint), align: 'LEFT', bold: true },
        ...months.map((m) => ({
          text: active.has(String(m)) ? '●' : '',
          borderFillId: active.has(String(m)) ? fillBf : emptyBf,
          align: 'CENTER' as const,
          color: '#FFFFFF',
          sizePt: 8.5,
        })),
      ]
    })
    this.addTable(cols, [headRow, ...bodyRows], { repeatHeader: true })
  }

  private blockTiles(items: readonly (readonly string[])[]): void {
    if (items.length === 0) return
    const colW = this.contentWidthMm / items.length
    const widths = items.map(() => colW)
    const cells: TableCellDef[] = items.map((item, i) => {
      const val = `${item[0] ?? ''}${item[1] ?? ''}`
      const name = item[2] ?? ''
      return {
        text: `${val}\n${name}`,
        borderFillId: this.borderOpen(this.theme.tint, this.theme.series[i % 4]!, this.theme.line, '0.7 mm', '0.12 mm'),
        align: 'CENTER',
        fontRole: 'num',
        bold: true,
        color: this.theme.series[i % 4]!,
        sizePt: 11,
        heightMm: 15,
      }
    })
    this.addTable(widths, [cells])
  }

  private blockHorizontalCards(items: readonly (readonly [string, string])[], numbered: boolean): void {
    if (items.length === 0) return
    const colW = this.contentWidthMm / items.length
    const widths = items.map(() => colW)
    const headRow: TableCellDef[] = items.map(([title], i) => ({
      text: numbered ? `${i + 1}. ${title}` : title,
      borderFillId: this.borderBox(this.theme.series[i % 4]!, '#FFFFFF', '0.2 mm'),
      align: 'CENTER',
      fontRole: 'head',
      bold: true,
      color: '#FFFFFF',
      heightMm: 8.5,
    }))
    const bodyRow: TableCellDef[] = items.map(([, desc]) => ({
      text: Array.isArray(desc) ? desc.join('\n') : String(desc ?? ''),
      borderFillId: this.borderGrid(this.theme.tint),
      align: 'LEFT',
      heightMm: 14,
    }))
    this.addTable(widths, [headRow, bodyRow])
  }

  private blockOrg(top: unknown, children: readonly (readonly [string, string])[]): void {
    const topLabel = Array.isArray(top) ? `${String(top[0] ?? '')} (${String(top[1] ?? '')})` : String(top ?? '')
    this.addTable(
      [this.contentWidthMm],
      [[{
        text: topLabel,
        borderFillId: this.borderBox(this.theme.primary, this.theme.primary, '0.2 mm'),
        align: 'CENTER',
        fontRole: 'head',
        bold: true,
        color: '#FFFFFF',
        heightMm: 9,
      }]],
      { nextPt: 1 },
    )
    this.blockHorizontalCards(children, false)
  }

  private blockTimeline(items: readonly (readonly [string, string, string])[]): void {
    const rows: TableCellDef[][] = items.map(([when, title, desc], i) => [
      {
        text: String(when),
        borderFillId: this.borderGrid(this.theme.series[i % 4]!),
        align: 'CENTER',
        bold: true,
        color: '#FFFFFF',
      },
      { text: String(title), borderFillId: this.borderGrid(this.theme.tint), align: 'LEFT', bold: true },
      { text: String(desc), borderFillId: this.borderGrid('#FFFFFF'), align: 'LEFT' },
    ])
    this.addTable([28, 42, this.contentWidthMm - 70], rows)
  }

  private blockCompare(left: unknown, right: unknown): void {
    const formatSide = (side: unknown): [string, string] => {
      if (!Array.isArray(side)) return ['', String(side ?? '')]
      const title = String(side[0] ?? '')
      const body = Array.isArray(side[1]) ? side[1].map((x) => `▸ ${String(x)}`).join('\n') : String(side[1] ?? '')
      return [title, body]
    }
    const [lt, lb] = formatSide(left)
    const [rt, rb] = formatSide(right)
    const half = (this.contentWidthMm - 12) / 2
    this.addTable(
      [half, 12, half],
      [
        [
          { text: lt, borderFillId: this.borderGrid(this.theme.headFill), align: 'CENTER', bold: true },
          { text: '→', borderFillId: this.borderFillOnly(null), align: 'CENTER', bold: true, color: this.theme.primary },
          { text: rt, borderFillId: this.borderGrid(this.theme.primary), align: 'CENTER', bold: true, color: '#FFFFFF' },
        ],
        [
          { text: lb, borderFillId: this.borderGrid('#FFFFFF'), align: 'LEFT', heightMm: 14 },
          { text: '', borderFillId: this.borderFillOnly(null) },
          { text: rb, borderFillId: this.borderGrid(this.theme.tint), align: 'LEFT', heightMm: 14 },
        ],
      ],
    )
  }

  private blockSwot(kw: Record<string, unknown>): void {
    const fmt = (arr: unknown): string =>
      Array.isArray(arr) ? arr.map((x) => `▸ ${String(x)}`).join('\n') : String(arr ?? '')
    const half = this.contentWidthMm / 2
    const rows: TableCellDef[][] = [
      [
        { text: '강점 (Strength)', borderFillId: this.borderGrid(this.theme.series[0]!), align: 'CENTER', bold: true, color: '#FFFFFF' },
        { text: '약점 (Weakness)', borderFillId: this.borderGrid(this.theme.series[1]!), align: 'CENTER', bold: true, color: '#FFFFFF' },
      ],
      [
        { text: fmt(kw.S), borderFillId: this.borderGrid(this.theme.tint), align: 'LEFT', heightMm: 16 },
        { text: fmt(kw.W), borderFillId: this.borderGrid('#FFFFFF'), align: 'LEFT', heightMm: 16 },
      ],
      [
        { text: '기회 (Opportunity)', borderFillId: this.borderGrid(this.theme.series[2]!), align: 'CENTER', bold: true, color: '#FFFFFF' },
        { text: '위협 (Threat)', borderFillId: this.borderGrid(this.theme.series[3]!), align: 'CENTER', bold: true, color: '#FFFFFF' },
      ],
      [
        { text: fmt(kw.O), borderFillId: this.borderGrid('#FFFFFF'), align: 'LEFT', heightMm: 16 },
        { text: fmt(kw.T), borderFillId: this.borderGrid(this.theme.tint), align: 'LEFT', heightMm: 16 },
      ],
    ]
    const strat = kw.strategy as Record<string, string> | undefined
    if (strat && Object.keys(strat).length > 0) {
      for (const [k, v] of Object.entries(strat)) {
        rows.push([
          { text: `${k} 전략`, borderFillId: this.borderGrid(this.theme.headFill), align: 'CENTER', bold: true },
          { text: String(v), borderFillId: this.borderGrid('#FFFFFF'), align: 'LEFT' },
        ])
      }
    }
    this.addTable([half, half], rows)
  }

  private blockStackedLayers(items: readonly (readonly string[])[]): void {
    const rows: TableCellDef[][] = items.map((row, idx) => [
      {
        text: String(row[0] ?? ''),
        borderFillId: this.borderGrid(this.theme.series[idx % 4]!),
        align: 'CENTER',
        bold: true,
        color: '#FFFFFF',
      },
      {
        text: row.slice(1).map(String).join(' — '),
        borderFillId: this.borderGrid(idx % 2 === 0 ? this.theme.tint : '#FFFFFF'),
        align: 'LEFT',
      },
    ])
    this.addTable([38, this.contentWidthMm - 38], rows)
  }

  private blockPillars(kw: Record<string, unknown>): void {
    const items = (kw.items ?? []) as readonly unknown[]
    if (typeof kw.top === 'string' && kw.top) {
      this.addTable(
        [this.contentWidthMm],
        [[{
          text: kw.top,
          borderFillId: this.borderBox(this.theme.primary, this.theme.primary, '0.2 mm'),
          align: 'CENTER',
          bold: true,
          color: '#FFFFFF',
          heightMm: 9,
        }]],
        { nextPt: 1 },
      )
    }
    if (items.length > 0) {
      const colW = this.contentWidthMm / items.length
      const widths = items.map(() => colW)
      const head: TableCellDef[] = items.map((entry, i) => {
        const arr = Array.isArray(entry) ? entry : []
        return {
          text: `${String(arr[0] ?? '')}\n${String(arr[1] ?? '')}`,
          borderFillId: this.borderBox(this.theme.series[i % 4]!, '#FFFFFF', '0.2 mm'),
          align: 'CENTER',
          bold: true,
          color: '#FFFFFF',
          heightMm: 12,
        }
      })
      const body: TableCellDef[] = items.map((entry) => {
        const arr = Array.isArray(entry) ? entry : []
        const list = Array.isArray(arr[2]) ? arr[2].map((x) => `▸ ${String(x)}`).join('\n') : String(arr[2] ?? '')
        return { text: list, borderFillId: this.borderGrid(this.theme.tint), align: 'LEFT', heightMm: 16 }
      })
      const footer: TableCellDef[] = items.map((entry) => {
        const arr = Array.isArray(entry) ? entry : []
        return {
          text: String(arr[3] ?? ''),
          borderFillId: this.borderGrid(this.theme.headFill),
          align: 'CENTER',
          bold: true,
        }
      })
      this.addTable(widths, [head, body, footer], { nextPt: 1 })
    }
    if (typeof kw.bottom === 'string' && kw.bottom) {
      this.addTable(
        [this.contentWidthMm],
        [[{
          text: kw.bottom,
          borderFillId: this.borderBox(this.theme.plate, this.theme.primary, '0.2 mm'),
          align: 'CENTER',
          bold: true,
          color: this.theme.primary,
          heightMm: 8.5,
        }]],
      )
    }
  }

  private blockRoadmap(phases: readonly unknown[]): void {
    const cards: [string, string][] = phases.map((ph) => {
      const arr = Array.isArray(ph) ? ph : []
      const period = String(arr[0] ?? '')
      const title = String(arr[1] ?? '')
      const tasks = Array.isArray(arr[2]) ? arr[2].map((t) => `▸ ${String(t)}`).join('\n') : ''
      const milestone = arr[3] ? `\n◆ ${String(arr[3])}` : ''
      return [`${period} ${title}`.trim(), `${tasks}${milestone}`.trim()]
    })
    this.blockHorizontalCards(cards, true)
  }

  private blockMatrix(kw: Record<string, unknown>): void {
    const quads = (kw.quads ?? ['1사분면', '2사분면', '3사분면', '4사분면']) as readonly string[]
    const half = this.contentWidthMm / 2
    this.addTable(
      [half, half],
      [
        [
          { text: String(quads[0] ?? ''), borderFillId: this.borderGrid(this.theme.tint), align: 'CENTER', bold: true, heightMm: 16 },
          { text: String(quads[1] ?? ''), borderFillId: this.borderGrid(this.theme.headFill), align: 'CENTER', bold: true, heightMm: 16 },
        ],
        [
          { text: String(quads[2] ?? ''), borderFillId: this.borderGrid('#FFFFFF'), align: 'CENTER', heightMm: 16 },
          { text: String(quads[3] ?? ''), borderFillId: this.borderGrid(this.theme.tint), align: 'CENTER', heightMm: 16 },
        ],
      ],
    )
  }

  private blockFunnel(items: readonly (readonly [string, number, string])[], unit: string): void {
    const rows = items.map(([step, val, note]) => [step, `${val}${unit}`, note ?? ''])
    this.blockTable([], { header: ['단계', '규모', '설명'], rows, zebra: true })
  }

  private blockHero(kw: Record<string, unknown>): void {
    const title = String(kw.title ?? '')
    const sub = String(kw.sub ?? '')
    const tag = String(kw.tag ?? '')
    const rows: TableCellDef[][] = [
      [
        {
          text: tag ? `[${tag}] ${title}` : title,
          borderFillId: this.borderBox(this.theme.primary, this.theme.primary, '0.25 mm'),
          align: 'CENTER',
          fontRole: 'display',
          sizePt: 16,
          bold: true,
          color: '#FFFFFF',
          heightMm: 14,
        },
      ],
    ]
    if (sub) {
      rows.push([
        {
          text: sub,
          borderFillId: this.borderOpen(this.theme.tint, this.theme.primary, this.theme.line),
          align: 'CENTER',
          sizePt: 10,
          color: this.preset.color.ink,
          heightMm: 8.5,
        },
      ])
    }
    this.addTable([this.contentWidthMm], rows)
  }

  private blockInfo(rows: readonly (readonly string[])[]): void {
    const pairs: [string, string][] = rows.map((r) =>
      r.length >= 3 ? [String(r[1] ?? ''), String(r[2] ?? '')] : [String(r[0] ?? ''), String(r[1] ?? '')],
    )
    this.blockKeyValue(pairs, 32)
  }

  private blockApproval(roles: readonly string[]): void {
    const colW = 22
    const spacerW = Math.max(20, this.contentWidthMm - 14 - roles.length * colW)
    const widths = [spacerW, 14, ...roles.map(() => colW)]
    const head: TableCellDef[] = [
      { text: '', borderFillId: this.borderFillOnly(null) },
      { text: '결재', borderFillId: this.borderGrid(this.theme.headFill), align: 'CENTER', bold: true },
      ...roles.map((r) => ({
        text: r,
        borderFillId: this.borderGrid(this.theme.headFill),
        align: 'CENTER' as const,
        bold: true,
      })),
    ]
    const signRow: TableCellDef[] = [
      { text: '', borderFillId: this.borderFillOnly(null) },
      { text: '', borderFillId: this.borderGrid(this.theme.headFill), heightMm: 14 },
      ...roles.map(() => ({ text: '', borderFillId: this.borderGrid('#FFFFFF'), heightMm: 14 })),
    ]
    this.addTable(widths, [head, signRow])
  }

  private blockSign(org: string, date: string): void {
    if (date) this.addParagraph(date, { align: 'CENTER', sizePt: 10.5, prevPt: 10, nextPt: 4 })
    if (org) {
      this.addParagraph(org, {
        align: 'CENTER',
        fontRole: 'head',
        sizePt: 14,
        bold: true,
        color: this.preset.color.ink,
        prevPt: 2,
        nextPt: 4,
      })
    }
  }

  private blockSlip(kw: Record<string, unknown>): void {
    const title = String(kw.title ?? '신청서')
    const fields = (kw.fields ?? []) as readonly (readonly [string, string])[]
    const to = String(kw.to ?? '')
    this.addParagraph(title, {
      align: 'CENTER',
      fontRole: 'head',
      sizePt: 12,
      bold: true,
      color: this.theme.primary,
      prevPt: 3,
      nextPt: 2,
    })
    if (fields.length > 0) this.blockKeyValue(fields, 34)
    if (to) {
      this.addParagraph(`${to} 귀하`, { align: 'RIGHT', bold: true, sizePt: 10.5, prevPt: 4, nextPt: 2 })
    }
  }

  private blockCalendar(year: number, month: number, marks: Record<string, string>): void {
    this.addParagraph(`${year}년 ${month}월 일정`, {
      align: 'CENTER',
      fontRole: 'head',
      bold: true,
      color: this.theme.primary,
      prevPt: 3,
      nextPt: 2,
    })
    const days = ['일', '월', '화', '수', '목', '금', '토']
    const colW = this.contentWidthMm / 7
    const widths = days.map(() => colW)
    const firstDow = new Date(year, month - 1, 1).getDay()
    const daysInMonth = new Date(year, month, 0).getDate()
    const headRow: TableCellDef[] = days.map((d, idx) => ({
      text: d,
      borderFillId: this.borderGrid(this.theme.headFill),
      align: 'CENTER',
      bold: true,
      color: idx === 0 ? '#B42318' : idx === 6 ? '#1D4E89' : this.preset.color.ink,
    }))
    const rows: TableCellDef[][] = [headRow]
    let day = 1 - firstDow
    while (day <= daysInMonth) {
      const week: TableCellDef[] = []
      for (let d = 0; d < 7; d += 1) {
        if (day >= 1 && day <= daysInMonth) {
          const mark = marks[String(day)] ?? ''
          week.push({
            text: mark ? `${day}\n${mark}` : String(day),
            borderFillId: this.borderGrid(mark ? this.theme.tint : '#FFFFFF'),
            align: 'LEFT',
            color: d === 0 ? '#B42318' : d === 6 ? '#1D4E89' : this.preset.color.text,
            sizePt: 8.5,
            heightMm: 11,
          })
        } else {
          week.push({ text: '', borderFillId: this.borderGrid('#FFFFFF'), heightMm: 11 })
        }
        day += 1
      }
      rows.push(week)
    }
    this.addTable(widths, rows)
  }

  private renderTocXml(): string {
    if (this.tocEntries.length === 0) return ''
    const ppId = this.ensureParaPr({
      align: 'LEFT',
      lineSpacing: 150,
      prevPt: 1,
      nextPt: 2,
      indentMm: 0,
    })
    return this.tocEntries
      .map((entry) => {
        const prefix = entry.level === 1 ? '' : '   '
        const runs = this.renderRunsXml(`${prefix}${entry.label}`, {
          fontRole: entry.level === 1 ? 'head' : 'body',
          sizePt: entry.level === 1 ? 10.5 : 9.5,
          bold: entry.level === 1,
          color: entry.level === 1 ? this.preset.color.ink : this.preset.color.text,
        })
        return `<hp:p id="${this.allocId()}" paraPrIDRef="${ppId}" styleIDRef="0" pageBreak="0" columnBreak="0" merged="0">${runs}</hp:p>`
      })
      .join('')
  }

  private buildHeaderXml(): string {
    const langs = ['HANGUL', 'LATIN', 'HANJA', 'JAPANESE', 'OTHER', 'SYMBOL', 'USER']
    const fontfaceXml = langs
      .map((lang) => {
        const items = this.fontNames
          .map(
            (face, id) =>
              `<hh:font id="${id}" face="${encodeXmlAttr(face)}" type="TTF" isEmbedded="0"><hh:typeInfo familyType="FCAT_GOTHIC" weight="6" proportion="4" contrast="0" strokeVariation="1" armStyle="1" letterform="1" midline="1" xHeight="1"/></hh:font>`,
          )
          .join('')
        return `<hh:fontface lang="${lang}" fontCnt="${this.fontNames.length}">${items}</hh:fontface>`
      })
      .join('')

    const bfXml = this.borderFills
      .map(({ id, spec }) => {
        const fillXml = spec.fill
          ? `<hc:fillBrush><hc:winBrush faceColor="${spec.fill}" hatchColor="#999999" alpha="0"/></hc:fillBrush>`
          : ''
        return (
          `<hh:borderFill id="${id}" threeD="0" shadow="0" centerLine="NONE" breakCellSeparateLine="0">` +
          `<hh:slash type="NONE" Crooked="0" isCounter="0"/><hh:backSlash type="NONE" Crooked="0" isCounter="0"/>` +
          `<hh:leftBorder type="${spec.left.type}" width="${spec.left.width}" color="${spec.left.color}"/>` +
          `<hh:rightBorder type="${spec.right.type}" width="${spec.right.width}" color="${spec.right.color}"/>` +
          `<hh:topBorder type="${spec.top.type}" width="${spec.top.width}" color="${spec.top.color}"/>` +
          `<hh:bottomBorder type="${spec.bottom.type}" width="${spec.bottom.width}" color="${spec.bottom.color}"/>` +
          `<hh:diagonal type="NONE" width="0.1 mm" color="#000000"/>` +
          `${fillXml}</hh:borderFill>`
        )
      })
      .join('')

    const cpXml = this.charProps
      .map(({ id, spec }) => {
        const h = Math.round(spec.sizePt * 100)
        const shade = spec.shade ?? 'none'
        const boldTag = spec.bold ? '<hh:bold/>' : ''
        const ulType = spec.underline ? 'BOTTOM' : 'NONE'
        return (
          `<hh:charPr id="${id}" height="${h}" textColor="${spec.color}" shadeColor="${shade}" useFontSpace="0" useKerning="0" symMark="NONE" borderFillIDRef="1">` +
          `<hh:fontRef hangul="${spec.fontId}" latin="${spec.fontId}" hanja="${spec.fontId}" japanese="${spec.fontId}" other="${spec.fontId}" symbol="${spec.fontId}" user="${spec.fontId}"/>` +
          `<hh:ratio hangul="100" latin="100" hanja="100" japanese="100" other="100" symbol="100" user="100"/>` +
          `<hh:spacing hangul="0" latin="0" hanja="0" japanese="0" other="0" symbol="0" user="0"/>` +
          `<hh:relSz hangul="100" latin="100" hanja="100" japanese="100" other="100" symbol="100" user="100"/>` +
          `<hh:offset hangul="0" latin="0" hanja="0" japanese="0" other="0" symbol="0" user="0"/>` +
          `${boldTag}` +
          `<hh:underline type="${ulType}" shape="SOLID" color="${spec.color}"/>` +
          `<hh:strikeout shape="NONE" color="#000000"/>` +
          `<hh:outline type="NONE"/>` +
          `<hh:shadow type="NONE" color="#C0C0C0" offsetX="10" offsetY="10"/>` +
          `</hh:charPr>`
        )
      })
      .join('')

    const ppXml = this.paraProps
      .map(({ id, spec }) => {
        const left = mm(spec.indentMm) * 2
        const prev = Math.round(spec.prevPt * 200)
        const next = Math.round(spec.nextPt * 200)
        return (
          `<hh:paraPr id="${id}" tabPrIDRef="0" condense="0" fontLineHeight="0" snapToGrid="1" suppressLineNumbers="0" checked="0">` +
          `<hh:align horizontal="${spec.align}" vertical="BASELINE"/>` +
          `<hh:heading type="NONE" idRef="0" level="0"/>` +
          `<hh:breakSetting breakLatinWord="KEEP_WORD" breakNonLatinWord="KEEP_WORD" widowOrphan="0" keepWithNext="0" keepLines="0" pageBreakBefore="0" lineWrap="BREAK"/>` +
          `<hh:autoSpacing eAsianEng="0" eAsianNum="0"/>` +
          `<hh:margin><hc:intent value="0" unit="HWPUNIT"/><hc:left value="${left}" unit="HWPUNIT"/><hc:right value="0" unit="HWPUNIT"/><hc:prev value="${prev}" unit="HWPUNIT"/><hc:next value="${next}" unit="HWPUNIT"/></hh:margin>` +
          `<hh:lineSpacing type="PERCENT" value="${spec.lineSpacing}" unit="HWPUNIT"/>` +
          `<hh:border borderFillIDRef="1" offsetLeft="0" offsetRight="0" offsetTop="0" offsetBottom="0" connect="0" ignoreMargin="0"/>` +
          `</hh:paraPr>`
        )
      })
      .join('')

    return (
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<hh:head xmlns:hh="http://www.hancom.co.kr/hwpml/2011/head" xmlns:hc="http://www.hancom.co.kr/hwpml/2011/core" version="1.5" secCnt="1">` +
      `<hh:beginNum page="1" footnote="1" endnote="1" pic="1" tbl="1" equation="1"/>` +
      `<hh:refList>` +
      `<hh:fontfaces itemCnt="${langs.length}">${fontfaceXml}</hh:fontfaces>` +
      `<hh:borderFills itemCnt="${this.borderFills.length}">${bfXml}</hh:borderFills>` +
      `<hh:charProperties itemCnt="${this.charProps.length}">${cpXml}</hh:charProperties>` +
      `<hh:tabProperties itemCnt="1"><hh:tabPr id="0" autoTabLeft="0" autoTabRight="0"/></hh:tabProperties>` +
      `<hh:numberings itemCnt="1"><hh:numbering id="1" start="0"/></hh:numberings>` +
      `<hh:paraProperties itemCnt="${this.paraProps.length}">${ppXml}</hh:paraProperties>` +
      `<hh:styles itemCnt="1"><hh:style id="0" type="PARA" name="바탕글" engName="Normal" paraPrIDRef="0" charPrIDRef="0" nextStyleIDRef="0" langID="1042" lockForm="0"/></hh:styles>` +
      `</hh:refList></hh:head>`
    )
  }

  private buildSectionXml(): string {
    if (this.tocPlaceholderIdx >= 0) {
      this.bodyXml[this.tocPlaceholderIdx] = this.renderTocXml()
    }
    const [topMm, bottomMm, leftMm, rightMm] = this.marginsMm
    const secPrXml =
      `<hp:secPr id="" textDirection="HORIZONTAL" spaceColumns="1134" tabStop="8000" tabStopVal="4000" tabStopUnit="HWPUNIT" outlineShapeIDRef="1" memoShapeIDRef="0" textVerticalWidthHead="0" masterPageCnt="0">` +
      `<hp:grid lineGrid="0" charGrid="0" wonggojiFormat="0"/>` +
      `<hp:startNum pageStartsOn="BOTH" page="0" pic="0" tbl="0" equation="0"/>` +
      `<hp:visibility hideFirstHeader="0" hideFirstFooter="0" hideFirstMasterPage="0" border="SHOW_ALL" fill="SHOW_ALL" hideFirstPageNum="0" hideFirstEmptyLine="0" showLineNumber="0"/>` +
      `<hp:pagePr landscape="WIDELY" width="59528" height="84186" gutterType="LEFT_ONLY">` +
      `<hp:margin header="${mm(10)}" footer="${mm(10)}" gutter="0" left="${mm(leftMm)}" right="${mm(rightMm)}" top="${mm(topMm)}" bottom="${mm(bottomMm)}"/>` +
      `</hp:pagePr>` +
      `<hp:pageBorderFill type="BOTH" borderFillIDRef="1" textBorder="PAPER" headerInside="0" footerInside="0" fillArea="PAPER"><hp:offset left="1417" right="1417" top="1417" bottom="1417"/></hp:pageBorderFill>` +
      `</hp:secPr>`

    const pageNumCtrl = this.pageNumber
      ? `<hp:ctrl><hp:pageNum pos="BOTTOM_CENTER" formatType="DIGIT" sideChar="-"/></hp:ctrl>`
      : ''
    const firstP = `<hp:p id="${this.allocId()}" paraPrIDRef="0" styleIDRef="0" pageBreak="0" columnBreak="0" merged="0"><hp:run charPrIDRef="0">${secPrXml}${pageNumCtrl}</hp:run><hp:run charPrIDRef="0"><hp:t/></hp:run></hp:p>`

    return (
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<hs:sec xmlns:ha="http://www.hancom.co.kr/hwpml/2011/app" xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph" xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section" xmlns:hc="http://www.hancom.co.kr/hwpml/2011/core" xmlns:hh="http://www.hancom.co.kr/hwpml/2011/head">` +
      `${firstP}${this.bodyXml.join('')}` +
      `</hs:sec>`
    )
  }

  async finish(): Promise<Uint8Array> {
    const sectionXml = this.buildSectionXml()
    const headerXml = this.buildHeaderXml()
    const nowIso = new Date().toISOString()

    const zip = new JSZip()
    zip.file('mimetype', 'application/hwp+zip', { compression: 'STORE' })
    zip.file(
      'version.xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><hv:HCFVersion xmlns:hv="http://www.hancom.co.kr/hwpml/2011/version" tagetApplication="WORDPROCESSOR" major="5" minor="1" micro="1" buildNumber="0" os="1" xmlVersion="1.5" application="Hancom Office Hangul" appVersion="12, 0, 0, 0"/>`,
    )
    zip.file(
      'settings.xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><ha:HWPApplicationSetting xmlns:ha="http://www.hancom.co.kr/hwpml/2011/app" xmlns:config="urn:oasis:names:tc:opendocument:xmlns:config:1.0"><ha:CaretPosition listIDRef="0" paraIDRef="0" pos="0"/></ha:HWPApplicationSetting>`,
    )
    zip.file(
      'META-INF/container.xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><ocf:container xmlns:ocf="urn:oasis:names:tc:opendocument:xmlns:container" xmlns:hpf="http://www.hancom.co.kr/schema/2011/hpf"><ocf:rootfiles><ocf:rootfile full-path="Contents/content.hpf" media-type="application/hwpml-package+xml"/></ocf:rootfiles></ocf:container>`,
    )
    zip.file(
      'META-INF/manifest.xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><odf:manifest xmlns:odf="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0"/>`,
    )
    zip.file(
      'Contents/content.hpf',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<opf:package xmlns:opf="http://www.idpf.org/2007/opf/" version="" unique-identifier="" id="">` +
        `<opf:metadata><opf:title>${encodeXmlText(this.docTitle)}</opf:title><opf:language>ko</opf:language>` +
        `<opf:meta name="creator" content="text">${encodeXmlText(this.author)}</opf:meta>` +
        `<opf:meta name="CreatedDate" content="text">${nowIso}</opf:meta>` +
        `<opf:meta name="ModifiedDate" content="text">${nowIso}</opf:meta></opf:metadata>` +
        `<opf:manifest>` +
        `<opf:item id="header" href="Contents/header.xml" media-type="application/xml"/>` +
        `<opf:item id="section0" href="Contents/section0.xml" media-type="application/xml"/>` +
        `<opf:item id="settings" href="settings.xml" media-type="application/xml"/>` +
        `</opf:manifest>` +
        `<opf:spine><opf:itemref idref="header" linear="yes"/><opf:itemref idref="section0" linear="yes"/></opf:spine>` +
        `</opf:package>`,
    )
    zip.file('Contents/header.xml', headerXml)
    zip.file('Contents/section0.xml', sectionXml)
    zip.file('Preview/PrvText.txt', this.previewLines.join('\n').slice(0, 1500))
    return zip.generateAsync({ type: 'uint8array' })
  }
}

function normalizeBlock(raw: HwpxBlockSpec): {
  type: string
  args: readonly unknown[]
  kw: Record<string, unknown>
} {
  if (Array.isArray(raw)) {
    const type = String(raw[0] ?? '')
    const rest = raw.slice(1)
    const last = rest[rest.length - 1]
    if (
      rest.length > 0 &&
      typeof last === 'object' &&
      last !== null &&
      !Array.isArray(last)
    ) {
      return {
        type,
        args: rest.slice(0, -1),
        kw: last as Record<string, unknown>,
      }
    }
    return { type, args: rest, kw: {} }
  }
  const obj = raw as Record<string, unknown>
  return { type: String(obj.type ?? ''), args: [], kw: obj }
}

export async function buildHwpxFromSpec(spec: HwpxDocumentSpec): Promise<HwpxBuildResult> {
  if (!spec || !Array.isArray(spec.blocks) || spec.blocks.length === 0) {
    throw new Error('HWPX spec requires a non-empty `blocks` array')
  }
  const builder = new HwpxDocBuilder(spec)
  for (const block of spec.blocks) {
    builder.addBlock(block)
  }
  const bytes = await builder.finish()
  return {
    bytes,
    blockCount: spec.blocks.length,
    tableCount: builder.tableCount,
    paragraphCount: builder.paragraphCount,
    preset: builder.preset.name,
  }
}

export {
  HWPX_FONT_SETS,
  HWPX_PRESETS,
  HWPX_THEMES,
  resolveHwpxTheme,
  type HwpxFontSet,
  type HwpxPreset,
  type HwpxPresetName,
  type ResolvedHwpxTheme,
} from './hwpx-spec-themes'
