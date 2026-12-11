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
  type XmlNode,
} from './hwp-xml'

const TOTAL_LABELS = new Set(['계', '합계', '총계', '소계', '합'])
const UNITS = new Set(['명', '원', '개', '%', '회', '건', '시간', '천 원', '천원', '만 원', '권'])
const MARK_RE =
  /(\{\{[^}]+\}\}|○+(?=[가-힣])|○{2,}|◯{2,}|＿{2,}|_{3,}|\(\s{3,}\)|\[\s*\]|\d{2,4}\.\s{2,}\.\s{2,}\.|20\s+\.\s+\.)/g
const DATE_GLUE_RE = /(\d\.) (?=\d{1,2}\.(?:[\s(~)]|$|\d))/g
const OBJ_TAGS = new Set([
  'tbl',
  'pic',
  'container',
  'rect',
  'ellipse',
  'line',
  'polygon',
  'secPr',
  'ctrl',
])

export interface HwpFormData {
  readonly replace?: Readonly<Record<string, string>>
  readonly cells?: Readonly<Record<string, string>>
  readonly below?: Readonly<Record<string, string>>
  readonly after?: Readonly<Record<string, string>>
  readonly rows?: Readonly<Record<string, readonly (readonly (string | number | null)[])[]>>
  readonly total?: Readonly<Record<string, string | readonly string[]>>
  readonly drop?: readonly string[]
  readonly drop_guides?: boolean
  readonly trim_rows?: boolean
}

export interface HwpFormMapResult {
  readonly notes: readonly string[]
  readonly skeleton: {
    replace?: Record<string, string>
    cells?: Record<string, string>
    below?: Record<string, string>
    rows?: Record<string, string[][]>
    total?: Record<string, string>
    after?: Record<string, string>
    drop_guides?: boolean
  }
}

export interface HwpFormFillResult {
  readonly bytes: Uint8Array
  readonly filled: Readonly<Record<string, number>>
  readonly dropped: readonly string[]
  readonly unmatched: readonly string[]
  readonly problems: readonly string[]
}

function normKey(s: string): string {
  return s.replace(/\s+/g, '')
}

function glueDates(text: string): string {
  return text.replace(DATE_GLUE_RE, '$1\u00a0')
}

function ownTs(p: XmlElement): XmlElement[] {
  const out: XmlElement[] = []
  for (const r of childElements(p, 'run')) {
    for (const t of childElements(r, 't')) out.push(t)
  }
  return out
}

function dropLineSegs(p: XmlElement): void {
  for (const ls of childElements(p, 'linesegarray')) removeNode(ls)
}

function setParagraphText(p: XmlElement, text: string): void {
  let ts = ownTs(p)
  if (ts.length === 0) {
    const runs = childElements(p, 'run')
    const run = runs[0] ?? createXmlElement('hp:run', { charPrIDRef: '0' })
    if (runs.length === 0) appendChild(p, run)
    const t = createXmlElement('hp:t')
    appendChild(run, t)
    ts = [t]
  }
  for (const t of ts) {
    t.children.length = 0
  }
  const parts = text.split('\u00a0')
  if (parts[0]!.length > 0) appendChild(ts[0]!, createXmlText(parts[0]!))
  for (let i = 1; i < parts.length; i += 1) {
    appendChild(ts[0]!, createXmlElement('hp:nbSpace'))
    if (parts[i]!.length > 0) appendChild(ts[0]!, createXmlText(parts[i]!))
  }
  dropLineSegs(p)
}

function replaceInParagraph(p: XmlElement, oldText: string, newText: string): number {
  if (!oldText) return 0
  let count = 0
  let start = 0
  while (true) {
    const ts = ownTs(p)
    const segments: { t: XmlElement; node: XmlNode; text: string }[] = []
    for (const t of ts) {
      if (t.children.length === 0) {
        const tn = createXmlText('')
        appendChild(t, tn)
      }
      for (const child of t.children) {
        if (child.kind === 'text') {
          segments.push({ t, node: child, text: child.text })
        } else {
          segments.push({ t, node: child, text: ' ' })
        }
      }
    }
    const whole = segments.map((s) => s.text).join('')
    const idx = whole.indexOf(oldText, start)
    if (idx < 0) return count
    const end = idx + oldText.length
    let pos = 0
    let placed = false
    const toRemove: XmlNode[] = []
    for (const seg of segments) {
      const a = pos
      const b = pos + seg.text.length
      pos = b
      if (b <= idx || a >= end) continue
      const lo = Math.max(idx, a) - a
      const hi = Math.min(end, b) - a
      if (seg.node.kind === 'element') {
        if (!placed) {
          insertBefore(seg.t, createXmlText(newText), seg.node)
          placed = true
        }
        toRemove.push(seg.node)
      } else {
        const replacement = placed ? '' : newText
        seg.node.text = `${seg.node.text.slice(0, lo)}${replacement}${seg.node.text.slice(hi)}`
        placed = true
      }
    }
    for (const node of toRemove) removeNode(node)
    count += 1
    dropLineSegs(p)
    start = idx + newText.length
  }
}

function cellParas(tc: XmlElement): XmlElement[] {
  const sl = firstChildElement(tc, 'subList')
  return sl ? childElements(sl, 'p') : []
}

function cellRaw(tc: XmlElement): string {
  return cellParas(tc)
    .map((p) => hwpDirectParagraphText(p).trim())
    .filter((s) => s.length > 0)
    .join(' ')
    .trim()
}

function cellNorm(tc: XmlElement): string {
  return normKey(cellRaw(tc))
}

function insertAfterNode(ref: XmlElement, node: XmlElement): void {
  const parent = ref.parent
  if (!parent) return
  const idx = parent.children.indexOf(ref)
  const next = idx >= 0 && idx + 1 < parent.children.length ? parent.children[idx + 1]! : null
  insertBefore(parent, node, next)
}

function putLines(ps: XmlElement[], rawLines: readonly string[]): boolean {
  if (ps.length === 0) return false
  const lines = rawLines.map((l) => glueDates(l))
  let last = ps[ps.length - 1]!
  for (let i = 0; i < lines.length; i += 1) {
    if (i < ps.length) {
      setParagraphText(ps[i]!, lines[i]!)
    } else {
      const cloned = cloneXmlElement(ps[ps.length - 1]!)
      setParagraphText(cloned, lines[i]!)
      insertAfterNode(last, cloned)
      last = cloned
    }
  }
  for (let i = Math.max(lines.length, 1); i < ps.length; i += 1) {
    removeNode(ps[i]!)
  }
  return true
}

function fillCell(tc: XmlElement, value: string): boolean {
  return putLines(cellParas(tc), value.split('\n'))
}

interface GridEntry {
  readonly tc: XmlElement
  readonly rowSpan: number
  readonly colSpan: number
}

function gridOf(tbl: XmlElement): Map<string, GridEntry> {
  const grid = new Map<string, GridEntry>()
  for (const tr of childElements(tbl, 'tr')) {
    for (const tc of childElements(tr, 'tc')) {
      const addr = firstChildElement(tc, 'cellAddr')
      const span = firstChildElement(tc, 'cellSpan')
      if (!addr || !span) continue
      const r = Number(addr.attrs.get('rowAddr') ?? '0')
      const c = Number(addr.attrs.get('colAddr') ?? '0')
      const rs = Number(span.attrs.get('rowSpan') ?? '1')
      const cs = Number(span.attrs.get('colSpan') ?? '1')
      grid.set(`${r},${c}`, { tc, rowSpan: rs, colSpan: cs })
    }
  }
  return grid
}

function rowTexts(tr: XmlElement): string[] {
  return childElements(tr, 'tc').map(cellNorm)
}

function fillRows(
  tbl: XmlElement,
  data: readonly (readonly (string | number | null)[])[],
  trim: boolean,
): string | null {
  const trs = childElements(tbl, 'tr')
  const bodyAll = trs.slice(1)
  const totals = new Set(
    bodyAll.filter((tr) => {
      const rt = rowTexts(tr)
      return rt.length > 0 && TOTAL_LABELS.has(rt[0]!)
    }),
  )
  const body = bodyAll.filter((tr) => !totals.has(tr))
  for (const tr of body) {
    for (const tc of childElements(tr, 'tc')) {
      const rs = Number(firstChildElement(tc, 'cellSpan')?.attrs.get('rowSpan') ?? '1')
      if (rs > 1) return '몸 줄에 세로로 합친 칸이 있어 줄을 늘리지 못함'
    }
  }
  const empty = body.filter((tr) => !rowTexts(tr).some((t) => t.length > 0))
  const tmpl = empty[empty.length - 1] ?? body[body.length - 1]
  if (!tmpl) return '채울 몸 줄이 없음'

  const slots = [...empty]
  let anchor = tmpl
  while (slots.length < data.length) {
    const copy = cloneXmlElement(tmpl)
    for (const tc of childElements(copy, 'tc')) putLines(cellParas(tc), [''])
    insertAfterNode(anchor, copy)
    anchor = copy
    slots.push(copy)
  }

  for (let i = 0; i < data.length; i += 1) {
    const tr = slots[i]!
    const vals = data[i]!
    const tcs = childElements(tr, 'tc')
    for (let j = 0; j < Math.min(tcs.length, vals.length); j += 1) {
      const v = vals[j]
      fillCell(tcs[j]!, v === null || v === undefined ? '' : String(v))
    }
  }

  if (trim) {
    for (let i = data.length; i < slots.length; i += 1) {
      removeNode(slots[i]!)
    }
  }

  const finalTrs = childElements(tbl, 'tr')
  let totalH = 0
  for (let r = 0; r < finalTrs.length; r += 1) {
    let rowH = 0
    for (const tc of childElements(finalTrs[r]!, 'tc')) {
      const addr = firstChildElement(tc, 'cellAddr')
      if (addr) addr.attrs.set('rowAddr', String(r))
      const h = Number(firstChildElement(tc, 'cellSz')?.attrs.get('height') ?? '0')
      if (h > rowH) rowH = h
    }
    totalH += rowH
  }
  tbl.attrs.set('rowCnt', String(finalTrs.length))
  const sz = firstChildElement(tbl, 'sz')
  if (sz && totalH > Number(sz.attrs.get('height') ?? '0')) {
    sz.attrs.set('height', String(totalH))
  }
  return null
}

function hasObject(p: XmlElement): boolean {
  for (const r of childElements(p, 'run')) {
    for (const child of childElements(r)) {
      if (OBJ_TAGS.has(child.localName)) return true
    }
  }
  return false
}

function parseCharColors(headerXml: string): Map<string, string> {
  const colors = new Map<string, string>()
  if (!headerXml) return colors
  const doc = parseXml(headerXml)
  for (const cp of descendants(doc.root, 'charPr')) {
    const id = cp.attrs.get('id')
    if (id) colors.set(id, (cp.attrs.get('textColor') ?? '#000000').toUpperCase())
  }
  return colors
}

function isColoredHex(hex: string): boolean {
  const clean = hex.replace(/^#/, '')
  if (clean.length !== 6) return false
  const r = Number.parseInt(clean.slice(0, 2), 16)
  const g = Number.parseInt(clean.slice(2, 4), 16)
  const b = Number.parseInt(clean.slice(4, 6), 16)
  return Math.max(r, g, b) - Math.min(r, g, b) > 60
}

function isGuideParagraph(p: XmlElement, colors: ReadonlyMap<string, string>): boolean {
  const runs = childElements(p, 'run').filter((r) => {
    const txt = childElements(r, 't').map(hwpTextOfT).join('').trim()
    return txt.length > 0
  })
  if (runs.length === 0) return false
  return runs.every((r) => isColoredHex(colors.get(r.attrs.get('charPrIDRef') ?? '') ?? '#000000'))
}

function bodyTemplateOf(paras: readonly XmlElement[]): [string, string] | null {
  const counts = new Map<string, number>()
  for (const p of paras) {
    if (hwpDirectParagraphText(p).trim().length >= 20 && !hasObject(p)) {
      const r = firstChildElement(p, 'run')
      const key = `${p.attrs.get('paraPrIDRef') ?? '0'}|${r?.attrs.get('charPrIDRef') ?? '0'}`
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
  }
  let bestKey: string | null = null
  let bestCount = 0
  for (const [k, c] of counts) {
    if (c > bestCount) {
      bestCount = c
      bestKey = k
    }
  }
  if (!bestKey) return null
  const [pp, cp] = bestKey.split('|')
  return [pp ?? '0', cp ?? '0']
}

function insertAfterHeading(
  secRoot: XmlElement,
  anchorText: string,
  value: string,
  colors: ReadonlyMap<string, string>,
): boolean {
  const paras = childElements(secRoot, 'p')
  const idx = paras.findIndex(
    (p) => normKey(hwpDirectParagraphText(p)) === normKey(anchorText) && !hasObject(p),
  )
  if (idx < 0) return false
  let slot: XmlElement | null = null
  for (let j = idx + 1; j < paras.length && j <= idx + 3; j += 1) {
    const q = paras[j]!
    if (hasObject(q)) break
    const t = hwpDirectParagraphText(q).trim()
    if (isGuideParagraph(q, colors) || t.startsWith('※')) continue
    if (!t) slot = q
    break
  }
  if (!slot) {
    slot = cloneXmlElement(paras[idx]!)
    const bt = bodyTemplateOf(paras)
    if (bt) {
      slot.attrs.set('paraPrIDRef', bt[0])
      for (const r of childElements(slot, 'run')) r.attrs.set('charPrIDRef', bt[1])
    }
    insertAfterNode(paras[idx]!, slot)
  }
  putLines([slot], value.split('\n'))
  return true
}

function sectionPathsOf(zip: JSZip): string[] {
  return Object.keys(zip.files)
    .filter((name) => /^Contents\/section\d+\.xml$/.test(name))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
}

export async function mapHwpxForm(bytes: Uint8Array): Promise<HwpFormMapResult> {
  const zip = await loadUserZip(bytes)
  const headerXml = (await zip.file('Contents/header.xml')?.async('string')) ?? ''
  const colors = parseCharColors(headerXml)

  const cells: Record<string, string> = {}
  const below: Record<string, string> = {}
  const rows: Record<string, string[][]> = {}
  const total: Record<string, string> = {}
  const after: Record<string, string> = {}
  const replace: Record<string, string> = {}
  let dropGuides = false
  const notes: string[] = []

  for (const path of sectionPathsOf(zip)) {
    const doc = parseXml(await zip.file(path)!.async('string'))
    for (const tbl of descendants(doc.root, 'tbl')) {
      const grid = gridOf(tbl)
      const trs = childElements(tbl, 'tr')
      if (trs.length === 0) continue
      const head = rowTexts(trs[0]!)
      const emptyRows = trs.slice(1).filter((tr) => !rowTexts(tr).some((t) => t.length > 0))
      if (emptyRows.length >= 1 && head.every((h) => h.length > 0) && head.length >= 2) {
        const key = childElements(trs[0]!, 'tc').map(cellRaw).join('|')
        rows[key] = [head.map(() => '')]
        notes.push(`표(빈 줄 ${emptyRows.length}개): ${key} → rows`)
        for (const tr of trs.slice(1)) {
          const rt = rowTexts(tr)
          if (rt.length > 0 && TOTAL_LABELS.has(rt[0]!)) {
            const lab = cellRaw(childElements(tr, 'tc')[0]!)
            total[lab] = ''
            notes.push(`합계 줄: ${lab} → total`)
          }
        }
        continue
      }
      for (const [coord, entry] of grid) {
        const [r, c] = coord.split(',').map(Number) as [number, number]
        const lab = cellRaw(entry.tc)
        const nlab = normKey(lab)
        if (!lab || MARK_RE.test(lab) || nlab.length > 14 || UNITS.has(nlab)) {
          MARK_RE.lastIndex = 0
          continue
        }
        MARK_RE.lastIndex = 0
        const right = grid.get(`${r},${c + entry.colSpan}`)
        const down = grid.get(`${r + entry.rowSpan},${c}`)
        if (right && (!cellNorm(right.tc) || UNITS.has(cellRaw(right.tc)))) {
          cells[lab] = ''
          notes.push(`이름 칸: ${lab} → cells(오른쪽 칸)`)
        } else if (down && !cellNorm(down.tc) && !right) {
          below[lab] = ''
          notes.push(`이름 칸: ${lab} → below(아래 칸)`)
        }
      }
    }

    const paras = childElements(doc.root, 'p')
    for (let i = 0; i < paras.length; i += 1) {
      const p = paras[i]!
      const t = hwpDirectParagraphText(p).trim()
      if (!t) continue
      if (isGuideParagraph(p, colors)) {
        dropGuides = true
        notes.push(`안내문(색 글씨): ${t.slice(0, 40)} → drop_guides`)
        continue
      }
      for (const m of t.matchAll(MARK_RE)) {
        replace[m[0]] = ''
        notes.push(`표시: ${m[0]} (${t.slice(0, 30)}) → replace`)
      }
      if (t.length <= 30 && /^([0-9]+\.|[가-하]\.|[ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩ]+\.|□|■|◆|▶)/.test(t)) {
        for (let j = i + 1; j < paras.length && j <= i + 3; j += 1) {
          const q = paras[j]!
          if (hasObject(q)) break
          const qt = hwpDirectParagraphText(q).trim()
          if (isGuideParagraph(q, colors) || qt.startsWith('※')) continue
          if (!qt) {
            after[t] = ''
            notes.push(`제목 문단: ${t} → after`)
          }
          break
        }
      }
    }
  }

  const skeleton: HwpFormMapResult['skeleton'] = {}
  if (Object.keys(replace).length > 0) skeleton.replace = replace
  if (Object.keys(cells).length > 0) skeleton.cells = cells
  if (Object.keys(below).length > 0) skeleton.below = below
  if (Object.keys(rows).length > 0) skeleton.rows = rows
  if (Object.keys(total).length > 0) skeleton.total = total
  if (Object.keys(after).length > 0) skeleton.after = after
  if (dropGuides) skeleton.drop_guides = true

  return { notes, skeleton }
}

function nonEmptyRecord<T>(rec?: Readonly<Record<string, T>>): Record<string, T> {
  const out: Record<string, T> = {}
  if (!rec) return out
  for (const [k, v] of Object.entries(rec)) {
    if (!k || v === '' || v === null || v === undefined) continue
    if (Array.isArray(v)) {
      if (v.length === 0) continue
      if (
        v.length === 1 &&
        Array.isArray(v[0]) &&
        (v[0] as unknown[]).every((item) => item === '')
      ) {
        continue
      }
    }
    out[k] = v
  }
  return out
}

export async function fillHwpxForm(
  bytes: Uint8Array,
  data: HwpFormData,
): Promise<HwpFormFillResult> {
  const zipIn = await loadUserZip(bytes)
  const headerXml = (await zipIn.file('Contents/header.xml')?.async('string')) ?? ''
  const colors = parseCharColors(headerXml)

  const replace = nonEmptyRecord(data.replace)
  const cells = nonEmptyRecord(data.cells)
  const below = nonEmptyRecord(data.below)
  const after = nonEmptyRecord(data.after)
  const rows = nonEmptyRecord(data.rows)
  const total = nonEmptyRecord(data.total)
  const drop = data.drop ?? []
  const dropGuides = data.drop_guides === true
  const trimRows = data.trim_rows === true

  const filled: Record<string, number> = {}
  const problems: string[] = []
  const dropped: string[] = []

  const zipOut = new JSZip()
  const secSet = new Set(sectionPathsOf(zipIn))

  for (const [name, entry] of Object.entries(zipIn.files)) {
    if (entry.dir) continue
    if (!secSet.has(name)) {
      const buf = await entry.async('uint8array')
      zipOut.file(name, buf, { compression: name === 'mimetype' ? 'STORE' : 'DEFLATE' })
      continue
    }

    const doc = parseXml(await entry.async('string'))
    for (const p of descendants(doc.root, 'p')) {
      if (ownTs(p).length === 0) continue
      for (const [k, v] of Object.entries(replace)) {
        if (hwpDirectParagraphText(p).includes(k)) {
          const n = replaceInParagraph(p, k, v)
          if (n > 0) filled[k] = (filled[k] ?? 0) + n
        }
      }
    }

    for (const tbl of descendants(doc.root, 'tbl')) {
      const trs = childElements(tbl, 'tr')
      if (trs.length === 0) continue
      const head = rowTexts(trs[0]!)
      for (const [k, v] of Object.entries(rows)) {
        const ks = k.split('|').map(normKey)
        const keyTag = `줄:${k}`
        if (
          ks.length <= head.length &&
          ks.every((part, idx) => head[idx] === part) &&
          !(keyTag in filled)
        ) {
          const err = fillRows(tbl, v, trimRows)
          if (err) problems.push(`${k}: ${err}`)
          else filled[keyTag] = v.length
        }
      }
      for (const tr of childElements(tbl, 'tr')) {
        const tcs = childElements(tr, 'tc')
        if (tcs.length <= 1) continue
        const lab = cellNorm(tcs[0]!)
        for (const [k, v] of Object.entries(total)) {
          if (lab === normKey(k)) {
            const vals = Array.isArray(v) ? v : [v]
            const targets = Array.isArray(v) ? tcs.slice(1) : [tcs[tcs.length - 1]!]
            for (let i = 0; i < Math.min(targets.length, vals.length); i += 1) {
              fillCell(targets[i]!, String(vals[i] ?? ''))
            }
            filled[`합계:${k}`] = 1
          }
        }
      }
    }

    for (const tbl of descendants(doc.root, 'tbl')) {
      const grid = gridOf(tbl)
      for (const [coord, entryInfo] of grid) {
        const [r, c] = coord.split(',').map(Number) as [number, number]
        const label = cellNorm(entryInfo.tc)
        for (const [k, rawVal] of Object.entries(cells)) {
          if (label === normKey(k)) {
            const right = grid.get(`${r},${c + entryInfo.colSpan}`)
            if (!right) continue
            const unit = cellRaw(right.tc)
            let value = String(rawVal)
            if (
              UNITS.has(unit) &&
              !value.trimEnd().endsWith(unit) &&
              !value.trimEnd().endsWith(unit.replaceAll(' ', ''))
            ) {
              value = `${value}${unit}`
            }
            if (fillCell(right.tc, value)) {
              filled[`칸:${k}`] = (filled[`칸:${k}`] ?? 0) + 1
            }
          }
        }
        for (const [k, rawVal] of Object.entries(below)) {
          if (label === normKey(k)) {
            const down = grid.get(`${r + entryInfo.rowSpan},${c}`)
            if (down && fillCell(down.tc, String(rawVal))) {
              filled[`아래:${k}`] = (filled[`아래:${k}`] ?? 0) + 1
            }
          }
        }
      }
    }

    for (const [k, v] of Object.entries(after)) {
      const keyTag = `뒤:${k}`
      if (!(keyTag in filled) && insertAfterHeading(doc.root, k, v, colors)) {
        filled[keyTag] = 1
      }
    }

    for (const p of [...descendants(doc.root, 'p')]) {
      const t = hwpDirectParagraphText(p).trim()
      if (!t || hasObject(p)) continue
      if ((dropGuides && isGuideParagraph(p, colors)) || drop.some((d) => t.startsWith(d))) {
        const parent = p.parent
        if (parent && parent.localName === 'subList' && childElements(parent, 'p').length === 1) {
          setParagraphText(p, '')
        } else {
          removeNode(p)
        }
        dropped.push(t.slice(0, 36))
      }
    }

    zipOut.file(name, serializeXml(doc), { compression: 'DEFLATE' })
  }

  const unmatched: string[] = [
    ...Object.keys(replace).filter((k) => !(k in filled)),
    ...Object.keys(cells).filter((k) => !(`칸:${k}` in filled)),
    ...Object.keys(below).filter((k) => !(`아래:${k}` in filled)),
    ...Object.keys(rows).filter((k) => !(`줄:${k}` in filled)),
    ...Object.keys(total).filter((k) => !(`합계:${k}` in filled)),
    ...Object.keys(after).filter((k) => !(`뒤:${k}` in filled)),
  ]

  const outBytes = await zipOut.generateAsync({ type: 'uint8array' })
  return { bytes: outBytes, filled, dropped, unmatched, problems }
}
