// Mobile PDF redaction model, sequential search, and residual channel scanner tests (V7).
import { describe, expect, it } from 'vitest'
import { PDFDocument, PDFName, PDFString, StandardFonts } from 'pdf-lib'
import type { PageGeom } from '../../pdf/src/renderer/annotations'
import { openPdfModel } from '../src/renderer/editors/pdf/view/openPdf'
import { pcUnlockProbe } from '../src/renderer/editors/pdf/view/pcEngineHooks'
import {
  MAX_REDACTION_REGIONS,
  REDACTION_EDGE_GUARD_PX,
  appendMarksWithCap,
  countDistinctPages,
  dragPointsToPdfRect,
  findHitsToMarks,
  isEdgeGestureStart,
  resizeMarkCorner,
  searchPagesSequentially,
  selectionQuadsToMarks,
  uniqueSourceTerms,
  type PendingRedactionMark,
} from '../src/renderer/editors/pdf/features/redact/redactModel'
import {
  findResidualMatches,
  scanResidualChannelsFromProxy,
} from '../src/renderer/editors/pdf/features/redact/residualScan'

const baseGeom = (over: Partial<PageGeom> = {}): PageGeom => ({
  pw: 400,
  ph: 600,
  rot: 0,
  x0: 0,
  y0: 0,
  userUnit: 1,
  ...over,
})

describe('redactModel geometry and rotation', () => {
  it('converts drag CSS points to PDF rect across 0/90/180/270 rotations, origin offset, and userUnit', () => {
    for (const rot of [0, 90, 180, 270]) {
      const geom = baseGeom({ rot, x0: 20, y0: 30, userUnit: 2 })
      const res = dragPointsToPdfRect(geom, 1.5, [30, 40], [180, 140])
      expect(res.ok, `rot=${rot}`).toBe(true)
      if (!res.ok) continue
      const [x1, y1, x2, y2] = res.rect
      expect(x2).toBeGreaterThan(x1)
      expect(y2).toBeGreaterThan(y1)
      expect(x1).toBeGreaterThanOrEqual(20)
      expect(y1).toBeGreaterThanOrEqual(30)
      expect(x2).toBeLessThanOrEqual(420)
      expect(y2).toBeLessThanOrEqual(630)
    }
  })

  it('rejects tiny drags below 8px or 3pt minimum', () => {
    const geom = baseGeom()
    // Below 8px CSS
    expect(dragPointsToPdfRect(geom, 1, [100, 100], [105, 105])).toEqual({
      ok: false,
      reason: 'too-small',
    })
    // Above 8px CSS at huge zoom (scale=5), but < 3pt in PDF points (10/5 = 2pt)
    expect(dragPointsToPdfRect(geom, 5, [100, 100], [110, 110])).toEqual({
      ok: false,
      reason: 'too-small',
    })
  })

  it('resizes a mark from any corner across rotations while keeping minimum size', () => {
    for (const rot of [0, 90, 180, 270]) {
      const geom = baseGeom({ rot })
      const initial: [number, number, number, number] = [100, 200, 220, 280]
      const resized = resizeMarkCorner(geom, 1, initial, 'se', [300, 500])
      expect(resized[2] - resized[0]).toBeGreaterThanOrEqual(3)
      expect(resized[3] - resized[1]).toBeGreaterThanOrEqual(3)
      expect(resized).not.toEqual(initial)
    }
    // Collapsing handle past opposite corner clamps to minimum size without inverting
    const geom = baseGeom()
    const collapsed = resizeMarkCorner(geom, 1, [100, 200, 220, 280], 'nw', [300, 500])
    expect(collapsed[2]).toBeGreaterThan(collapsed[0])
    expect(collapsed[3]).toBeGreaterThan(collapsed[1])
  })

  it('detects left/right 24px OS edge gesture guard', () => {
    expect(isEdgeGestureStart(10, 390)).toBe(true)
    expect(isEdgeGestureStart(390 - 10, 390)).toBe(true)
    expect(isEdgeGestureStart(REDACTION_EDGE_GUARD_PX + 1, 390)).toBe(false)
    expect(isEdgeGestureStart(390 - REDACTION_EDGE_GUARD_PX - 1, 390)).toBe(false)
  })
})

describe('redactModel mark conversion and 500-region cap', () => {
  it('converts selection quads to marks with sourceText', () => {
    let seq = 0
    const marks = selectionQuadsToMarks(
      2,
      [
        [50, 120, 150, 120, 50, 100, 150, 100],
        [50, 95, 110, 95, 50, 75, 110, 75],
      ],
      '  홍길동  ',
      () => `m${++seq}`,
    )
    expect(marks).toHaveLength(2)
    expect(marks[0]).toEqual({
      id: 'm1',
      pageIndex: 2,
      rect: [50, 100, 150, 120],
      sourceText: '홍길동',
    })
    expect(countDistinctPages(marks)).toBe(1)
    expect(uniqueSourceTerms(marks)).toEqual(['홍길동'])
  })

  it('enforces MAX_REDACTION_REGIONS (500) cap and reports truncated count', () => {
    const existing: PendingRedactionMark[] = Array.from({ length: 498 }, (_, i) => ({
      id: `e${i}`,
      pageIndex: 0,
      rect: [10, 10, 20, 20],
    }))
    const incoming: PendingRedactionMark[] = Array.from({ length: 5 }, (_, i) => ({
      id: `n${i}`,
      pageIndex: 1,
      rect: [30, 30, 40, 40],
    }))
    const res = appendMarksWithCap(existing, incoming)
    expect(res.marks).toHaveLength(MAX_REDACTION_REGIONS)
    expect(res.added).toBe(2)
    expect(res.truncated).toBe(3)
    expect(countDistinctPages(res.marks)).toBe(2)
  })
})

describe('searchPagesSequentially', () => {
  it('scans pages sequentially with matchCase and wholeWord options and converts hits to marks', async () => {
    const doc = await PDFDocument.create()
    const font = await doc.embedFont(StandardFonts.Helvetica)
    doc.addPage([300, 200]).drawText('Secret secretbox SECRET', { x: 20, y: 100, size: 14, font })
    doc.addPage([300, 200]).drawText('Another secret line here', { x: 20, y: 100, size: 14, font })
    const bytes = await doc.save({ useObjectStreams: false })

    const model = await openPdfModel({
      bytes,
      fileName: 'search.pdf',
      writable: true,
      isUntitled: false,
      fromRecovery: false,
      askPassword: async () => null,
      unlockProbe: pcUnlockProbe,
    })
    try {
      const progress: number[] = []
      const plain = await searchPagesSequentially(
        model.proxy,
        'secret',
        { matchCase: false, wholeWord: false },
        { onProgress: (p) => progress.push(p.scanned) },
      )
      expect(plain.cancelled).toBe(false)
      expect(plain.hasTextLayer).toBe(true)
      expect(plain.hits).toHaveLength(4)
      expect(progress).toEqual([1, 2])

      const whole = await searchPagesSequentially(model.proxy, 'secret', {
        matchCase: false,
        wholeWord: true,
      })
      expect(whole.hits).toHaveLength(3)

      const exact = await searchPagesSequentially(model.proxy, 'SECRET', {
        matchCase: true,
        wholeWord: true,
      })
      expect(exact.hits).toHaveLength(1)
      expect(exact.hits[0]?.pageIndex).toBe(0)

      let seq = 0
      const marks = findHitsToMarks(whole.hits, () => `f${++seq}`)
      expect(marks.length).toBeGreaterThanOrEqual(3)
      expect(marks[0]?.sourceText?.toLowerCase()).toBe('secret')
    } finally {
      await model.destroy()
    }
  })

  it('reports hasTextLayer=false on a textless scanned PDF and supports AbortSignal cancel', async () => {
    const doc = await PDFDocument.create()
    doc.addPage([200, 200])
    doc.addPage([200, 200])
    const bytes = await doc.save({ useObjectStreams: false })

    const model = await openPdfModel({
      bytes,
      fileName: 'scan.pdf',
      writable: true,
      isUntitled: false,
      fromRecovery: false,
      askPassword: async () => null,
      unlockProbe: pcUnlockProbe,
    })
    try {
      const res = await searchPagesSequentially(model.proxy, 'anything', {})
      expect(res.hasTextLayer).toBe(false)
      expect(res.hits).toHaveLength(0)

      const ac = new AbortController()
      ac.abort()
      const cancelled = await searchPagesSequentially(
        model.proxy,
        'anything',
        {},
        { signal: ac.signal },
      )
      expect(cancelled.cancelled).toBe(true)
    } finally {
      await model.destroy()
    }
  })
})

describe('residualScan (Q2 proactive warning)', () => {
  it('detects matching terms in Info metadata, XMP, outline titles, and reports attachments', () => {
    const report = findResidualMatches(
      {
        info: {
          Title: '계약서 - 홍길동',
          Author: 'Kim',
          Subject: 'Confidential',
        },
        xmpRaw: '<dc:description>Account 900101-1234567</dc:description>',
        outlineTitles: ['1. 개요', '2. 홍길동 서명란'],
        attachmentNames: ['appendix.xlsx', 'receipt.pdf'],
      },
      ['홍길동', '900101-1234567', 'not-present'],
    )

    expect(report.matches.map((m) => `${m.channel}:${m.term}`)).toEqual([
      'title:홍길동',
      'xmp:900101-1234567',
      'outline:홍길동',
    ])
    expect(report.attachmentCount).toBe(2)
    expect(report.attachmentNames).toEqual(['appendix.xlsx', 'receipt.pdf'])
  })

  it('scans a real PDFDocumentProxy for Info, Outlines, and EmbeddedFiles', async () => {
    const doc = await PDFDocument.create()
    doc.setTitle('Secret Project Alpha')
    doc.setAuthor('Jane Doe')
    const page = doc.addPage([300, 200])
    // Add an outline entry containing "Alpha"
    const outlineItem = doc.context.register(
      doc.context.obj({
        Title: PDFString.of('Section Alpha Details'),
        Dest: [page.ref, PDFName.of('Fit')],
      }),
    )
    const outlines = doc.context.register(
      doc.context.obj({
        Type: 'Outlines',
        First: outlineItem,
        Last: outlineItem,
        Count: 1,
      }),
    )
    doc.catalog.set(PDFName.of('Outlines'), outlines)
    await doc.attach(new Uint8Array([1, 2, 3]), 'secret-extra.bin', {
      mimeType: 'application/octet-stream',
    })
    const bytes = await doc.save({ useObjectStreams: false })

    const model = await openPdfModel({
      bytes,
      fileName: 'meta.pdf',
      writable: true,
      isUntitled: false,
      fromRecovery: false,
      askPassword: async () => null,
      unlockProbe: pcUnlockProbe,
    })
    try {
      const report = await scanResidualChannelsFromProxy(model.proxy, ['Alpha', 'Jane Doe'])
      const channels = report.matches.map((m) => m.channel)
      expect(channels).toContain('title')
      expect(channels).toContain('author')
      expect(channels).toContain('outline')
      expect(report.attachmentCount).toBe(1)
      expect(report.attachmentNames).toContain('secret-extra.bin')
    } finally {
      await model.destroy()
    }
  })
})
