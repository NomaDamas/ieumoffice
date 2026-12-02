// Pure model for V7 PDF permanent redaction: geometry conversions across page
// rotations/origin/userUnit, corner resizing, selection/search mark builders,
// 500-region cap handling, and sequential page-by-page search with cancellation.
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist'
import { foldCase, isWordChar } from '@genoffice/ui'
import {
  geomDispSize,
  pdfRectToCss,
  quadToRect,
  viewToPdf,
  type PageGeom,
} from '../../../../../../../pdf/src/renderer/annotations'
import type { SearchOptions } from '../../../../../../../pdf/src/renderer/search'
import type { RedactionInput } from '../../edit/types'

export type RedactToolMode = 'text' | 'rect' | 'find'
export type RedactCorner = 'nw' | 'ne' | 'sw' | 'se'
export type PdfRect = [number, number, number, number]

export interface PendingRedactionMark {
  readonly id: string
  readonly pageIndex: number
  /** Normalized PDF user-space rectangle [x1, y1, x2, y2] with x1 < x2 and y1 < y2. */
  readonly rect: PdfRect
  /** Original matched or selected text when available, for residual pre-scan warnings. */
  readonly sourceText?: string
}

export interface RedactFindHit {
  readonly id: string
  readonly pageIndex: number
  readonly rects: readonly PdfRect[]
  readonly excerpt: string
  readonly matchText: string
}

export interface SequentialSearchProgress {
  readonly scanned: number
  readonly total: number
  readonly hitsCount: number
}

export interface SequentialSearchResult {
  readonly hits: readonly RedactFindHit[]
  readonly hasTextLayer: boolean
  readonly cancelled: boolean
}

/** Matches PC RedactionLayer.tsx minimum size in PDF points. */
export const REDACTION_MIN_PTS = 3
/** Minimum touch drag size in CSS px to avoid accidental taps. */
export const REDACTION_MIN_PX = 8
/** Screen left/right edge margin reserved for OS back gestures (design system 5.3). */
export const REDACTION_EDGE_GUARD_PX = 24
/** Matches PC apps/pdf/src/main/redaction.ts MAX_REDACTION_REGIONS. */
export const MAX_REDACTION_REGIONS = 500

export function normalizePdfRect(
  a: readonly [number, number],
  b: readonly [number, number],
): PdfRect {
  return [
    Math.min(a[0], b[0]),
    Math.min(a[1], b[1]),
    Math.max(a[0], b[0]),
    Math.max(a[1], b[1]),
  ]
}

export function clampRectToPage(rect: readonly [number, number, number, number], geom: PageGeom): PdfRect {
  const minX = geom.x0
  const minY = geom.y0
  const maxX = geom.x0 + geom.pw
  const maxY = geom.y0 + geom.ph
  const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
  const x1 = clamp(Math.min(rect[0], rect[2]), minX, maxX)
  const y1 = clamp(Math.min(rect[1], rect[3]), minY, maxY)
  const x2 = clamp(Math.max(rect[0], rect[2]), minX, maxX)
  const y2 = clamp(Math.max(rect[1], rect[3]), minY, maxY)
  return [x1, y1, x2, y2]
}

/** Whether a pointerdown X coordinate sits inside the OS edge-back exclusion strip. */
export function isEdgeGestureStart(clientX: number, viewportWidth: number): boolean {
  if (viewportWidth <= REDACTION_EDGE_GUARD_PX * 2) return false
  return clientX < REDACTION_EDGE_GUARD_PX || clientX > viewportWidth - REDACTION_EDGE_GUARD_PX
}

/** Converts two page-local CSS points into a clamped PDF rect, rejecting tiny drags. */
export function dragPointsToPdfRect(
  geom: PageGeom,
  scale: number,
  fromCss: readonly [number, number],
  toCss: readonly [number, number],
): { readonly ok: true; readonly rect: PdfRect } | { readonly ok: false; readonly reason: 'too-small' } {
  const dx = Math.abs(toCss[0] - fromCss[0])
  const dy = Math.abs(toCss[1] - fromCss[1])
  if (dx < REDACTION_MIN_PX || dy < REDACTION_MIN_PX) {
    return { ok: false, reason: 'too-small' }
  }
  const safeScale = scale > 0 ? scale : 1
  const a = viewToPdf(geom, fromCss[0] / safeScale, fromCss[1] / safeScale)
  const b = viewToPdf(geom, toCss[0] / safeScale, toCss[1] / safeScale)
  const rect = clampRectToPage(normalizePdfRect(a, b), geom)
  if (rect[2] - rect[0] < REDACTION_MIN_PTS || rect[3] - rect[1] < REDACTION_MIN_PTS) {
    return { ok: false, reason: 'too-small' }
  }
  return { ok: true, rect }
}

/** Resizes a mark by dragging one visual CSS corner while enforcing minimum dimensions. */
export function resizeMarkCorner(
  geom: PageGeom,
  scale: number,
  rect: readonly [number, number, number, number],
  corner: RedactCorner,
  nextCss: readonly [number, number],
): PdfRect {
  const safeScale = scale > 0 ? scale : 1
  const disp = geomDispSize(geom)
  const maxW = disp.width * safeScale
  const maxH = disp.height * safeScale
  const box = pdfRectToCss(geom, rect, safeScale)
  const minCss = Math.max(REDACTION_MIN_PX, REDACTION_MIN_PTS * safeScale)

  let left = box.left
  let top = box.top
  let right = box.left + box.width
  let bottom = box.top + box.height

  const cx = Math.min(maxW, Math.max(0, nextCss[0]))
  const cy = Math.min(maxH, Math.max(0, nextCss[1]))

  if (corner === 'nw' || corner === 'sw') {
    left = Math.min(cx, right - minCss)
  } else {
    right = Math.max(cx, left + minCss)
  }
  if (corner === 'nw' || corner === 'ne') {
    top = Math.min(cy, bottom - minCss)
  } else {
    bottom = Math.max(cy, top + minCss)
  }

  const a = viewToPdf(geom, left / safeScale, top / safeScale)
  const b = viewToPdf(geom, right / safeScale, bottom / safeScale)
  return clampRectToPage(normalizePdfRect(a, b), geom)
}

/** Converts text-selection quads into pending redaction marks. */
export function selectionQuadsToMarks(
  pageIndex: number,
  quads: readonly (readonly number[])[],
  text: string,
  newId: () => string,
): PendingRedactionMark[] {
  const sourceText = text.trim() || undefined
  const out: PendingRedactionMark[] = []
  for (const quad of quads) {
    const rect = quadToRect([...quad]) as PdfRect
    if (rect[2] - rect[0] < 0.01 || rect[3] - rect[1] < 0.01) continue
    out.push({
      id: newId(),
      pageIndex,
      rect: [
        Math.min(rect[0], rect[2]),
        Math.min(rect[1], rect[3]),
        Math.max(rect[0], rect[2]),
        Math.max(rect[1], rect[3]),
      ],
      ...(sourceText ? { sourceText } : {}),
    })
  }
  return out
}

/** Converts checked find-to-redact hits into pending redaction marks. */
export function findHitsToMarks(
  hits: readonly RedactFindHit[],
  newId: () => string,
): PendingRedactionMark[] {
  const out: PendingRedactionMark[] = []
  for (const hit of hits) {
    const sourceText = hit.matchText.trim() || undefined
    for (const rect of hit.rects) {
      if (rect[2] - rect[0] < 0.01 || rect[3] - rect[1] < 0.01) continue
      out.push({
        id: newId(),
        pageIndex: hit.pageIndex,
        rect: [rect[0], rect[1], rect[2], rect[3]],
        ...(sourceText ? { sourceText } : {}),
      })
    }
  }
  return out
}

/** Appends marks up to the PC MAX_REDACTION_REGIONS cap, reporting any truncated tail. */
export function appendMarksWithCap(
  existing: readonly PendingRedactionMark[],
  incoming: readonly PendingRedactionMark[],
  cap = MAX_REDACTION_REGIONS,
): { readonly marks: PendingRedactionMark[]; readonly added: number; readonly truncated: number } {
  const room = Math.max(0, cap - existing.length)
  const taken = incoming.slice(0, room)
  return {
    marks: [...existing, ...taken],
    added: taken.length,
    truncated: Math.max(0, incoming.length - taken.length),
  }
}

export function countDistinctPages(marks: readonly PendingRedactionMark[]): number {
  return new Set(marks.map((m) => m.pageIndex)).size
}

export function uniqueSourceTerms(marks: readonly PendingRedactionMark[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const mark of marks) {
    const term = mark.sourceText?.trim()
    if (!term) continue
    const key = foldCase(term)
    if (seen.has(key)) continue
    seen.add(key)
    out.push(term)
  }
  return out
}

export function marksToRedactionInputs(marks: readonly PendingRedactionMark[]): RedactionInput[] {
  return marks.map((m) => ({
    pageIndex: m.pageIndex,
    rect: [m.rect[0], m.rect[1], m.rect[2], m.rect[3]],
  }))
}

// ── Sequential page-by-page search (matches PC apps/pdf/src/renderer/search.ts) ──

const CJK_RE =
  /[\u1100-\u11FF\u2E80-\u318F\u31A0-\u31BF\u3400-\u4DBF\u4E00-\u9FFF\uA960-\uA97F\uAC00-\uD7AF\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFFEF\u{20000}-\u{2FA1F}]/u

function wordBoundaryOk(text: string, start: number, len: number): boolean {
  const wordChar = (ch: string | undefined): boolean => !!ch && !CJK_RE.test(ch) && isWordChar(ch)
  const left = !wordChar(text[start - 1]) || !wordChar(text[start])
  const right = !wordChar(text[start + len]) || !wordChar(text[start + len - 1])
  return left && right
}

interface RawTextItem {
  str?: string
  transform?: number[]
  width?: number
  height?: number
  hasEOL?: boolean
}

interface IndexedSpan {
  start: number
  end: number
  x: number
  y: number
  w: number
  h: number
}

async function readPageTextItems(page: PDFPageProxy): Promise<RawTextItem[]> {
  if (typeof ReadableStream !== 'undefined' && Symbol.asyncIterator in ReadableStream.prototype) {
    const content = await page.getTextContent()
    return content.items as RawTextItem[]
  }
  type Content = Awaited<ReturnType<PDFPageProxy['getTextContent']>>
  const items: RawTextItem[] = []
  const reader = (page.streamTextContent() as ReadableStream<Content>).getReader()
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      items.push(...(value.items as RawTextItem[]))
    }
  } finally {
    reader.releaseLock()
  }
  return items
}

function buildExcerpt(text: string, start: number, end: number): string {
  const radius = 26
  const lo = Math.max(0, start - radius)
  const hi = Math.min(text.length, end + radius)
  const prefix = lo > 0 ? '…' : ''
  const suffix = hi < text.length ? '…' : ''
  return `${prefix}${text.slice(lo, hi).replace(/\s+/g, ' ').trim()}${suffix}`
}

/**
 * Scans pages one at a time, cleaning up each PDFPageProxy immediately so large
 * documents stay within mobile memory budgets. Supports AbortSignal cancellation.
 */
export async function searchPagesSequentially(
  proxy: PDFDocumentProxy,
  query: string,
  options: SearchOptions = {},
  callbacks: {
    readonly signal?: AbortSignal
    readonly onProgress?: (progress: SequentialSearchProgress) => void
  } = {},
): Promise<SequentialSearchResult> {
  const matchCase = options.matchCase ?? false
  const wholeWord = options.wholeWord ?? false
  const q = matchCase ? query : foldCase(query)
  const total = proxy.numPages
  const hits: RedactFindHit[] = []
  let hasTextLayer = false
  let hitSeq = 0

  if (!q) {
    return { hits: [], hasTextLayer: true, cancelled: false }
  }

  for (let pageNo = 1; pageNo <= total; pageNo++) {
    if (callbacks.signal?.aborted) {
      return { hits, hasTextLayer, cancelled: true }
    }

    let page: PDFPageProxy | null = null
    try {
      page = await proxy.getPage(pageNo)
      if (callbacks.signal?.aborted) {
        page.cleanup?.()
        return { hits, hasTextLayer, cancelled: true }
      }
      const rawItems = await readPageTextItems(page)
      let text = ''
      const spans: IndexedSpan[] = []
      for (const it of rawItems) {
        if (typeof it.str !== 'string') continue
        if (it.str.length > 0) {
          if (it.transform) {
            const h = it.height || Math.hypot(it.transform[2] ?? 0, it.transform[3] ?? 0)
            spans.push({
              start: text.length,
              end: text.length + it.str.length,
              x: it.transform[4] ?? 0,
              y: it.transform[5] ?? 0,
              w: it.width ?? 0,
              h,
            })
          }
          text += it.str
        }
        if (it.hasEOL) text += '\n'
      }

      if (text.trim().length > 0) hasTextLayer = true

      const hay = matchCase ? text : foldCase(text)
      let from = 0
      while (from < hay.length) {
        const s = hay.indexOf(q, from)
        if (s < 0) break
        if (wholeWord && !wordBoundaryOk(text, s, q.length)) {
          from = s + 1
          continue
        }
        const e = s + q.length
        from = e
        const rects: PdfRect[] = []
        for (const sp of spans) {
          if (sp.end <= s || sp.start >= e) continue
          const len = sp.end - sp.start
          const lo = (Math.max(s, sp.start) - sp.start) / len
          const hi = (Math.min(e, sp.end) - sp.start) / len
          const x1 = sp.x + sp.w * lo
          const x2 = sp.x + sp.w * hi
          if (x2 - x1 < 0.01) continue
          rects.push([x1, sp.y, x2, sp.y + sp.h])
        }
        if (rects.length > 0) {
          hitSeq += 1
          hits.push({
            id: `hit-${pageNo - 1}-${hitSeq}`,
            pageIndex: pageNo - 1,
            rects,
            excerpt: buildExcerpt(text, s, e),
            matchText: text.slice(s, e),
          })
        }
      }
    } catch {
      // Skip unreadable/damaged pages cleanly without aborting the document scan.
    } finally {
      page?.cleanup?.()
    }

    callbacks.onProgress?.({ scanned: pageNo, total, hitsCount: hits.length })
    if (pageNo % 4 === 0 && pageNo < total) {
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
  }

  return { hits, hasTextLayer, cancelled: false }
}
