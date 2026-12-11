import type JSZip from 'jszip'
import { loadUserZip } from './gated-zip'
import { HWP_STYLE_RULES, type HwpStyleRule } from './hwp-style-rules'
import {
  childElements,
  descendants,
  firstChildElement,
  hasAncestor,
  hwpDirectParagraphText,
  hwpSubtreeText,
  hwpTextOfT,
  parseXml,
  type XmlElement,
} from './hwp-xml'

const HWP_UNIT_PER_MM = 7200 / 25.4

export interface HwpAuditCheckResult {
  readonly id: string
  readonly name: string
  readonly fix: number
  readonly warn: number
  readonly note: string
  readonly findings: readonly string[]
}

export interface HwpAuditOptions {
  readonly kind?: 'plan' | 'letter'
  readonly letter?: boolean
  readonly minPt?: number
  readonly allowedFonts?: readonly string[]
  readonly maxFonts?: number
  readonly maxHues?: number
  readonly maxPages?: number
  readonly lineNearMissMm?: number
  readonly terms?: Readonly<Record<string, readonly string[]>>
  readonly lockedParagraphs?: readonly string[]
  readonly requiredTerms?: readonly string[]
  readonly criteria?: readonly { readonly name: string; readonly find: readonly string[] }[]
}

export interface HwpAuditReport {
  readonly passed: boolean
  readonly fixCount: number
  readonly warnCount: number
  readonly checks: readonly HwpAuditCheckResult[]
  readonly estimatedPages: number
  readonly textLength: number
}

interface CharPropInfo {
  readonly heightPt: number
  readonly textColor: string
  readonly shadeColor: string | null
  readonly fontName: string
  readonly bold: boolean
}

interface ImageDims {
  readonly width: number
  readonly height: number
  readonly hasGps: boolean
  readonly isJpeg: boolean
}

function sectionPathsOf(zip: JSZip): string[] {
  return Object.keys(zip.files)
    .filter((name) => /^Contents\/section\d+\.xml$/.test(name))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
}

function normalizeWs(s: string): string {
  return s.replace(/\s+/g, ' ').trim()
}

function stripAllWs(s: string): string {
  return s.replace(/[\s\u00a0]+/g, '')
}

function extractDumpLinesFromSection(secRoot: XmlElement): string[] {
  const lines: string[] = []

  const dumpSubList = (container: XmlElement, prefix: string): void => {
    for (const p of childElements(container, 'p')) {
      const own = normalizeWs(hwpDirectParagraphText(p))
      if (own.length > 0) lines.push(prefix ? `${prefix}${own}` : own)
      for (const run of childElements(p, 'run')) {
        for (const child of childElements(run)) {
          if (child.localName === 'tbl') {
            for (const tr of childElements(child, 'tr')) {
              const cells: string[] = []
              for (const tc of childElements(tr, 'tc')) {
                const sub = firstChildElement(tc, 'subList')
                const cellText = sub ? normalizeWs(hwpSubtreeText(sub)) : ''
                cells.push(cellText)
              }
              if (cells.some((c) => c.length > 0)) {
                lines.push(`▦ ${cells.join(' | ')}`)
              }
            }
          } else if (
            child.localName === 'rect' ||
            child.localName === 'ellipse' ||
            child.localName === 'polygon' ||
            child.localName === 'container'
          ) {
            for (const dt of descendants(child, 'drawText')) {
              const sub = firstChildElement(dt, 'subList')
              if (sub) dumpSubList(sub, '◇ ')
            }
          }
        }
      }
    }
  }

  dumpSubList(secRoot, '')
  return lines
}

export async function dumpHwpxText(bytes: Uint8Array): Promise<string> {
  const zip = await loadUserZip(bytes)
  const paths = sectionPathsOf(zip)
  const lines: string[] = []
  for (const path of paths) {
    const xml = await zip.file(path)!.async('string')
    const doc = parseXml(xml)
    lines.push(...extractDumpLinesFromSection(doc.root))
  }
  return lines.join('\n')
}

function parseHeaderInfo(headerXml: string): {
  fonts: Map<string, string>
  charProps: Map<string, CharPropInfo>
  borderFills: Map<string, string[]>
  shadedCharIds: Set<string>
} {
  const fonts = new Map<string, string>()
  const charProps = new Map<string, CharPropInfo>()
  const borderFills = new Map<string, string[]>()
  const shadedCharIds = new Set<string>()
  if (!headerXml) return { fonts, charProps, borderFills, shadedCharIds }

  const doc = parseXml(headerXml)
  for (const ff of descendants(doc.root, 'fontface')) {
    if (ff.attrs.get('lang') === 'HANGUL') {
      for (const f of childElements(ff, 'font')) {
        const id = f.attrs.get('id')
        const face = f.attrs.get('face')
        if (id && face) fonts.set(id, face)
      }
    }
  }

  for (const cp of descendants(doc.root, 'charPr')) {
    const id = cp.attrs.get('id')
    if (!id) continue
    const height = Number(cp.attrs.get('height') ?? '1000') / 100
    const textColor = (cp.attrs.get('textColor') ?? '#000000').toUpperCase()
    const rawShade = cp.attrs.get('shadeColor') ?? 'none'
    const shadeColor =
      rawShade && rawShade.toLowerCase() !== 'none' && /^#[0-9A-Fa-f]{6}$/.test(rawShade)
        ? rawShade.toUpperCase()
        : null
    if (shadeColor) shadedCharIds.add(id)
    const fontRef = firstChildElement(cp, 'fontRef')
    const hangulId = fontRef?.attrs.get('hangul') ?? '0'
    const fontName = fonts.get(hangulId) ?? '?'
    const bold = firstChildElement(cp, 'bold') !== undefined
    charProps.set(id, { heightPt: height, textColor, shadeColor, fontName, bold })
  }

  for (const bf of descendants(doc.root, 'borderFill')) {
    const id = bf.attrs.get('id')
    if (!id) continue
    const colors: string[] = []
    for (const wb of descendants(bf, 'winBrush')) {
      const fc = wb.attrs.get('faceColor')
      if (fc && /^#[0-9A-Fa-f]{6}$/.test(fc)) colors.push(fc.toUpperCase())
    }
    if (colors.length === 0) {
      for (const gc of descendants(bf, 'color')) {
        const val = gc.attrs.get('value')
        if (val && /^#[0-9A-Fa-f]{6}$/.test(val)) colors.push(val.toUpperCase())
      }
    }
    borderFills.set(id, colors)
  }

  return { fonts, charProps, borderFills, shadedCharIds }
}

function parseManifestItems(hpfXml: string): Map<string, string> {
  const items = new Map<string, string>()
  if (!hpfXml) return items
  const doc = parseXml(hpfXml)
  for (const item of descendants(doc.root, 'item')) {
    const id = item.attrs.get('id')
    const href = item.attrs.get('href')
    if (id && href) items.set(id, href)
  }
  return items
}

function inspectImageBytes(bytes: Uint8Array): ImageDims | null {
  if (bytes.length < 24) return null
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    return {
      width: view.getUint32(16, false),
      height: view.getUint32(20, false),
      hasGps: false,
      isJpeg: false,
    }
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let width = 0
    let height = 0
    let hasGps = false
    let offset = 2
    while (offset + 4 < bytes.length) {
      if (bytes[offset] !== 0xff) {
        offset += 1
        continue
      }
      const marker = bytes[offset + 1]!
      if (marker === 0xd9 || marker === 0xda) break
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        offset += 2
        continue
      }
      const segLen = (bytes[offset + 2]! << 8) | bytes[offset + 3]!
      if (segLen < 2 || offset + 2 + segLen > bytes.length) break
      if (
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf)
      ) {
        if (offset + 9 < bytes.length) {
          height = (bytes[offset + 5]! << 8) | bytes[offset + 6]!
          width = (bytes[offset + 7]! << 8) | bytes[offset + 8]!
        }
      } else if (marker === 0xe1 && segLen > 12) {
        const seg = bytes.subarray(offset + 4, offset + 2 + segLen)
        if (
          seg[0] === 0x45 &&
          seg[1] === 0x78 &&
          seg[2] === 0x69 &&
          seg[3] === 0x66
        ) {
          hasGps = jpegExifHasGps(seg.subarray(6))
        }
      }
      offset += 2 + segLen
    }
    if (width > 0 && height > 0) {
      return { width, height, hasGps, isJpeg: true }
    }
  }
  return null
}

function jpegExifHasGps(tiff: Uint8Array): boolean {
  if (tiff.length < 10) return false
  const little = tiff[0] === 0x49 && tiff[1] === 0x49
  const big = tiff[0] === 0x4d && tiff[1] === 0x4d
  if (!little && !big) return false
  const view = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength)
  const ifd0Offset = view.getUint32(4, little)
  if (ifd0Offset + 2 > tiff.length) return false
  const count = view.getUint16(ifd0Offset, little)
  for (let i = 0; i < count; i += 1) {
    const entryPos = ifd0Offset + 2 + i * 12
    if (entryPos + 12 > tiff.length) break
    const tag = view.getUint16(entryPos, little)
    if (tag === 0x8825) return true
  }
  return false
}

function srgbChannel(hexByte: number): number {
  const v = hexByte / 255
  return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
}

function hexRgb(hex: string): [number, number, number] {
  return [
    Number.parseInt(hex.slice(1, 3), 16),
    Number.parseInt(hex.slice(3, 5), 16),
    Number.parseInt(hex.slice(5, 7), 16),
  ]
}

function relativeLuminance(hex: string): number {
  const [r, g, b] = hexRgb(hex)
  return 0.2126 * srgbChannel(r) + 0.7152 * srgbChannel(g) + 0.0722 * srgbChannel(b)
}

function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a)
  const lb = relativeLuminance(b)
  const hi = Math.max(la, lb)
  const lo = Math.min(la, lb)
  return (hi + 0.05) / (lo + 0.05)
}

function grayLuma(hex: string): number {
  const [r, g, b] = hexRgb(hex)
  return 0.299 * r + 0.587 * g + 0.114 * b
}

function rgbDistance(a: string, b: string): number {
  const [r1, g1, b1] = hexRgb(a)
  const [r2, g2, b2] = hexRgb(b)
  return Math.hypot(r1 - r2, g1 - g2, b1 - b2)
}

function hueBucket(hex: string): number | null {
  const [r0, g0, b0] = hexRgb(hex)
  const r = r0 / 255
  const g = g0 / 255
  const b = b0 / 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const d = max - min
  if (max === 0 || d / max < 0.18 || max < 0.15) return null
  let h = 0
  if (max === r) h = ((g - b) / d) % 6
  else if (max === g) h = (b - r) / d + 2
  else h = (r - g) / d + 4
  const deg = (h * 60 + 360) % 360
  return Math.round(deg / 24) % 15
}

function checkStructure(
  sections: readonly XmlElement[],
  shadedCharIds: ReadonlySet<string>,
): HwpAuditCheckResult {
  const findings: string[] = []
  let nested = 0
  let narrow = 0
  let widePic = 0
  let shadedTab = 0
  let emptyRows = 0
  let tightMargins = 0
  let shapeClash = 0
  let topAlignedShape = 0

  for (const sec of sections) {
    const tables = descendants(sec, 'tbl')
    for (const tbl of tables) {
      if (hasAncestor(tbl, 'tc', sec)) {
        nested += 1
        findings.push('표 안의 표 발견')
      }
      const trs = childElements(tbl, 'tr')
      for (const tr of trs) {
        if (childElements(tr, 'tc').length === 0) {
          emptyRows += 1
          findings.push('칸 없는 표 줄 발견(한글에서 파일 열기 오류 유발)')
        }
      }
      const declaredRows = Number(tbl.attrs.get('rowCnt') ?? '0')
      if (declaredRows > 0 && declaredRows !== trs.length) {
        emptyRows += 1
        findings.push(`표 줄 수(${trs.length})가 rowCnt(${declaredRows})와 다름`)
      }
    }

    for (const tc of descendants(sec, 'tc')) {
      const sz = firstChildElement(tc, 'cellSz')
      const margin = firstChildElement(tc, 'cellMargin')
      if (!sz) continue
      const wMm = Number(sz.attrs.get('width') ?? '0') / HWP_UNIT_PER_MM
      const mlMm = Number(margin?.attrs.get('left') ?? '0') / HWP_UNIT_PER_MM
      const mrMm = Number(margin?.attrs.get('right') ?? '0') / HWP_UNIT_PER_MM
      const innerMm = wMm - mlMm - mrMm
      const txt = normalizeWs(hwpSubtreeText(tc))
      if (wMm > 0 && wMm < 6.0 && txt.length > 0) {
        narrow += 1
        findings.push(`좁은 칸(${wMm.toFixed(1)}mm) 글자: ${txt.slice(0, 14)}`)
      }
      if (wMm > 0 && mlMm + mrMm > wMm - 0.5) {
        tightMargins += 1
        findings.push(`여백보다 좁은 칸(${wMm.toFixed(1)}mm, 좌우 여백 ${(mlMm + mrMm).toFixed(1)}mm)`)
      }
      for (const pic of descendants(tc, 'pic')) {
        const psz = firstChildElement(pic, 'sz')
        if (!psz) continue
        const pwMm = Number(psz.attrs.get('width') ?? '0') / HWP_UNIT_PER_MM
        if (pwMm > innerMm + 0.05) {
          widePic += 1
          findings.push(`칸보다 넓은 그림(${pwMm.toFixed(1)}mm > ${innerMm.toFixed(1)}mm)`)
        }
      }
    }

    for (const p of descendants(sec, 'p')) {
      const runs = childElements(p, 'run')
      for (let i = 0; i < runs.length - 1; i += 1) {
        const a = runs[i]!
        const b = runs[i + 1]!
        const ref = a.attrs.get('charPrIDRef') ?? ''
        if (shadedCharIds.has(ref) && descendants(b, 'tab').length > 0) {
          shadedTab += 1
          findings.push(`색 꼬리표 뒤 탭: ${normalizeWs(hwpSubtreeText(a)).slice(0, 14)}`)
        }
      }
    }

    for (const g of descendants(sec, 'container')) {
      if ((g.attrs.get('groupLevel') ?? '0') !== '0') continue
      const gsz = firstChildElement(g, 'curSz')
      if (!gsz) continue
      const gw = Number(gsz.attrs.get('width') ?? '0') / HWP_UNIT_PER_MM
      const gh = Number(gsz.attrs.get('height') ?? '0') / HWP_UNIT_PER_MM
      const boxes: { x: number; y: number; w: number; h: number; text: string }[] = []
      for (const ch of childElements(g)) {
        if (ch.localName !== 'rect' && ch.localName !== 'ellipse' && ch.localName !== 'polygon') {
          continue
        }
        const txt = normalizeWs(hwpSubtreeText(ch))
        if (!txt) continue
        const off = firstChildElement(ch, 'offset')
        const sz = firstChildElement(ch, 'curSz')
        if (!off || !sz) continue
        let bx = Number(off.attrs.get('x') ?? '0') / HWP_UNIT_PER_MM
        let by = Number(off.attrs.get('y') ?? '0') / HWP_UNIT_PER_MM
        let bw = Number(sz.attrs.get('width') ?? '0') / HWP_UNIT_PER_MM
        let bh = Number(sz.attrs.get('height') ?? '0') / HWP_UNIT_PER_MM
        const tm = descendants(ch, 'textMargin')[0]
        if (tm) {
          const ml = Number(tm.attrs.get('left') ?? '0') / HWP_UNIT_PER_MM
          const mr = Number(tm.attrs.get('right') ?? '0') / HWP_UNIT_PER_MM
          const mt = Number(tm.attrs.get('top') ?? '0') / HWP_UNIT_PER_MM
          const mb = Number(tm.attrs.get('bottom') ?? '0') / HWP_UNIT_PER_MM
          bx += ml
          by += mt
          bw = Math.max(bw - ml - mr, 0.1)
          bh = Math.max(bh - mt - mb, 0.1)
        }
        boxes.push({ x: bx, y: by, w: bw, h: bh, text: txt.slice(0, 12) })
        if (bx < -0.6 || by < -0.6 || bx + bw > gw + 0.6 || by + bh > gh + 0.6) {
          shapeClash += 1
          findings.push(`묶음 밖으로 나간 도형 글: ${txt.slice(0, 12)}`)
        }
      }
      for (let i = 0; i < boxes.length; i += 1) {
        for (let j = i + 1; j < boxes.length; j += 1) {
          const a = boxes[i]!
          const b = boxes[j]!
          const ix = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
          const iy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
          if (ix > 0.8 && iy > 0.8) {
            const small = Math.min(a.w * a.h, b.w * b.h)
            const inner =
              (a.x <= b.x && a.y <= b.y && a.x + a.w >= b.x + b.w && a.y + a.h >= b.y + b.h) ||
              (b.x <= a.x && b.y <= a.y && b.x + b.w >= a.x + a.w && b.y + b.h >= a.y + a.h)
            if (ix * iy > 0.08 * small && !inner) {
              shapeClash += 1
              findings.push(`서로 겹친 글 도형: ${a.text} / ${b.text}`)
            }
          }
        }
      }
    }

    for (const shp of descendants(sec)) {
      if (shp.localName !== 'rect' && shp.localName !== 'ellipse' && shp.localName !== 'polygon') {
        continue
      }
      const dt = firstChildElement(shp, 'drawText')
      if (!dt) continue
      const sl = firstChildElement(dt, 'subList')
      const txt = normalizeWs(hwpSubtreeText(dt))
      const nps = descendants(dt, 'p').length
      if (txt && sl && (sl.attrs.get('vertAlign') ?? 'TOP') === 'TOP' && (shp.localName !== 'rect' || nps <= 1)) {
        topAlignedShape += 1
        findings.push(`위쪽에 붙은 도형 글: ${txt.slice(0, 14)}`)
      }
    }
  }

  const fix = nested + narrow + widePic + shadedTab + emptyRows + tightMargins + shapeClash + topAlignedShape
  return {
    id: 'structure',
    name: '구조(표 안의 표, 좁은 칸, 넓은 그림, 빈 표 줄, 도형 겹침)',
    fix,
    warn: 0,
    note: fix > 0 ? `${fix}건 발견` : '',
    findings,
  }
}

function checkTableLines(sections: readonly XmlElement[], maxNearMissMm: number): HwpAuditCheckResult {
  const findings: string[] = []
  let nearMiss = 0

  for (const sec of sections) {
    const tables = descendants(sec, 'tbl')
    for (let ti = 0; ti < tables.length; ti += 1) {
      const tbl = tables[ti]!
      const trs = childElements(tbl, 'tr')
      const rowEdges = new Map<number, Set<number>>()
      for (let ri = 0; ri < trs.length; ri += 1) {
        const tr = trs[ri]!
        let cursor = 0
        const tcs = childElements(tr, 'tc')
        for (const tc of tcs) {
          const span = firstChildElement(tc, 'cellSpan')
          const sz = firstChildElement(tc, 'cellSz')
          const addr = firstChildElement(tc, 'cellAddr')
          const row = Number(addr?.attrs.get('rowAddr') ?? String(ri))
          const rowSpan = Number(span?.attrs.get('rowSpan') ?? '1')
          const w = Number(sz?.attrs.get('width') ?? '0')
          if (w <= 0) continue
          const left = cursor
          const right = cursor + w
          cursor = right
          for (let rr = row; rr < row + rowSpan; rr += 1) {
            let set = rowEdges.get(rr)
            if (!set) {
              set = new Set<number>()
              rowEdges.set(rr, set)
            }
            set.add(left)
            set.add(right)
          }
        }
      }
      const rowKeys = [...rowEdges.keys()].sort((a, b) => a - b)
      const seen = new Set<string>()
      for (let i = 0; i < rowKeys.length; i += 1) {
        for (let j = i + 1; j < rowKeys.length; j += 1) {
          const e1 = rowEdges.get(rowKeys[i]!)!
          const e2 = rowEdges.get(rowKeys[j]!)!
          for (const a of e1) {
            for (const b of e2) {
              const diffMm = Math.abs(a - b) / HWP_UNIT_PER_MM
              if (diffMm >= 0.3 && diffMm <= maxNearMissMm) {
                const key = `${Math.round(Math.min(a, b) / 20)}:${Math.round(Math.max(a, b) / 20)}`
                if (seen.has(key)) continue
                seen.add(key)
                nearMiss += 1
                findings.push(
                  `표 ${ti + 1} 행 ${rowKeys[i]! + 1}·${rowKeys[j]! + 1} 세로선 어긋남 ${diffMm.toFixed(1)}mm`,
                )
              }
            }
          }
        }
      }
    }
  }

  return {
    id: 'table-lines',
    name: `표 세로선 어긋남(0.3~${maxNearMissMm.toFixed(1)}mm)`,
    fix: nearMiss,
    warn: 0,
    note: nearMiss > 0 ? `${nearMiss}곳 어긋남` : '',
    findings,
  }
}

function ruleApplies(rule: HwpStyleRule, kind: 'plan' | 'letter'): boolean {
  return !rule.only || rule.only.includes(kind)
}

function checkStyle(
  text: string,
  kind: 'plan' | 'letter',
  terms?: Readonly<Record<string, readonly string[]>>,
): HwpAuditCheckResult {
  const findings: string[] = []
  const lines = text.split('\n').filter((l) => l.trim().length > 0)
  let fix = 0
  let warn = 0

  for (const rule of HWP_STYLE_RULES.block) {
    if (!ruleApplies(rule, kind)) continue
    const re = new RegExp(rule.pattern, 'gu')
    for (const line of lines) {
      const hits = [...line.matchAll(re)]
      if (hits.length === 0) continue
      fix += hits.length
      findings.push(`[고칠 것] ${hits[0]![0]} — ${rule.why} (대안: ${rule.fix})`)
    }
  }

  for (const rule of HWP_STYLE_RULES.warn) {
    if (!ruleApplies(rule, kind)) continue
    const re = new RegExp(rule.pattern, 'gu')
    if (rule.perDoc !== undefined) {
      const hits = [...text.matchAll(re)]
      if (hits.length >= rule.perDoc) {
        warn += 1
        findings.push(`[살펴봄] '${hits[0]![0]}' 계열 문서 내 ${hits.length}회 — ${rule.why}`)
      }
    } else if (rule.perPara !== undefined) {
      for (const line of lines) {
        const hits = [...line.matchAll(re)]
        if (hits.length >= rule.perPara) {
          warn += 1
          findings.push(`[살펴봄] 문단 내 '${hits[0]![0]}' ${hits.length}회 — ${rule.why}`)
        }
      }
    } else if (rule.perSent !== undefined) {
      for (const line of lines) {
        for (const sent of line.split(/[.!?]\s+/)) {
          const hits = [...sent.matchAll(re)]
          if (hits.length >= rule.perSent) {
            warn += 1
            findings.push(`[살펴봄] 한 문장 내 '${hits[0]![0]}' ${hits.length}회 — ${rule.why}`)
          }
        }
      }
    } else {
      for (const line of lines) {
        const hits = [...line.matchAll(re)]
        if (hits.length === 0) continue
        warn += hits.length
        findings.push(`[살펴봄] ${hits[0]![0]} — ${rule.why} (대안: ${rule.fix})`)
      }
    }
  }

  for (const line of lines) {
    if (line.startsWith('▦')) continue
    for (const sent of line.split(/(?<=\.)\s+/)) {
      if (sent.trim().length > HWP_STYLE_RULES.sentenceMax) {
        warn += 1
        findings.push(`[긴 문장] ${sent.trim().length}자: ${sent.trim().slice(0, 36)}…`)
      }
    }
  }

  const bulletLines = lines.filter((l) => /^\s*[□■○ㅇ\-·•▸]/.test(l))
  const nounEndings = bulletLines.filter((l) => HWP_STYLE_RULES.endingNoun.test(l.trim())).length
  const verbEndings = bulletLines.filter((l) => HWP_STYLE_RULES.endingVerb.test(l.trim())).length
  if (nounEndings >= 2 && verbEndings >= 2) {
    warn += 1
    findings.push(`[끝맺음 섞임] 개조식 명사형 ${nounEndings}건과 서술형(~다.) ${verbEndings}건 혼용`)
  }

  if (terms) {
    for (const [group, variants] of Object.entries(terms)) {
      const present = variants.filter((v) => v.length > 0 && text.includes(v))
      if (present.length >= 2) {
        warn += 1
        findings.push(`[용어 흔들림] ${group}: ${present.join(', ')}`)
      }
    }
  }

  return {
    id: 'style',
    name: '문장·용어(AI 말투, 번역투, 문장부호, 끝맺음)',
    fix,
    warn,
    note: fix > 0 || warn > 0 ? `고침 ${fix} · 살펴봄 ${warn}` : '',
    findings,
  }
}

function checkNumbers(text: string): HwpAuditCheckResult {
  const findings: string[] = []
  const lines = text.split('\n').filter((l) => l.trim().length > 0)
  let warn = 0

  const numOf = (s: string): number => Number.parseFloat(s.replaceAll(',', ''))
  const totalCandidates = (n: number, pctStr: string): Set<number> => {
    const dec = pctStr.includes('.') ? pctStr.split('.')[1]!.length : 0
    const target = Number(Number.parseFloat(pctStr).toFixed(dec))
    const set = new Set<number>()
    for (let t = Math.max(n, 1); t <= 5000; t += 1) {
      if (Number(((n / t) * 100).toFixed(dec)) === target) set.add(t)
    }
    return set
  }

  for (const line of lines) {
    const pairs: [number, string][] = []
    for (const m of line.matchAll(/(\d+)\s*명[,·\s]*\(?\s*(\d+(?:\.\d+)?)\s*%/g)) {
      pairs.push([Number(m[1]), m[2]!])
    }
    if (pairs.length === 0) continue
    const totals: number[] = []
    for (const m of line.matchAll(/(\d+)\s*명\s*(?:전원|중|가운데)/g)) totals.push(Number(m[1]))
    for (const m of line.matchAll(/(?:응답자|대상|총)\s*(\d+)\s*명/g)) totals.push(Number(m[1]))
    if (totals.length > 0) {
      const total = totals[0]!
      const bad = pairs.filter(([n, p]) => !totalCandidates(n, p).has(total))
      if (bad.length > 0) {
        warn += 1
        findings.push(
          `전체 ${total}명 기준 불일치: ${bad.map(([n, p]) => `${n}명 ${p}% (계산 ${((n / total) * 100).toFixed(1)}%)`).join(', ')}`,
        )
      }
    } else if (pairs.length > 1) {
      let common: Set<number> | null = null
      for (const [n, p] of pairs) {
        const c = totalCandidates(n, p)
        if (common === null) {
          common = c
        } else {
          const next = new Set<number>()
          for (const v of common) {
            if (c.has(v)) next.add(v)
          }
          common = next
        }
      }
      if (!common || common.size === 0) {
        warn += 1
        findings.push(
          `한 문단 인원·비율 불일치: ${pairs.map(([n, p]) => `${n}명 ${p}%`).join(', ')}`,
        )
      }
    }
  }

  const checkTableBlock = (block: string[]): void => {
    const rows = block.map((r) => r.split(' | ').map((c) => c.trim()))
    const head = rows[0] ?? []
    for (let i = 0; i < rows.length; i += 1) {
      const row = rows[i]!
      const firstCell = (row[0] ?? '').replaceAll(' ', '').slice(0, 4)
      if (!/^(합계|총계|소계|계)$/.test(firstCell)) continue
      let prev = rows.slice(0, i).filter((r) => r.length === row.length)
      if (prev.length === 0) prev = rows.slice(0, i).filter((r) => r.length >= 2)
      for (let k = 1; k <= row.length; k += 1) {
        const cell = row[row.length - k]!
        const mt = /^([\d,]+(?:\.\d+)?)\s*%?$/.exec(cell)
        if (
          head.length >= k &&
          /%|률|율|비율|평균|점수|지수|\bM\b|SD/.test(head[head.length - k]!) &&
          !(mt && Math.abs(numOf(mt[1]!) - 100) <= 0.6)
        ) {
          continue
        }
        const m = /^([\d,]+(?:\.\d+)?)\s*(%|천원|원|명|건|시간|차시)?$/.exec(cell)
        if (!m) continue
        const vals: number[] = []
        for (const pr of prev) {
          if (pr.length < k) continue
          const pm = /^([\d,]+(?:\.\d+)?)\s*(%|천원|원|명|건|시간|차시)?$/.exec(pr[pr.length - k]!)
          if (pm) vals.push(numOf(pm[1]!))
        }
        if (m[2] === '%' && Math.abs(numOf(m[1]!) - 100) > 0.6) continue
        const summed = vals.reduce((acc, v) => acc + v, 0)
        if (vals.length >= 2 && Math.abs(summed - numOf(m[1]!)) > 0.051) {
          warn += 1
          findings.push(`표 합계 불일치: 적힌 값 ${cell}, 더한 값 ${summed}`)
        }
      }
    }
  }

  let tableBlock: string[] = []
  for (const line of [...lines, '']) {
    if (line.trimStart().startsWith('▦')) {
      tableBlock.push(line.trimStart().slice(1).trim())
    } else {
      if (tableBlock.length > 0) checkTableBlock(tableBlock)
      tableBlock = []
    }
  }

  let placeholders = 0
  for (const line of lines) {
    for (const m of line.matchAll(/○{1,}[.\d○]*|\[[^\]\n]{0,14}확인\]|\[\[\s*[^\]]+\s*\]\]|\(\s*\)|_{3,}/g)) {
      const idx = m.index ?? 0
      if (
        m[0] === '○' &&
        /^\s*$/.test(line.slice(0, idx)) &&
        /^[\s\t]$/.test(line[idx + 1] ?? ' ')
      ) {
        continue
      }
      placeholders += 1
      findings.push(`채우지 않은 자리: ${m[0]}`)
    }
  }

  return {
    id: 'numbers',
    name: '수치·표 합계·채우지 않은 자리',
    fix: 0,
    warn,
    note: placeholders > 0 ? `채우지 않은 자리 ${placeholders}곳` : '',
    findings,
  }
}

function checkRefs(text: string): HwpAuditCheckResult {
  const lines = text.split('\n')
  let at: { row: number; end: number } | null = null
  for (let i = 0; i < lines.length; i += 1) {
    const l = lines[i]!
    const m = /참고\s?문헌|참고\s?자료/.exec(l)
    if (m && l.slice(0, m.index).replace(/[\s▦◇|./0-9ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩ]/g, '').length <= 2) {
      at = { row: i, end: m.index + m[0].length }
    }
  }
  if (!at) {
    return {
      id: 'refs',
      name: '인용과 참고문헌',
      fix: 0,
      warn: 0,
      note: '참고문헌 절 없음',
      findings: [],
    }
  }

  const body = lines.slice(0, at.row).join('\n')
  const tail = `${lines[at.row]!.slice(at.end)}\n${lines.slice(at.row + 1).join('\n')}`
  const firstAuthor = (raw: string): string =>
    (raw.trim().split(/[·,&;]|\s외|\set al|\sand\s/)[0] ?? '').replace(/^[ ▦◇|/]+|[ ▦◇|/]+$/g, '')

  const refs: { author: string; year: string; item: string }[] = []
  for (const part of tail.split(/\n| \/ | \| /)) {
    const item = part.replace(/^[ ▦◇]+|[ ▦◇]+$/g, '')
    const m = /^([^()]{1,70}?)\s?\((\d{4}[a-z]?)\)/.exec(item)
    if (m) refs.push({ author: firstAuthor(m[1]!), year: m[2]!, item })
  }

  const refKeys = new Set(refs.map((r) => `${r.author}@@${r.year}`))
  const refByAuthor = new Map<string, Set<string>>()
  for (const r of refs) {
    let ys = refByAuthor.get(r.author)
    if (!ys) {
      ys = new Set<string>()
      refByAuthor.set(r.author, ys)
    }
    ys.add(r.year)
  }

  const cited = new Set<string>()
  const findings: string[] = []
  let missingInRefs = 0
  let yearMismatch = 0

  for (const m of body.matchAll(
    /\(([^()\n]{1,60}?,\s?\d{4}[a-z]?(?:\s?[;,]\s?[^()\n]{1,60}?,\s?\d{4}[a-z]?)*)\)/g,
  )) {
    for (const part of m[1]!.split(';')) {
      const mm = /^\s*(.+),\s?(\d{4}[a-z]?)\s*$/.exec(part)
      if (!mm) continue
      const year = mm[2]!
      const segs = mm[1]!.split(',').map(firstAuthor)
      const hit = segs.find((s) => refKeys.has(`${s}@@${year}`))
      if (hit) {
        cited.add(`${hit}@@${year}`)
      } else {
        const last = segs[segs.length - 1] ?? ''
        const knownYears = refByAuthor.get(last)
        missingInRefs += 1
        findings.push(
          `참고문헌에 없는 인용: (${part.trim()})${knownYears ? ` (참고문헌: ${[...knownYears].sort().join(', ')}년)` : ''}`,
        )
      }
    }
  }

  for (const [author, years] of refByAuthor) {
    const escaped = author.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const re = new RegExp(
      `${escaped}(?:[·,]\\s?[가-힣A-Za-z. ]{1,30}){0,4}(?:\\s외|\\set al\\.?)?\\s?\\((\\d{4}[a-z]?)\\)`,
      'g',
    )
    for (const m of body.matchAll(re)) {
      const year = m[1]!
      if (years.has(year)) {
        cited.add(`${author}@@${year}`)
      } else {
        yearMismatch += 1
        findings.push(`연도 불일치: ${m[0]} (참고문헌: ${[...years].sort().join(', ')}년)`)
      }
    }
  }

  let uncited = 0
  let unsureRefs = 0
  for (const r of refs) {
    if (!cited.has(`${r.author}@@${r.year}`)) {
      uncited += 1
      findings.push(`본문 미인용 참고문헌: ${r.item.slice(0, 60)}`)
    }
    if (/\[[^\]]{0,14}확인\]|○○/.test(r.item)) {
      unsureRefs += 1
      findings.push(`확인 표시 남은 참고문헌: ${r.item.slice(0, 60)}`)
    }
  }

  return {
    id: 'refs',
    name: '인용과 참고문헌',
    fix: 0,
    warn: missingInRefs + yearMismatch,
    note: `참고문헌 ${refs.length}건 · 미인용 ${uncited} · 확인표시 ${unsureRefs}`,
    findings,
  }
}

function checkLocked(text: string, lockedParagraphs: readonly string[]): HwpAuditCheckResult {
  const flat = stripAllWs(text)
  const findings: string[] = []
  let changed = 0
  for (const p of lockedParagraphs) {
    const norm = stripAllWs(p)
    if (norm.length < 4) continue
    if (!flat.includes(norm)) {
      changed += 1
      findings.push(`확정 문구 변경됨: ${p.slice(0, 44)}`)
    }
  }
  return {
    id: 'locked',
    name: '확정 문구 보존',
    fix: changed,
    warn: 0,
    note: changed > 0 ? `${changed}건 변경` : `${lockedParagraphs.length}건 일치`,
    findings,
  }
}

function checkOfficial(text: string, isLetter: boolean): HwpAuditCheckResult {
  const lines = text.split('\n').filter((l) => l.trim().length > 0)
  const levels: [number, RegExp, string][] = [
    [1, /^\d{1,2}\.(?=\s)/, '1.'],
    [2, /^[가나다라마바사아자차카타파하]\.(?=\s)/, '가.'],
    [3, /^\d{1,2}\)(?=\s)/, '1)'],
    [4, /^[가나다라마바사아자차카타파하]\)(?=\s)/, '가)'],
    [5, /^\(\d{1,2}\)/, '(1)'],
    [6, /^\([가나다라마바사아자차카타파하]\)/, '(가)'],
    [7, /^[①-⑳]/, '①'],
    [8, /^[㉮-㉻]/, '㉮'],
  ]
  const levelName = new Map(levels.map(([lv, , name]) => [lv, name]))
  const findings: string[] = []
  let warn = 0

  let prev: number | null = null
  for (const l of lines) {
    const s = l.trim()
    if (/^[▦◇◈†]/.test(s)) {
      prev = null
      continue
    }
    const found = levels.find(([, re]) => re.test(s))
    if (!found) continue
    const lv = found[0]
    if (prev !== null && lv > prev + 1) {
      warn += 1
      findings.push(
        `항목 기호 단계 건너뜀: ${levelName.get(prev)} 아래 ${levelName.get(lv)} (${s.slice(0, 32)})`,
      )
    }
    prev = lv
  }

  const datePatterns: [RegExp, string][] = [
    [/(?<!\d)(?:19|20)\d{2}\.\d{1,2}\.\d{1,2}\.?/g, '연·월·일 사이 한 칸 띄움(2026. 12. 6.)'],
    [/(?<!\d)(?:19|20)\d{2}\.\d{1,2}\.(?!\s?\d)/g, '연·월 사이 한 칸 띄움(2026. 12.)'],
    [
      /(?<!\d)(?:19|20)\d{2}\. 0\d\.|(?<!\d)(?:19|20)\d{2}\. \d{1,2}\. 0\d(?!\d)/g,
      '월·일 앞에 0을 쓰지 않음',
    ],
    [/(?<!\d)(?:19|20)\d{2}\. \d{1,2}\. \d{1,2}(?![\d.])/g, '일 뒤 온점 표기(2026. 12. 6.)'],
    [/\d\.\s+[~∼]\s*\d|\d\.\s*[~∼]\s+\d/g, '기간 물결표 앞뒤 붙여 씀'],
    [/(?<![가-힣])[천만백]원(?![가-힣])/g, '금액 단위 띄어 씀(천 원, 만 원)'],
  ]
  if (isLetter) {
    datePatterns.push([/(?:19|20)\d{2}년\s?\d{1,2}월\s?\d{1,2}일/g, '공문 날짜는 숫자와 온점 표기'])
  }
  for (const [re, why] of datePatterns) {
    for (const l of lines) {
      for (const m of l.matchAll(re)) {
        warn += 1
        findings.push(`날짜·단위 표기: ${m[0]} → ${why}`)
      }
    }
  }

  for (const l of lines) {
    for (const m of l.matchAll(/(?:오전|오후|AM|PM|am|pm)\s?\d{1,2}\s?(?:시|:)\s?(?:\d{1,2}\s?분?)?/g)) {
      warn += 1
      findings.push(`시각 표기: ${m[0].trim()} → 24시각제(14:00)`)
    }
    for (const m of l.matchAll(/(?<![\d:])\d:\d{2}(?!\d)/g)) {
      warn += 1
      findings.push(`시각 표기: ${m[0]} → 두 자리 시(09:00)`)
    }
  }

  if (isLetter) {
    for (const l of lines) {
      for (const m of l.matchAll(/금\s?[\d,]{4,}\s?원(?!\s?\()/g)) {
        warn += 1
        findings.push(`공문 금액 한글 병기 누락: ${m[0]}`)
      }
      if (/^\s*(첨부|별첨)\s*[:：]?/.test(l)) {
        warn += 1
        findings.push(`'첨부/별첨' 대신 '붙임' 사용: ${l.trim().slice(0, 28)}`)
      }
    }
    const last = lines[lines.length - 1]?.trim() ?? ''
    if (last && !/끝\.$/.test(last)) {
      warn += 1
      findings.push(`공문 본문 끝 '끝.' 표기 누락 (마지막 줄: ${last.slice(-24)})`)
    }
  }

  return {
    id: 'official',
    name: `공문서 표기(항목 기호·날짜·시간${isLetter ? '·금액·붙임·끝' : ''})`,
    fix: 0,
    warn,
    note: warn > 0 ? `${warn}건 확인` : '',
    findings,
  }
}

function checkPrintAndDesign(
  sections: readonly XmlElement[],
  charProps: ReadonlyMap<string, CharPropInfo>,
  borderFills: ReadonlyMap<string, string[]>,
  manifestItems: ReadonlyMap<string, string>,
  imageDims: ReadonlyMap<string, ImageDims>,
  options: HwpAuditOptions,
): { print: HwpAuditCheckResult; design: HwpAuditCheckResult } {
  const minPt = options.minPt ?? 7.5
  const allowedFonts = new Set(options.allowedFonts ?? [])
  const maxFonts = options.maxFonts ?? 4
  const maxHues = options.maxHues ?? 5

  const printFindings: string[] = []
  const designFindings: string[] = []
  let contrastFix = 0
  let contrastWarn = 0
  let smallChars = 0
  const grayPairs = new Set<string>()
  const usedFonts = new Set<string>()
  const usedHues = new Set<number>()
  let designFix = 0
  let designWarn = 0

  const inspectSubList = (container: XmlElement, bgColors: readonly string[]): void => {
    for (const p of childElements(container, 'p')) {
      for (const run of childElements(p, 'run')) {
        const text = childElements(run, 't').map(hwpTextOfT).join('').trim()
        const cp = charProps.get(run.attrs.get('charPrIDRef') ?? '')
        if (text && cp && cp.heightPt > 2 && /[0-9A-Za-z가-힣]/.test(text)) {
          usedFonts.add(cp.fontName)
          const h = hueBucket(cp.textColor)
          if (h !== null) usedHues.add(h)
          const back = cp.shadeColor ? [cp.shadeColor] : bgColors.length > 0 ? bgColors : ['#FFFFFF']
          if (/^#[0-9A-Fa-f]{6}$/.test(cp.textColor)) {
            const ratio = Math.min(...back.map((b) => contrastRatio(cp.textColor, b)))
            if (ratio < 3.0) {
              contrastFix += 1
              printFindings.push(
                `[대비 고침] ${ratio.toFixed(1)}:1 (${cp.textColor} / ${back[0]}) "${text.slice(0, 18)}"`,
              )
            } else if (ratio < 4.5) {
              contrastWarn += 1
              printFindings.push(
                `[대비 살펴봄] ${ratio.toFixed(1)}:1 (${cp.textColor} / ${back[0]}) "${text.slice(0, 18)}"`,
              )
            }
          }
          if (cp.heightPt < minPt) {
            smallChars += text.length
            printFindings.push(`[작은 글자] ${cp.heightPt.toFixed(1)}pt < ${minPt}pt "${text.slice(0, 18)}"`)
          }
        }
        for (const obj of childElements(run)) {
          if (obj.localName === 'tbl') {
            const fills = new Set<string>()
            for (const tc of descendants(obj, 'tc')) {
              if (hasAncestor(tc, 'tbl', obj)) continue
              const bfColors = borderFills.get(tc.attrs.get('borderFillIDRef') ?? '') ?? []
              if (bfColors[0]) {
                fills.add(bfColors[0])
                const h = hueBucket(bfColors[0])
                if (h !== null) usedHues.add(h)
              }
              for (const sl of childElements(tc, 'subList')) {
                inspectSubList(sl, bfColors)
              }
            }
            const fl = [...fills].sort()
            for (let i = 0; i < fl.length; i += 1) {
              for (let j = i + 1; j < fl.length; j += 1) {
                if (rgbDistance(fl[i]!, fl[j]!) > 45 && Math.abs(grayLuma(fl[i]!) - grayLuma(fl[j]!)) < 10) {
                  const key = `${fl[i]}-${fl[j]}`
                  if (!grayPairs.has(key)) {
                    grayPairs.add(key)
                    printFindings.push(`[흑백 겹침] ${fl[i]} / ${fl[j]} 회색조 밝기 유사`)
                  }
                }
              }
            }
          } else if (obj.localName === 'pic') {
            const img = descendants(obj, 'img')[0]
            const sz = firstChildElement(obj, 'sz')
            const binId = img?.attrs.get('binaryItemIDRef')
            const href = binId ? manifestItems.get(binId) : undefined
            const dims = href ? imageDims.get(href) : undefined
            if (dims && sz) {
              const wMm = Number(sz.attrs.get('width') ?? '0') / HWP_UNIT_PER_MM
              const hMm = Number(sz.attrs.get('height') ?? '0') / HWP_UNIT_PER_MM
              if (wMm > 1 && hMm > 1) {
                const naturalRatio = dims.width / dims.height
                const placedRatio = wMm / hMm
                const diff = Math.abs(naturalRatio - placedRatio) / naturalRatio
                if (diff > 0.03) {
                  designFix += 1
                  designFindings.push(
                    `그림 비율 왜곡(${Math.round(diff * 100)}%): ${href} (${dims.width}x${dims.height} → ${wMm.toFixed(1)}x${hMm.toFixed(1)}mm)`,
                  )
                }
                const dpi = Math.min(dims.width / (wMm / 25.4), dims.height / (hMm / 25.4))
                if (dpi < 100) {
                  designFix += 1
                  designFindings.push(`저해상도 그림(${Math.round(dpi)}dpi < 100dpi): ${href}`)
                } else if (dpi < 150) {
                  designWarn += 1
                  designFindings.push(`해상도 주의(${Math.round(dpi)}dpi): ${href}`)
                }
              }
            }
          } else if (obj.localName !== 't') {
            for (const dt of descendants(obj, 'drawText')) {
              for (const sl of childElements(dt, 'subList')) {
                inspectSubList(sl, bgColors)
              }
            }
          }
        }
      }
    }
  }

  for (const sec of sections) inspectSubList(sec, [])

  let disallowedFonts = 0
  if (allowedFonts.size > 0) {
    for (const f of usedFonts) {
      if (f !== '?' && !allowedFonts.has(f)) {
        disallowedFonts += 1
        printFindings.push(`[목록 밖 글꼴] ${f}`)
      }
    }
  }
  if (usedFonts.size > maxFonts) {
    designWarn += 1
    designFindings.push(`글꼴 가짓수 과다(${usedFonts.size}종 > ${maxFonts}종): ${[...usedFonts].join(', ')}`)
  }
  if (usedHues.size > maxHues) {
    designWarn += 1
    designFindings.push(`색조 가짓수 과다(${usedHues.size}계열 > ${maxHues}계열)`)
  }

  const printWarn = contrastWarn + (smallChars > 0 ? 1 : 0) + grayPairs.size + disallowedFonts
  return {
    print: {
      id: 'print',
      name: '인쇄·가독성(대비, 작은 글자, 흑백 겹침, 글꼴)',
      fix: contrastFix,
      warn: printWarn,
      note: smallChars > 0 ? `작은 글자 ${smallChars}자` : `글꼴 ${usedFonts.size}종`,
      findings: printFindings,
    },
    design: {
      id: 'design',
      name: '디자인·그림(비율 왜곡, 해상도, 글꼴·색 가짓수)',
      fix: designFix,
      warn: designWarn,
      note: `색조 ${usedHues.size}계열`,
      findings: designFindings,
    },
  }
}

function checkPrivacy(text: string, imageDims: ReadonlyMap<string, ImageDims>): HwpAuditCheckResult {
  const patterns: readonly { name: string; re: RegExp; must: boolean }[] = [
    { name: '주민등록번호 꼴', re: /(?<!\d)\d{6}\s?-\s?[1-4]\d{6}(?!\d)/g, must: true },
    { name: '휴대전화', re: /(?<!\d)01[016789][-\s.]?\d{3,4}[-\s.]?\d{4}(?!\d)/g, must: false },
    { name: '전화번호', re: /(?<!\d)0(?:2|[3-6]\d)[-\s.)]\s?\d{3,4}[-\s.]\d{4}(?!\d)/g, must: false },
    { name: '전자우편', re: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, must: false },
    {
      name: '학년·반과 함께 적힌 이름',
      re: /\d\s?학년\s?\d{1,2}\s?반\s?(?:\d{1,2}\s?번\s?)?[가-힣]{2,4}(?=[\s,)(]|$)|(?<![가-힣])[김이박최정강조윤장임한오서신권황안송류전홍고문양손배백허유남심노하곽성차주우구민진지엄채원천방공현함변염여추도소석선설마길연위표명기반왕금옥육인맹제모탁국어은편용][가-힣]{2}\s?\(\s?\d\s?-\s?\d{1,2}\s?\)/g,
      must: false,
    },
    {
      name: '생년월일',
      re: /(?:19|20)\d{2}\.\s?\d{1,2}\.\s?\d{1,2}\.?\s?생|(?:19|20)\d{2}년\s?\d{1,2}월\s?\d{1,2}일\s?생/g,
      must: false,
    },
    {
      name: '도로명 주소 꼴',
      re: /[가-힣]{1,8}(?:로|길)\s?\d{1,4}(?:-\d{1,4})?(?:번길\s?\d{1,4})?\s?(?:,\s?)?\d{0,4}\s?(?:동|호)/g,
      must: false,
    },
  ]
  const notName = /학생|담임|교사|학급|전체|대상|모두|이상|이하|까지|부터|운영|수업/
  const findings: string[] = []
  let fix = 0
  let warn = 0

  for (const pat of patterns) {
    for (const line of text.split('\n')) {
      for (const m of line.matchAll(pat.re)) {
        if (pat.name.startsWith('학년') && notName.test(m[0])) continue
        if (pat.must) fix += 1
        else warn += 1
        findings.push(`[${pat.must ? '반드시 지움' : '살펴봄'}] ${pat.name}: ${m[0]}`)
      }
    }
  }

  let pictureCount = 0
  let gpsCount = 0
  for (const [href, dims] of imageDims) {
    if (dims.isJpeg || dims.width * dims.height >= 300 * 300) pictureCount += 1
    if (dims.hasGps) {
      gpsCount += 1
      warn += 1
      findings.push(`[EXIF GPS] 위치 정보가 남은 사진: ${href}`)
    }
  }

  return {
    id: 'privacy',
    name: '개인정보·EXIF GPS 흔적',
    fix,
    warn,
    note: pictureCount > 0 ? `그림 ${pictureCount}개${gpsCount > 0 ? ` · GPS ${gpsCount}개` : ''}` : '',
    findings,
  }
}

function estimatePages(sections: readonly XmlElement[], maxPages?: number): {
  check: HwpAuditCheckResult
  pages: number
} {
  const PAGE_BODY_MM = 247
  let totalHeightMm = 0
  let explicitPages = 1

  for (const sec of sections) {
    for (const p of childElements(sec, 'p')) {
      if (p.attrs.get('pageBreak') === '1') {
        explicitPages += 1
        totalHeightMm = Math.max(totalHeightMm, (explicitPages - 1) * PAGE_BODY_MM)
      }
      const txt = normalizeWs(hwpDirectParagraphText(p))
      if (txt.length > 0) {
        const lines = Math.max(1, Math.ceil(txt.length / 42))
        totalHeightMm += lines * 5.4 + 2.2
      } else {
        totalHeightMm += 4.5
      }
      for (const tbl of descendants(p, 'tbl')) {
        if (hasAncestor(tbl, 'tc', p)) continue
        const trs = childElements(tbl, 'tr')
        for (const tr of trs) {
          let rowH = 7.5
          for (const tc of childElements(tr, 'tc')) {
            const sz = firstChildElement(tc, 'cellSz')
            const hMm = Number(sz?.attrs.get('height') ?? '0') / HWP_UNIT_PER_MM
            if (hMm > rowH) rowH = hMm
          }
          totalHeightMm += rowH
        }
        totalHeightMm += 3.0
      }
    }
  }

  const pages = Math.max(explicitPages, Math.max(1, Math.ceil(totalHeightMm / PAGE_BODY_MM)))
  const fix = maxPages && pages > maxPages ? 1 : 0
  const findings = fix > 0 ? [`예상 쪽수 ${pages}쪽이 제한 ${maxPages}쪽을 초과`] : []
  return {
    pages,
    check: {
      id: 'page-estimate',
      name: '쪽수 어림(렌더러 없이 추정)',
      fix,
      warn: 0,
      note: `약 ${pages}쪽${maxPages ? ` / 제한 ${maxPages}쪽` : ''}`,
      findings,
    },
  }
}

export async function auditHwpx(
  bytes: Uint8Array,
  options: HwpAuditOptions = {},
): Promise<HwpAuditReport> {
  const zip = await loadUserZip(bytes)
  const headerXml = (await zip.file('Contents/header.xml')?.async('string')) ?? ''
  const hpfXml = (await zip.file('Contents/content.hpf')?.async('string')) ?? ''
  const { charProps, borderFills, shadedCharIds } = parseHeaderInfo(headerXml)
  const manifestItems = parseManifestItems(hpfXml)

  const sections: XmlElement[] = []
  const dumpLines: string[] = []
  for (const path of sectionPathsOf(zip)) {
    const xml = await zip.file(path)!.async('string')
    const doc = parseXml(xml)
    sections.push(doc.root)
    dumpLines.push(...extractDumpLinesFromSection(doc.root))
  }
  const text = dumpLines.join('\n')
  const flatText = stripAllWs(text)

  const imageDims = new Map<string, ImageDims>()
  for (const name of Object.keys(zip.files)) {
    if (!name.startsWith('BinData/') || name.endsWith('/')) continue
    const file = zip.file(name)
    if (!file) continue
    const bin = await file.async('uint8array')
    const dims = inspectImageBytes(bin)
    if (dims) imageDims.set(name, dims)
  }

  const kind: 'plan' | 'letter' = options.kind ?? (options.letter ? 'letter' : 'plan')
  const checks: HwpAuditCheckResult[] = []

  checks.push(checkStructure(sections, shadedCharIds))
  checks.push(checkTableLines(sections, options.lineNearMissMm ?? 4.0))
  checks.push(checkStyle(text, kind, options.terms))
  checks.push(checkNumbers(text))
  checks.push(checkRefs(text))

  if (options.lockedParagraphs && options.lockedParagraphs.length > 0) {
    checks.push(checkLocked(text, options.lockedParagraphs))
  }

  checks.push(checkOfficial(text, options.letter === true))

  const { print, design } = checkPrintAndDesign(
    sections,
    charProps,
    borderFills,
    manifestItems,
    imageDims,
    options,
  )
  checks.push(print)
  checks.push(design)
  checks.push(checkPrivacy(text, imageDims))

  if (options.requiredTerms && options.requiredTerms.length > 0) {
    const missing = options.requiredTerms.filter((term) => !flatText.includes(stripAllWs(term)))
    checks.push({
      id: 'required',
      name: '필수 항목 포함 여부',
      fix: missing.length,
      warn: 0,
      note: missing.length > 0 ? `누락: ${missing.join(', ')}` : `${options.requiredTerms.length}개 모두 있음`,
      findings: missing.map((m) => `필수 항목 누락: ${m}`),
    })
  }

  if (options.criteria && options.criteria.length > 0) {
    const missingCriteria: string[] = []
    for (const c of options.criteria) {
      const lack = c.find.filter((w) => !flatText.includes(stripAllWs(w)))
      if (lack.length > 0) missingCriteria.push(`${c.name} (빠짐: ${lack.join(', ')})`)
    }
    checks.push({
      id: 'criteria',
      name: '심사 기준 대응',
      fix: 0,
      warn: missingCriteria.length,
      note:
        missingCriteria.length > 0
          ? `${missingCriteria.length}개 기준 보완 필요`
          : `${options.criteria.length}개 기준 모두 대응`,
      findings: missingCriteria,
    })
  }

  const pageEst = estimatePages(sections, options.maxPages)
  checks.push(pageEst.check)

  const fixCount = checks.reduce((acc, c) => acc + c.fix, 0)
  const warnCount = checks.reduce((acc, c) => acc + c.warn, 0)

  return {
    passed: fixCount === 0,
    fixCount,
    warnCount,
    checks,
    estimatedPages: pageEst.pages,
    textLength: text.length,
  }
}
