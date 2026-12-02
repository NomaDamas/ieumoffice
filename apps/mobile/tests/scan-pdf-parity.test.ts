/**
 * PC parity verification for V2 Document Scan PDF & invisible OCR text layer baking.
 *
 * Verifies:
 * 1. Image-only scanned PDF matches PC `@genoffice/pdf-ops` `imagesToPdfBytes` SHA-256 byte-for-byte.
 * 2. Searchable OCR PDF produced by mobile `buildScanOutput` + mobile PDF engine (`applyEdits`)
 *    produces invisible text objects (PDF render mode 3) matching PC `applyTextInserts`, with
 *    identical extracted Korean + English text in PDFium and matching text search hits in PDF.js.
 * 3. Text-only (.txt / .md), empty-OCR refusal, and multi-page JPEG + ZIP outputs.
 */
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import {
  MARGIN_POINTS,
  PAPER_POINTS,
  imagesToPdfBytes,
  readImageInfo,
} from '@genoffice/pdf-ops'
import { openPdfModel } from '../src/renderer/editors/pdf/view/openPdf'
import { pcUnlockProbe } from '../src/renderer/editors/pdf/view/pcEngineHooks'
import type { NormalizedOcrLine } from '../../pdf/src/shared/ocr-bake'
import { setEngineAssetLoader, type EngineAsset } from '../src/renderer/editors/pdf/engine/assets'
import { BUNDLED_FONTS } from '../src/renderer/editors/pdf/engine/fontTable'
import { createInThreadPdfEngine } from '../src/renderer/editors/pdf/engine/inThread'
import { setSharedPdfEngine } from '../src/renderer/editors/pdf/engine/client'
import {
  buildScanOcrTextInserts,
  buildScanOutput,
  computeA4ImagePlacement,
  zipScanFiles,
  type ScanReviewPage,
} from '../src/renderer/tools/scan/scanEngine'

const MOBILE_ROOT = resolve(__dirname, '..')
const FONT_DIR = resolve(MOBILE_ROOT, 'src/renderer/assets/fonts')
const mobileRequire = createRequire(join(MOBILE_ROOT, 'package.json'))

function assetPath(asset: EngineAsset): string {
  if (asset === 'pdfium.wasm') return mobileRequire.resolve('@embedpdf/pdfium/pdfium.wasm')
  if (asset === 'hb-subset.wasm') return mobileRequire.resolve('harfbuzzjs/hb-subset.wasm')
  return join(FONT_DIR, BUNDLED_FONTS.find((f) => f.asset === asset)!.woff2)
}

/** A JPEG header pdf-lib can embed (same fixture format as packages/pdf-ops/tests/images.test.ts). */
function makeMinimalJpeg(width: number, height: number): Uint8Array {
  return Uint8Array.from([
    0xff,
    0xd8,
    0xff,
    0xc0,
    0x00,
    0x11,
    8,
    (height >> 8) & 0xff,
    height & 0xff,
    (width >> 8) & 0xff,
    width & 0xff,
    3,
    1,
    0x11,
    0,
    2,
    0x11,
    0,
    3,
    0x11,
    0,
    0xff,
    0xd9,
  ])
}

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

interface PdfiumExtractedPage {
  text: string
  renderModes: number[]
}

async function inspectWithPdfium(bytes: Uint8Array): Promise<PdfiumExtractedPage[]> {
  const { init } = await import('@embedpdf/pdfium')
  const wasmBinary = readFileSync(assetPath('pdfium.wasm'))
  const wrapped = (await init({ wasmBinary, thisProgram: 'ieum-scan-test' })) as {
    pdfium?: Record<string, (...args: number[]) => number>
  }
  const m = (wrapped.pdfium ?? wrapped) as unknown as {
    _PDFiumExt_Init(): void
    _malloc(size: number): number
    _free(ptr: number): void
    HEAPU8: Uint8Array
    HEAPU16: Uint16Array
    _FPDF_LoadMemDocument(ptr: number, len: number, pass: number): number
    _FPDF_CloseDocument(doc: number): void
    _FPDF_GetPageCount(doc: number): number
    _FPDF_LoadPage(doc: number, idx: number): number
    _FPDF_ClosePage(page: number): void
    _FPDFText_LoadPage(page: number): number
    _FPDFText_ClosePage(tp: number): void
    _FPDFText_CountChars(tp: number): number
    _FPDFText_GetText(tp: number, start: number, count: number, buf: number): number
    _FPDFPage_CountObjects(page: number): number
    _FPDFPage_GetObject(page: number, idx: number): number
    _FPDFPageObj_GetType(obj: number): number
    _FPDFTextObj_GetTextRenderMode(obj: number): number
  }
  m._PDFiumExt_Init()
  const ptr = m._malloc(bytes.length)
  m.HEAPU8.set(bytes, ptr)
  const doc = m._FPDF_LoadMemDocument(ptr, bytes.length, 0)
  expect(doc).toBeGreaterThan(0)
  const out: PdfiumExtractedPage[] = []
  try {
    const count = m._FPDF_GetPageCount(doc)
    for (let i = 0; i < count; i++) {
      const page = m._FPDF_LoadPage(doc, i)
      const tp = m._FPDFText_LoadPage(page)
      const chars = m._FPDFText_CountChars(tp)
      let text = ''
      if (chars > 0) {
        const buf = m._malloc((chars + 1) * 2)
        try {
          const written = m._FPDFText_GetText(tp, 0, chars, buf)
          const units = m.HEAPU16.subarray(buf >> 1, (buf >> 1) + Math.max(0, written - 1))
          text = String.fromCharCode(...units)
        } finally {
          m._free(buf)
        }
      }
      const renderModes: number[] = []
      const objCount = m._FPDFPage_CountObjects(page)
      for (let o = 0; o < objCount; o++) {
        const obj = m._FPDFPage_GetObject(page, o)
        // FPDF_PAGEOBJ_TEXT === 1
        if (m._FPDFPageObj_GetType(obj) === 1) {
          renderModes.push(m._FPDFTextObj_GetTextRenderMode(obj))
        }
      }
      out.push({ text, renderModes })
      m._FPDFText_ClosePage(tp)
      m._FPDF_ClosePage(page)
    }
  } finally {
    m._FPDF_CloseDocument(doc)
    m._free(ptr)
  }
  return out
}

async function extractPdfJsText(bytes: Uint8Array): Promise<string[]> {
  const model = await openPdfModel({
    bytes,
    fileName: 'scan.pdf',
    writable: true,
    isUntitled: true,
    fromRecovery: false,
    askPassword: async () => null,
    unlockProbe: pcUnlockProbe,
  })
  try {
    const texts: string[] = []
    for (let p = 1; p <= model.proxy.numPages; p++) {
      const page = await model.proxy.getPage(p)
      const content = await page.getTextContent()
      texts.push(
        content.items
          .map((item) => ('str' in item ? item.str : ''))
          .join(' ')
          .trim(),
      )
    }
    return texts
  } finally {
    await model.destroy()
  }
}

describe('V2 document scan PC parity', () => {
  const jpg1 = makeMinimalJpeg(1240, 1754)
  const jpg2 = makeMinimalJpeg(1754, 1240)
  const pages: ScanReviewPage[] = [
    { id: 'p1', pageId: 'page-001.jpg', width: 1240, height: 1754, rotation: 0, thumbBase64: '' },
    { id: 'p2', pageId: 'page-002.jpg', width: 1754, height: 1240, rotation: 90, thumbBase64: '' },
  ]
  const pageBytesMap: Record<string, Uint8Array> = {
    'page-001.jpg': jpg1,
    'page-002.jpg': jpg2,
  }
  const sampleOcr: Record<string, NormalizedOcrLine[]> = {
    'page-001.jpg': [
      {
        text: '이음오피스 문서 스캔',
        box: { x0: 0.1, y0: 0.82, x1: 0.65, y1: 0.88 },
        confidence: 0.96,
      },
      {
        text: 'Invoice 2026-12-02',
        box: { x0: 0.1, y0: 0.72, x1: 0.55, y1: 0.77 },
        confidence: 0.94,
      },
    ],
    'page-002.jpg': [
      {
        text: '결재 승인 확인',
        box: { x0: 0.15, y0: 0.6, x1: 0.6, y1: 0.68 },
        confidence: 0.91,
      },
    ],
  }

  beforeAll(() => {
    setEngineAssetLoader(async (asset) => new Uint8Array(readFileSync(assetPath(asset))))
    setSharedPdfEngine(createInThreadPdfEngine())
  })

  it('produces identical SHA-256 bytes to PC imagesToPdfBytes when OCR is off', async () => {
    const mobileOutcome = await buildScanOutput({
      baseName: '스캔 2026-12-02 14-00',
      format: 'pdf',
      ocrEnabled: false,
      pages,
      readPageBytes: async (p) => pageBytesMap[p.pageId]!,
      recognizePage: async () => [],
    })
    expect(mobileOutcome.ok).toBe(true)
    if (!mobileOutcome.ok) return

    const pcBytes = await imagesToPdfBytes([jpg1, jpg2], {
      paper: PAPER_POINTS.A4,
      marginPt: MARGIN_POINTS.none,
      orientation: 'auto',
      rotations: [0, 90],
    })
    expect(mobileOutcome.files).toHaveLength(1)
    expect(mobileOutcome.files[0]!.name).toBe('스캔 2026-12-02 14-00.pdf')
    expect(sha256(mobileOutcome.files[0]!.bytes)).toBe(sha256(pcBytes))
  })

  it('bakes invisible render-mode-3 Korean+English OCR layer matching PC applyTextInserts', async () => {
    const mobileOutcome = await buildScanOutput({
      baseName: 'scan-ocr',
      format: 'pdf',
      ocrEnabled: true,
      pages,
      readPageBytes: async (p) => pageBytesMap[p.pageId]!,
      recognizePage: async (p) => sampleOcr[p.pageId] ?? [],
    })
    expect(mobileOutcome.ok).toBe(true)
    if (!mobileOutcome.ok) return
    const mobilePdf = mobileOutcome.files[0]!.bytes

    // Compare against PC imagesToPdfBytes + buildScanOcrTextInserts + PC applyTextInserts directly.
    const pcBasePdf = await imagesToPdfBytes([jpg1, jpg2], {
      paper: PAPER_POINTS.A4,
      marginPt: MARGIN_POINTS.none,
      orientation: 'auto',
      rotations: [0, 90],
    })
    const placements = [
      computeA4ImagePlacement(readImageInfo(jpg1)!, 0),
      computeA4ImagePlacement(readImageInfo(jpg2)!, 90),
    ]
    const inserts = buildScanOcrTextInserts(
      placements,
      [0, 90],
      [sampleOcr['page-001.jpg']!, sampleOcr['page-002.jpg']!],
    )
    const { applyTextInserts } = await import('../../pdf/src/main/text-edit')
    const pcApplied = await applyTextInserts(pcBasePdf, inserts)
    expect(pcApplied.skipped).toEqual([])

    const mobilePages = await inspectWithPdfium(mobilePdf)
    const pcPages = await inspectWithPdfium(pcApplied.bytes)

    expect(mobilePages).toHaveLength(2)
    expect(pcPages).toHaveLength(2)
    for (let i = 0; i < 2; i++) {
      expect(mobilePages[i]!.renderModes.length).toBeGreaterThan(0)
      // Render mode 3 = FPDF_TEXTRENDERMODE_INVISIBLE
      expect(mobilePages[i]!.renderModes.every((mode) => mode === 3)).toBe(true)
      expect(mobilePages[i]!.renderModes).toEqual(pcPages[i]!.renderModes)
      expect(mobilePages[i]!.text).toBe(pcPages[i]!.text)
    }

    // Confirm PDF.js search text extraction matches on both pages.
    const pdfjsMobile = await extractPdfJsText(mobilePdf)
    const pdfjsPc = await extractPdfJsText(pcApplied.bytes)
    expect(pdfjsMobile).toEqual(pdfjsPc)
    expect(pdfjsMobile[0]).toContain('이음오피스')
    expect(pdfjsMobile[0]).toContain('Invoice 2026-12-02')
    expect(pdfjsMobile[1]).toContain('결재 승인 확인')
  })

  it('exports .txt and .md from OCR and refuses when no text is recognized', async () => {
    const txtOutcome = await buildScanOutput({
      baseName: 'notes',
      format: 'txt',
      ocrEnabled: true,
      pages,
      readPageBytes: async (p) => pageBytesMap[p.pageId]!,
      recognizePage: async (p) => sampleOcr[p.pageId] ?? [],
    })
    expect(txtOutcome.ok).toBe(true)
    if (txtOutcome.ok) {
      expect(txtOutcome.files[0]!.name).toBe('notes.txt')
      expect(txtOutcome.files[0]!.mime).toBe('text/plain')
      const content = new TextDecoder().decode(txtOutcome.files[0]!.bytes)
      expect(content).toContain('이음오피스 문서 스캔')
      expect(content).toContain('결재 승인 확인')
    }

    const mdOutcome = await buildScanOutput({
      baseName: 'notes',
      format: 'md',
      ocrEnabled: true,
      pages,
      readPageBytes: async (p) => pageBytesMap[p.pageId]!,
      recognizePage: async (p) => sampleOcr[p.pageId] ?? [],
    })
    expect(mdOutcome.ok).toBe(true)
    if (mdOutcome.ok) {
      expect(mdOutcome.files[0]!.name).toBe('notes.md')
      expect(mdOutcome.files[0]!.mime).toBe('text/markdown')
      const content = new TextDecoder().decode(mdOutcome.files[0]!.bytes)
      expect(content).toContain('## 1')
      expect(content).toContain('## 2')
    }

    const emptyOutcome = await buildScanOutput({
      baseName: 'blank',
      format: 'txt',
      ocrEnabled: true,
      pages,
      readPageBytes: async (p) => pageBytesMap[p.pageId]!,
      recognizePage: async () => [],
    })
    expect(emptyOutcome).toEqual({ ok: false, reason: 'no-text' })
  })

  it('exports per-page JPEG and zips multiple JPEGs cleanly', async () => {
    const jpegOutcome = await buildScanOutput({
      baseName: 'receipt',
      format: 'jpeg',
      ocrEnabled: false,
      pages,
      readPageBytes: async (p) => pageBytesMap[p.pageId]!,
      recognizePage: async () => [],
      rotateJpeg: async (bytes) => bytes,
    })
    expect(jpegOutcome.ok).toBe(true)
    if (!jpegOutcome.ok) return
    expect(jpegOutcome.files.map((f) => f.name)).toEqual(['receipt-01.jpg', 'receipt-02.jpg'])

    const zip = await zipScanFiles(jpegOutcome.files, 'receipt')
    expect(zip.name).toBe('receipt.zip')
    expect(zip.mime).toBe('application/zip')
    // ZIP local file header magic PK\x03\x04
    expect(zip.bytes[0]).toBe(0x50)
    expect(zip.bytes[1]).toBe(0x4b)
  })
})
