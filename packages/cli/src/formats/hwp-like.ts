import JSZip from 'jszip'
import { loadUserZip } from './gated-zip'
import {
  appendChild,
  childElements,
  cloneXmlElement,
  createXmlElement,
  createXmlText,
  descendants,
  firstChildElement,
  hwpDirectParagraphText,
  hwpTextOfT,
  insertBefore,
  parseXml,
  removeNode,
  serializeXml,
  type XmlElement,
} from './hwp-xml'

const TOTAL_LABELS = new Set(['계', '합계', '총계', '소계', '합'])
const CTRL_CHILDREN = new Set(['colPr', 'header', 'footer', 'pageNum', 'pageHiding', 'newNum'])
const GRAPHIC_OBJECTS = new Set([
  'pic',
  'container',
  'rect',
  'ellipse',
  'line',
  'polygon',
  'equation',
  'ole',
])

export type HwpStyleKind =
  | 'title'
  | 'meta'
  | 'h1'
  | 'h2'
  | 'h3'
  | 'h4'
  | 'b1'
  | 'b2'
  | 'b3'
  | 'b4'
  | 'note'
  | 'att'
  | 'body'
  | 'blank'

const KIND_PATTERNS: readonly [HwpStyleKind, RegExp][] = [
  ['h1', /^\s*[ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩ]+\s*\./],
  ['h2', /^\s*\d{1,2}\s*\.\s/],
  ['h3', /^\s*[가-하]\s*\.\s/],
  ['h4', /^\s*\d{1,2}\)\s/],
  ['b1', /^\s*[□■◆◇▣]/],
  ['b2', /^\s*[ㅇ○◦∘●]/],
  ['b3', /^\s*[-‐－]\s/],
  ['b4', /^\s*[·∙ㆍ•]\s?/],
  ['note', /^\s*[※＊*]/],
  ['att', /^\s*붙\s*임/],
]

const KIND_LABELS: Readonly<Record<HwpStyleKind, string>> = {
  title: '제목',
  meta: '날짜·부서 줄',
  h1: 'Ⅰ. 장 제목',
  h2: '1. 절 제목',
  h3: '가. 항 제목',
  h4: '1) 아래 항목',
  b1: '□ 항목',
  b2: '○ 항목',
  b3: '- 항목',
  b4: '· 항목',
  note: '※ 참고',
  att: '붙임',
  body: '본문',
  blank: '빈 문단',
}

const KIND_FALLBACKS: Readonly<Record<HwpStyleKind, readonly HwpStyleKind[]>> = {
  title: ['h1', 'h2', 'body'],
  meta: ['body', 'b1'],
  h1: ['h2', 'b1', 'body'],
  h2: ['h1', 'h3', 'b1', 'body'],
  h3: ['h2', 'h1', 'b2', 'body'],
  h4: ['h3', 'h2', 'b3', 'body'],
  b1: ['body', 'h2', 'b2'],
  b2: ['b1', 'b3', 'body'],
  b3: ['b2', 'b4', 'b1', 'body'],
  b4: ['b3', 'b2', 'body'],
  note: ['b3', 'body', 'b2'],
  att: ['note', 'body', 'b3'],
  body: ['b1', 'b2', 'b3', 'h2'],
  blank: ['body'],
}

const HEAD_RE =
  /^(\s*(?:[ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩ]+\s*\.|\d{1,2}\s*\.|[가-하]\s*\.|\d{1,2}\)|[□■◆◇▣ㅇ○◦∘●‐－·∙ㆍ•※＊*-]|붙\s*임(?:\s*\d+\.)?)\s*)?(\([^()]{1,14}\)\s*|[^:：()]{1,12}[:：]\s+)?([\s\S]*)$/

export interface HwpStyleKindSummary {
  readonly kind: HwpStyleKind
  readonly label: string
  readonly count: number
  readonly font: string
  readonly sizePt: number
  readonly align: string
  readonly sample: string
}

export interface HwpStyleInspection {
  readonly sectionCount: number
  readonly paragraphCount: number
  readonly hasTable: boolean
  readonly tableShape: { rows: number; cols: number } | null
  readonly kinds: readonly HwpStyleKindSummary[]
}

export interface HwpStyleCloneResult {
  readonly bytes: Uint8Array
  readonly paragraphCount: number
  readonly tableCount: number
  readonly warnings: readonly string[]
}

interface ParsedRef {
  readonly zip: JSZip
  readonly headerXml: string
  readonly sectionPaths: string[]
  readonly secDoc: ReturnType<typeof parseXml>
  readonly templates: Map<HwpStyleKind, XmlElement>
  readonly counts: Map<HwpStyleKind, number>
  readonly tablePara: XmlElement | null
  readonly ctrls: XmlElement[]
  readonly charProps: Map<string, XmlElement>
  readonly paraProps: Map<string, XmlElement>
  readonly fonts: Map<string, string>
}

function paragraphObjects(p: XmlElement): XmlElement[] {
  const out: XmlElement[] = []
  for (const r of childElements(p, 'run')) {
    for (const ch of childElements(r)) {
      if (ch.localName !== 't') out.push(ch)
    }
  }
  return out
}

function sizePtOf(p: XmlElement, charProps: ReadonlyMap<string, XmlElement>): number {
  const runs = childElements(p, 'run').filter(
    (r) => childElements(r, 't').map(hwpTextOfT).join('').trim().length > 0,
  )
  const first = runs[0]
  if (!first) return 0
  const cp = charProps.get(first.attrs.get('charPrIDRef') ?? '')
  return cp ? Number(cp.attrs.get('height') ?? '1000') / 100 : 10
}

function fontOf(
  p: XmlElement,
  charProps: ReadonlyMap<string, XmlElement>,
  fonts: ReadonlyMap<string, string>,
): string {
  const runs = childElements(p, 'run')
  const nonEmpty = runs.find(
    (r) => childElements(r, 't').map(hwpTextOfT).join('').trim().length > 0,
  )
  const target = nonEmpty ?? runs[0]
  if (!target) return ''
  const cp = charProps.get(target.attrs.get('charPrIDRef') ?? '')
  const fr = cp ? firstChildElement(cp, 'fontRef') : undefined
  return fr ? (fonts.get(fr.attrs.get('hangul') ?? '') ?? '') : ''
}

function alignOf(p: XmlElement, paraProps: ReadonlyMap<string, XmlElement>): string {
  const pp = paraProps.get(p.attrs.get('paraPrIDRef') ?? '')
  if (!pp) return 'JUSTIFY'
  const al = firstChildElement(pp, 'align') ?? descendants(pp, 'align')[0]
  return al?.attrs.get('horizontal') ?? 'JUSTIFY'
}

async function analyzeRef(bytes: Uint8Array): Promise<ParsedRef> {
  const zip = await loadUserZip(bytes)
  const headerXml = (await zip.file('Contents/header.xml')?.async('string')) ?? ''
  const headerDoc = parseXml(headerXml)
  const sectionPaths = Object.keys(zip.files)
    .filter((n) => /^Contents\/section\d+\.xml$/.test(n))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
  const secDoc = parseXml(await zip.file(sectionPaths[0]!)!.async('string'))

  const charProps = new Map<string, XmlElement>()
  for (const cp of descendants(headerDoc.root, 'charPr')) {
    const id = cp.attrs.get('id')
    if (id) charProps.set(id, cp)
  }
  const paraProps = new Map<string, XmlElement>()
  for (const pp of descendants(headerDoc.root, 'paraPr')) {
    const id = pp.attrs.get('id')
    if (id) paraProps.set(id, pp)
  }
  const fonts = new Map<string, string>()
  for (const ff of descendants(headerDoc.root, 'fontface')) {
    if (ff.attrs.get('lang') === 'HANGUL') {
      for (const f of childElements(ff, 'font')) {
        const id = f.attrs.get('id')
        const face = f.attrs.get('face')
        if (id && face) fonts.set(id, face)
      }
    }
  }

  const paras = childElements(secDoc.root, 'p')
  const texts = paras.map((p) => ({ p, raw: hwpDirectParagraphText(p), trimmed: hwpDirectParagraphText(p).trim() }))
  const firstTexts = texts.filter((item) => item.trimmed.length > 0).slice(0, 3)
  let bigPara: XmlElement | null = null
  let bigSize = -1
  for (const item of firstTexts) {
    const s = sizePtOf(item.p, charProps)
    if (s > bigSize) {
      bigSize = s
      bigPara = item.p
    }
  }

  const grouped = new Map<HwpStyleKind, XmlElement[]>()
  const ctrls: XmlElement[] = []
  let tablePara: XmlElement | null = null
  let prevKind: HwpStyleKind | null = null

  for (const { p, raw, trimmed } of texts) {
    const objs = paragraphObjects(p)
    for (const o of objs) {
      if (
        o.localName === 'secPr' ||
        (o.localName === 'ctrl' && childElements(o).some((c) => CTRL_CHILDREN.has(c.localName)))
      ) {
        ctrls.push(o)
      }
    }
    if (objs.some((o) => o.localName === 'tbl')) {
      if (!tablePara) tablePara = p
      continue
    }
    if (objs.some((o) => GRAPHIC_OBJECTS.has(o.localName))) continue

    let kind: HwpStyleKind
    if (!trimmed) {
      kind = 'blank'
    } else if (prevKind === 'att' && /^\s/.test(raw)) {
      kind = 'att'
    } else if (p === bigPara && sizePtOf(p, charProps) >= bigSize && bigSize > 0) {
      kind = 'title'
    } else if (alignOf(p, paraProps) === 'RIGHT' && trimmed.length <= 60) {
      kind = 'meta'
    } else {
      const matched = KIND_PATTERNS.find(([, re]) => re.test(trimmed))
      kind = matched ? matched[0] : 'body'
    }

    const list = grouped.get(kind) ?? []
    list.push(p)
    grouped.set(kind, list)
    prevKind = kind
  }

  const templates = new Map<HwpStyleKind, XmlElement>()
  const counts = new Map<HwpStyleKind, number>()
  for (const [k, list] of grouped) {
    counts.set(k, list.length)
    templates.set(k, list[0]!)
  }

  return {
    zip,
    headerXml,
    sectionPaths,
    secDoc,
    templates,
    counts,
    tablePara,
    ctrls,
    charProps,
    paraProps,
    fonts,
  }
}

export async function inspectHwpxStyle(bytes: Uint8Array): Promise<HwpStyleInspection> {
  const ref = await analyzeRef(bytes)
  const order: HwpStyleKind[] = [
    'title',
    'meta',
    'h1',
    'h2',
    'h3',
    'h4',
    'b1',
    'b2',
    'b3',
    'b4',
    'note',
    'att',
    'body',
    'blank',
  ]
  const kinds: HwpStyleKindSummary[] = []
  for (const k of order) {
    const tmpl = ref.templates.get(k)
    if (!tmpl) continue
    kinds.push({
      kind: k,
      label: KIND_LABELS[k],
      count: ref.counts.get(k) ?? 0,
      font: fontOf(tmpl, ref.charProps, ref.fonts) || '?',
      sizePt: sizePtOf(tmpl, ref.charProps),
      align: alignOf(tmpl, ref.paraProps).toLowerCase(),
      sample: hwpDirectParagraphText(tmpl).trim().slice(0, 36),
    })
  }
  let tableShape: { rows: number; cols: number } | null = null
  if (ref.tablePara) {
    const tbl = paragraphObjects(ref.tablePara).find((o) => o.localName === 'tbl')
    if (tbl) {
      tableShape = {
        rows: Number(tbl.attrs.get('rowCnt') ?? '0'),
        cols: Number(tbl.attrs.get('colCnt') ?? '0'),
      }
    }
  }
  return {
    sectionCount: ref.sectionPaths.length,
    paragraphCount: childElements(ref.secDoc.root, 'p').length,
    hasTable: ref.tablePara !== null,
    tableShape,
    kinds,
  }
}

function partCharPrs(p: XmlElement): { mark: string; label: string; rest: string } {
  const runs: [string, string][] = []
  for (const r of childElements(p, 'run')) {
    const cp = r.attrs.get('charPrIDRef') ?? '0'
    const text = childElements(r, 't').map(hwpTextOfT).join('')
    if (text.length > 0) runs.push([cp, text])
  }
  if (runs.length === 0) {
    const fallback = firstChildElement(p, 'run')?.attrs.get('charPrIDRef') ?? '0'
    return { mark: fallback, label: fallback, rest: fallback }
  }
  const full = runs.map(([, s]) => s).join('')
  const m = HEAD_RE.exec(full)
  const cpAt = (idx: number): string => {
    let pos = 0
    for (const [c, s] of runs) {
      if (idx < pos + s.length) return c
      pos += s.length
    }
    return runs[runs.length - 1]![0]
  }
  const a = (m?.[1] ?? '').length
  const b = a + (m?.[2] ?? '').length
  const rest = b < full.length ? cpAt(b) : runs[runs.length - 1]![0]
  return {
    mark: m?.[1] ? cpAt(0) : rest,
    label: m?.[2] ? cpAt(a) : rest,
    rest,
  }
}

function buildParagraphFromTemplate(tmpl: XmlElement, text: string): XmlElement {
  const p = cloneXmlElement(tmpl)
  const cps = partCharPrs(tmpl)
  for (const child of [...childElements(p)]) {
    if (child.localName === 'run' || child.localName === 'linesegarray') removeNode(child)
  }
  const m = HEAD_RE.exec(text)
  const parts: [keyof typeof cps, string][] = [
    ['mark', m?.[1] ?? ''],
    ['label', m?.[2] ?? ''],
    ['rest', m?.[3] ?? ''],
  ]
  const merged: [string, string][] = []
  for (const [role, s] of parts) {
    if (!s) continue
    const cp = cps[role]
    if (merged.length > 0 && merged[merged.length - 1]![0] === cp) {
      merged[merged.length - 1]![1] += s
    } else {
      merged.push([cp, s])
    }
  }
  if (merged.length === 0) merged.push([cps.rest, ''])
  for (const [cp, s] of merged) {
    const run = createXmlElement('hp:run', { charPrIDRef: cp })
    const t = createXmlElement('hp:t', {}, s ? [createXmlText(s)] : [])
    appendChild(run, t)
    appendChild(p, run)
  }
  p.attrs.set('pageBreak', '0')
  p.attrs.set('columnBreak', '0')
  return p
}

function setCellSimpleText(tc: XmlElement, text: string): void {
  const sl = firstChildElement(tc, 'subList')
  if (!sl) return
  const ps = childElements(sl, 'p')
  if (ps.length === 0) return
  const keep = ps[0]!
  for (let i = 1; i < ps.length; i += 1) removeNode(ps[i]!)
  const cp = firstChildElement(keep, 'run')?.attrs.get('charPrIDRef') ?? '0'
  for (const child of [...childElements(keep)]) {
    if (child.localName === 'run' || child.localName === 'linesegarray') removeNode(child)
  }
  const run = createXmlElement('hp:run', { charPrIDRef: cp })
  const t = createXmlElement('hp:t', {}, text ? [createXmlText(text)] : [])
  appendChild(run, t)
  appendChild(keep, run)
}

function buildTableFromTemplate(tablePara: XmlElement, rows: readonly (readonly string[])[]): XmlElement {
  const p = cloneXmlElement(tablePara)
  for (const ls of childElements(p, 'linesegarray')) removeNode(ls)
  const tbl = paragraphObjects(p).find((o) => o.localName === 'tbl')!
  for (const r of childElements(p, 'run')) {
    for (const t of childElements(r, 't')) removeNode(t)
  }
  const trs = childElements(tbl, 'tr')
  const headTr = trs[0]!
  const plainTrs = trs.filter((tr) =>
    childElements(tr, 'tc').every((tc) => {
      const sp = firstChildElement(tc, 'cellSpan')
      return sp?.attrs.get('colSpan') === '1' && sp?.attrs.get('rowSpan') === '1'
    }),
  )
  const bodyCandidates = (plainTrs.length > 0 ? plainTrs : trs).filter((tr) => tr !== headTr)
  const firstTxt = (tr: XmlElement): string => {
    const firstTc = childElements(tr, 'tc')[0]
    if (!firstTc) return ''
    return descendants(firstTc, 'p').map(hwpDirectParagraphText).join('').replace(/\s+/g, '')
  }
  const totalTr = trs.slice(1).find((tr) => TOTAL_LABELS.has(firstTxt(tr))) ?? null
  const bodyTr = bodyCandidates.find((tr) => tr !== totalTr) ?? bodyCandidates[0] ?? headTr

  const colCount = Math.max(...rows.map((r) => r.length), 1)
  const totalWidth = Number(firstChildElement(tbl, 'sz')?.attrs.get('width') ?? '45354')
  const templateWidths = childElements(bodyTr, 'tc').map((tc) =>
    Number(firstChildElement(tc, 'cellSz')?.attrs.get('width') ?? '0'),
  )

  let widths: number[]
  if (templateWidths.length === colCount && templateWidths.every((w) => w > 0)) {
    widths = templateWidths
  } else {
    const weights = Array.from({ length: colCount }, (_, ci) => {
      const maxLen = Math.max(...rows.map((r) => (r[ci] ?? '').length), 0)
      return Math.min(Math.max(maxLen, 3), 24)
    })
    const weightSum = weights.reduce((acc, w) => acc + w, 0)
    widths = weights.map((w) => Math.floor((totalWidth * w) / weightSum))
    const used = widths.slice(0, -1).reduce((acc, w) => acc + w, 0)
    widths[widths.length - 1] = totalWidth - used
  }

  for (const tr of trs) removeNode(tr)

  let totalHeight = 0
  for (let ri = 0; ri < rows.length; ri += 1) {
    const row = rows[ri]!
    const isTotal = totalTr !== null && ri > 0 && TOTAL_LABELS.has((row[0] ?? '').replace(/\s+/g, ''))
    const srcTr = ri === 0 ? headTr : isTotal ? totalTr : bodyTr
    const srcCells = childElements(srcTr, 'tc')
    const newTr = cloneXmlElement(srcTr)
    for (const c of childElements(newTr, 'tc')) removeNode(c)
    const rowHeight = Math.max(
      ...srcCells.map((tc) => Number(firstChildElement(tc, 'cellSz')?.attrs.get('height') ?? '2400')),
      2000,
    )
    for (let ci = 0; ci < colCount; ci += 1) {
      const tc = cloneXmlElement(srcCells[Math.min(ci, srcCells.length - 1)]!)
      const addr = firstChildElement(tc, 'cellAddr')
      const span = firstChildElement(tc, 'cellSpan')
      const sz = firstChildElement(tc, 'cellSz')
      if (addr) {
        addr.attrs.set('colAddr', String(ci))
        addr.attrs.set('rowAddr', String(ri))
      }
      if (span) {
        span.attrs.set('colSpan', '1')
        span.attrs.set('rowSpan', '1')
      }
      if (sz) sz.attrs.set('width', String(widths[ci]!))
      setCellSimpleText(tc, row[ci] ?? '')
      appendChild(newTr, tc)
    }
    appendChild(tbl, newTr)
    totalHeight += rowHeight
  }

  tbl.attrs.set('rowCnt', String(rows.length))
  tbl.attrs.set('colCnt', String(colCount))
  const sz = firstChildElement(tbl, 'sz')
  if (sz) sz.attrs.set('height', String(totalHeight))
  return p
}

type ParsedItem = { kind: 'table'; rows: string[][] } | { kind: HwpStyleKind; text: string }

function parseContentText(contentText: string): ParsedItem[] {
  const out: ParsedItem[] = []
  let activeTable: string[][] | null = null
  let prevKind: HwpStyleKind | null = null

  for (const rawLine of contentText.split(/\r?\n/)) {
    const line = rawLine.trimEnd()
    if (line.startsWith('|')) {
      const cells = line
        .trim()
        .replace(/^\|+|\|+$/g, '')
        .split('|')
        .map((c) => c.trim())
      if (cells.length > 0 && cells.every((c) => !c || /^:?-{2,}:?$/.test(c))) continue
      if (!activeTable) {
        activeTable = []
        out.push({ kind: 'table', rows: activeTable })
      }
      activeTable.push(cells)
      continue
    }
    activeTable = null
    if (prevKind === 'att' && /^\s/.test(line) && line.trim().length > 0) {
      out.push({ kind: 'att', text: line })
      continue
    }
    if (!line.trim()) {
      out.push({ kind: 'blank', text: '' })
      prevKind = 'blank'
      continue
    }
    if (line.startsWith('# ')) {
      out.push({ kind: 'title', text: line.slice(2).trim() })
      prevKind = 'title'
      continue
    }
    if (line.startsWith('> ')) {
      out.push({ kind: 'meta', text: line.slice(2).trim() })
      prevKind = 'meta'
      continue
    }
    const s = line.trim()
    const matched = KIND_PATTERNS.find(([, re]) => re.test(s))
    const kind: HwpStyleKind = matched ? matched[0] : 'body'
    out.push({ kind, text: s })
    prevKind = kind
  }
  return out
}

export async function cloneHwpxStyle(
  exampleBytes: Uint8Array,
  contentText: string,
): Promise<HwpStyleCloneResult> {
  const ref = await analyzeRef(exampleBytes)
  const items = parseContentText(contentText)
  if (items.length === 0) {
    throw new Error('Content text is empty')
  }

  const warnings = new Set<string>()
  const pickTemplate = (kind: HwpStyleKind): XmlElement => {
    const direct = ref.templates.get(kind)
    if (direct) return direct
    for (const fb of KIND_FALLBACKS[kind]) {
      const hit = ref.templates.get(fb)
      if (hit) {
        warnings.add(`예시에 ${KIND_LABELS[kind]} 문단이 없어 ${KIND_LABELS[fb]} 모양으로 대신함`)
        return hit
      }
    }
    return [...ref.templates.values()][0]!
  }

  const newParas: XmlElement[] = []
  let tableCount = 0
  for (const item of items) {
    if (item.kind === 'table') {
      if (!ref.tablePara) {
        warnings.add('예시에 표가 없어 표를 본문 줄로 넣음')
        for (const row of item.rows) {
          newParas.push(buildParagraphFromTemplate(pickTemplate('body'), row.join('  ')))
        }
      } else {
        tableCount += 1
        newParas.push(buildTableFromTemplate(ref.tablePara, item.rows))
      }
    } else {
      newParas.push(buildParagraphFromTemplate(pickTemplate(item.kind), item.text))
    }
  }

  if (ref.ctrls.length > 0 && newParas.length > 0) {
    const first = newParas[0]!
    const firstRun = firstChildElement(first, 'run')
    const holder = createXmlElement('hp:run', {
      charPrIDRef: firstRun?.attrs.get('charPrIDRef') ?? '0',
    })
    for (const c of ref.ctrls) appendChild(holder, cloneXmlElement(c))
    insertBefore(first, holder, first.children[0] ?? null)
  }

  for (const oldP of [...childElements(ref.secDoc.root, 'p')]) removeNode(oldP)
  for (let i = 0; i < newParas.length; i += 1) {
    const p = newParas[i]!
    p.attrs.set('id', String(100000 + i))
    appendChild(ref.secDoc.root, p)
  }

  const secXml = serializeXml(ref.secDoc)
  const usedBins = new Set<string>()
  for (const m of `${secXml}\n${ref.headerXml}`.matchAll(/binaryItemIDRef="([^"]+)"/g)) {
    usedBins.add(m[1]!)
  }

  const droppedFiles = new Set<string>()
  const extraSections = new Set(ref.sectionPaths.slice(1))
  let hpfXml = (await ref.zip.file('Contents/content.hpf')?.async('string')) ?? ''
  if (hpfXml) {
    const hpfDoc = parseXml(hpfXml)
    const titleItem = items.find((i): i is { kind: HwpStyleKind; text: string } => i.kind === 'title')
    for (const it of [...descendants(hpfDoc.root, 'item')]) {
      const href = it.attrs.get('href') ?? ''
      const id = it.attrs.get('id') ?? ''
      if (href.startsWith('BinData/') && !usedBins.has(id)) {
        droppedFiles.add(href)
        removeNode(it)
      } else if (extraSections.has(href)) {
        removeNode(it)
        for (const ir of [...descendants(hpfDoc.root, 'itemref')]) {
          if (ir.attrs.get('idref') === id) removeNode(ir)
        }
      }
    }
    if (titleItem) {
      for (const titleEl of descendants(hpfDoc.root, 'title')) {
        titleEl.children.length = 0
        appendChild(titleEl, createXmlText(titleItem.text))
      }
    }
    hpfXml = serializeXml(hpfDoc)
  }

  const headerOut =
    extraSections.size > 0 ? ref.headerXml.replace(/secCnt="\d+"/, 'secCnt="1"') : ref.headerXml
  const plainPreview = items
    .map((it) => (it.kind === 'table' ? it.rows.map((r) => r.join(' ')).join('\n') : it.text))
    .join('\n')
    .slice(0, 1000)

  const zipOut = new JSZip()
  for (const [name, entry] of Object.entries(ref.zip.files)) {
    if (entry.dir) continue
    if (droppedFiles.has(name) || extraSections.has(name)) continue
    if (name === ref.sectionPaths[0]) {
      zipOut.file(name, secXml, { compression: 'DEFLATE' })
    } else if (name === 'Contents/content.hpf' && hpfXml) {
      zipOut.file(name, hpfXml, { compression: 'DEFLATE' })
    } else if (name === 'Contents/header.xml') {
      zipOut.file(name, headerOut, { compression: 'DEFLATE' })
    } else if (name === 'Preview/PrvText.txt') {
      zipOut.file(name, plainPreview, { compression: 'DEFLATE' })
    } else {
      const raw = await entry.async('uint8array')
      zipOut.file(name, raw, { compression: name === 'mimetype' ? 'STORE' : 'DEFLATE' })
    }
  }

  if (ref.sectionPaths.length > 1) {
    warnings.add(`예시에 구역이 ${ref.sectionPaths.length}개라 첫 구역 모양만 사용함`)
  }

  const bytes = await zipOut.generateAsync({ type: 'uint8array' })
  return {
    bytes,
    paragraphCount: newParas.length,
    tableCount,
    warnings: [...warnings],
  }
}
