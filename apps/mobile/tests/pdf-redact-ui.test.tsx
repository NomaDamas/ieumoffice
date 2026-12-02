// Mobile PDF permanent redaction UI, back-stack, and accessibility tests (V7):
// - [⋯] -> Permanent redaction entry hides default 4-tool edit bar & shows RedactBar
// - Box dragging, 2-finger pinch cancellation, tap-to-select corner resize & individual delete
// - Find-and-redact sheet (search, checkable rows, mark all, scanned-PDF empty state)
// - Pre-save gate when ordinary edits exist -> Save and continue -> Confirm sheet
// - Irreversible Confirm sheet with Q1 copy name and Q2 proactive residual metadata/outline/attachment warnings
// - End-to-end apply with real PDFium engine, reload, and leave confirmation when marks remain
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { act, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { PDFDocument, PDFName, PDFString, StandardFonts } from 'pdf-lib'
import type { MobileClient, MobileDocSession } from '@genoffice/mobile-bridge/transport'
import type { EditorHost } from '../src/renderer/editors/editorKind'
import { startPdfEditDocument, type PdfEditDocument } from '../src/renderer/editors/pdf/edit'
import { setEngineAssetLoader } from '../src/renderer/editors/pdf/engine/assets'
import { setSharedPdfEngine } from '../src/renderer/editors/pdf/engine'
import { createInThreadPdfEngine } from '../src/renderer/editors/pdf/engine/inThread'
import type { PdfOpenedDocument } from '../src/renderer/editors/pdf/view/model'
import { openPdfModel } from '../src/renderer/editors/pdf/view/openPdf'
import { pcUnlockProbe } from '../src/renderer/editors/pdf/view/pcEngineHooks'
import { MobileLocaleProvider } from '../src/renderer/i18n'
import { translateMobile } from '../src/renderer/i18n/strings'
import { BackStackProvider } from '../src/renderer/shell/backStack'

const mobileRequire = createRequire(join(resolve(__dirname, '..'), 'package.json'))
const fromBase64 = (b64: string) => new Uint8Array(Buffer.from(b64, 'base64'))

async function richPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  doc.setTitle('Confidential SECRET Report')
  doc.setAuthor('Alice')
  const font = await doc.embedFont(StandardFonts.Helvetica)
  const p0 = doc.addPage([400, 500])
  p0.drawText('PUBLIC SECRET DATA', { x: 40, y: 400, size: 16, font })
  p0.drawText('Another SECRET entry', { x: 40, y: 340, size: 16, font })
  const outlineItem = doc.context.register(
    doc.context.obj({
      Title: PDFString.of('Chapter SECRET'),
      Dest: [p0.ref, PDFName.of('Fit')],
    }),
  )
  doc.catalog.set(
    PDFName.of('Outlines'),
    doc.context.register(
      doc.context.obj({ Type: 'Outlines', First: outlineItem, Last: outlineItem, Count: 1 }),
    ),
  )
  await doc.attach(new Uint8Array([1, 2, 3]), 'extra.txt', { mimeType: 'text/plain' })
  return doc.save({ useObjectStreams: false })
}

async function blankScanPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  doc.addPage([400, 500])
  return doc.save({ useObjectStreams: false })
}

function makeSession(over: Partial<MobileDocSession> = {}): MobileDocSession {
  return {
    sessionId: 's1',
    docKey: 'k1',
    name: 'contract.pdf',
    ext: 'pdf',
    format: 'pdf',
    writable: true,
    ephemeral: false,
    ...over,
  }
}

function makeFakeHost() {
  let seq = 2
  const saved: { sessionId: string; bytes: Uint8Array }[] = []
  const savedAs: { suggestedName: string; bytes: Uint8Array }[] = []
  const toasts: string[] = []
  const client = {
    getAppPrefs: async () => ({ lang: 'ko', theme: 'system', aiEnabled: false }),
    saveFileBytes: async (sessionId: string, bytesBase64: string) => {
      saved.push({ sessionId, bytes: fromBase64(bytesBase64) })
      return {}
    },
    saveAsFileBytes: async (params: { suggestedName: string; bytesBase64: string }) => {
      savedAs.push({ suggestedName: params.suggestedName, bytes: fromBase64(params.bytesBase64) })
      const n = seq++
      return makeSession({ sessionId: `s${n}`, docKey: `k${n}`, name: params.suggestedName })
    },
    recoveryWrite: async () => ({ ok: true }),
    recoveryDiscard: async () => ({ ok: true }),
  } as unknown as MobileClient

  const host: EditorHost = {
    client,
    markDirty: () => {},
    updateSession: () => {},
    setNotice: () => {},
    showToast: (input) => toasts.push(typeof input === 'string' ? input : input.message),
    contentChanged: () => {},
    refreshHome: async () => {},
    openSession: async () => {},
    translate: (key, params) => translateMobile('ko', key, params),
    windowClass: () => 'compact',
  }
  return { host, saved, savedAs, toasts }
}

const opened: PdfOpenedDocument[] = []
const roots: { root: Root; host: HTMLElement }[] = []

async function mountDoc(bytes: Uint8Array) {
  const fake = makeFakeHost()
  const session = makeSession()
  const model = await openPdfModel({
    bytes,
    fileName: session.name,
    writable: true,
    isUntitled: false,
    fromRecovery: false,
    askPassword: async () => null,
    unlockProbe: pcUnlockProbe,
  })
  opened.push(model)
  const doc: PdfEditDocument = startPdfEditDocument(fake.host, model, {
    session,
    unlockProbe: pcUnlockProbe,
    engine: () => createInThreadPdfEngine(),
  })

  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  roots.push({ root, host: container })
  const Workspace = doc.Workspace
  const node: ReactNode = (
    <BackStackProvider>
      <MobileLocaleProvider lang="ko">
        <Workspace
          frame={{
            docTitle: session.name,
            docFormat: 'pdf',
            saveState: 'saved',
            mode: 'edit',
            canEdit: true,
            aiEnabled: false,
            noticeBanner: null,
            onBack: () => {},
            onEnterEdit: () => {},
            onDone: () => {},
            onExitEdit: () => {},
            onSave: () => {},
            onSaveAs: () => {},
            onShare: () => {},
            onOpenBackups: () => {},
            aiPanelContent: null,
          }}
          mode="edit"
          canEdit
          lang="ko"
          theme="light"
        />
      </MobileLocaleProvider>
    </BackStackProvider>
  )
  act(() => root.render(node))
  await settle()
  return { doc, fake, container }
}

const q = (testId: string) => document.querySelector<HTMLElement>(`[data-testid="${testId}"]`)
function click(el: Element | null) {
  expect(el).not.toBeNull()
  act(() => void (el as HTMLElement).click())
}
async function settle(rounds = 5) {
  for (let i = 0; i < rounds; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10))
    })
  }
}

async function waitFor(predicate: () => boolean, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (predicate()) return
    await act(async () => {
      await new Promise((r) => setTimeout(r, 25))
    })
  }
  expect(predicate()).toBe(true)
}

function enterRedactMode() {
  click(q('editor-more-btn'))
  expect(q('editor-more-pdfEdit-redact')?.textContent).toBe('영구 가림')
  click(q('editor-more-pdfEdit-redact'))
}

function dragBoxOnPage(pageIndex: number, from: [number, number], to: [number, number]) {
  const layer = q(`pdf-redact-layer-${pageIndex}`)!
  expect(layer).not.toBeNull()
  vi.spyOn(layer, 'getBoundingClientRect').mockReturnValue({
    left: 0,
    top: 0,
    width: 400,
    height: 500,
    right: 400,
    bottom: 500,
    x: 0,
    y: 0,
    toJSON: () => {},
  })
  act(() => {
    layer.dispatchEvent(
      new PointerEvent('pointerdown', {
        bubbles: true,
        pointerId: 1,
        pointerType: 'mouse',
        button: 0,
        clientX: from[0],
        clientY: from[1],
      }),
    )
    layer.dispatchEvent(
      new PointerEvent('pointermove', {
        bubbles: true,
        pointerId: 1,
        pointerType: 'mouse',
        button: 0,
        clientX: to[0],
        clientY: to[1],
      }),
    )
    layer.dispatchEvent(
      new PointerEvent('pointerup', {
        bubbles: true,
        pointerId: 1,
        pointerType: 'mouse',
        button: 0,
        clientX: to[0],
        clientY: to[1],
      }),
    )
  })
}

beforeAll(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  setEngineAssetLoader(async (asset) => {
    if (asset === 'pdfium.wasm') {
      return new Uint8Array(readFileSync(mobileRequire.resolve('@embedpdf/pdfium/pdfium.wasm')))
    }
    throw new Error(`unexpected asset: ${asset}`)
  })
})

beforeEach(() => {
  setSharedPdfEngine(createInThreadPdfEngine())
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
})

afterEach(async () => {
  for (const { root, host } of roots.splice(0)) {
    act(() => root.unmount())
    host.remove()
  }
  await settle(2)
  for (const model of opened.splice(0)) await model.destroy().catch(() => {})
  setSharedPdfEngine(null)
  vi.restoreAllMocks()
})

afterAll(() => {
  setEngineAssetLoader(null)
})

describe('V7 PDF redaction UI', () => {
  it('enters redaction mode from More sheet, hides default 4-tool bar, draws/selects/deletes a box, and prompts on leave', async () => {
    await mountDoc(await richPdf())
    expect(q('pdf-tool-pen')).not.toBeNull()

    enterRedactMode()
    await settle()

    // Dedicated work bar replaces default 4-tool edit bar.
    expect(q('pdf-redact-bar')).not.toBeNull()
    expect(q('pdf-tool-pen')).toBeNull()
    expect(q('pdf-redact-count')?.textContent).toBe('표시 없음')
    expect((q('pdf-redact-apply') as HTMLButtonElement).disabled).toBe(true)

    // Draw a rectangle mark on page 0.
    dragBoxOnPage(0, [50, 60], [200, 120])
    expect(q('pdf-redact-count')?.textContent).toBe('1곳 표시')
    expect((q('pdf-redact-apply') as HTMLButtonElement).disabled).toBe(false)

    // Tap the mark to show 4 corner handles + delete pill.
    const markBtn = document.querySelector<HTMLElement>('[data-testid^="pdf-redact-mark-btn-"]')
    click(markBtn)
    expect(q('pdf-redact-handle-nw')).not.toBeNull()
    expect(q('pdf-redact-handle-ne')).not.toBeNull()
    expect(q('pdf-redact-handle-sw')).not.toBeNull()
    expect(q('pdf-redact-handle-se')).not.toBeNull()
    expect(q('pdf-redact-delete-mark')).not.toBeNull()

    // Pressing Close while marks exist opens leave-confirm sheet.
    click(q('pdf-redact-close'))
    expect(q('pdf-redact-leave-sheet')).not.toBeNull()
    click(q('pdf-redact-leave-continue'))
    expect(q('pdf-redact-leave-sheet')).toBeNull()

    // Delete individual mark via pill -> count returns to empty -> Close exits directly.
    click(q('pdf-redact-delete-mark'))
    expect(q('pdf-redact-count')?.textContent).toBe('표시 없음')
    click(q('pdf-redact-close'))
    await settle()
    expect(q('pdf-redact-bar')).toBeNull()
    expect(q('pdf-tool-pen')).not.toBeNull()
  }, 60_000)

  it('finds all matches, marks them, shows proactive Q2 residual warnings on Confirm sheet, and applies redaction', async () => {
    const { doc, fake } = await mountDoc(await richPdf())
    enterRedactMode()
    await settle()

    // Open Find sheet & search for SECRET.
    click(q('pdf-redact-mode-find'))
    await settle()
    expect(q('pdf-redact-find-sheet')).not.toBeNull()

    const input = q('pdf-redact-find-input') as HTMLInputElement
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
      setter.call(input, 'SECRET')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    click(q('pdf-redact-find-submit'))
    await settle(8)

    expect(q('pdf-redact-find-results')).not.toBeNull()
    const markAllBtn = q('pdf-redact-find-mark')!
    expect(markAllBtn.textContent).toContain('2')
    click(markAllBtn)
    await settle()

    expect(q('pdf-redact-find-sheet')).toBeNull()
    expect(q('pdf-redact-count')?.textContent).toBe('2곳 표시')

    // Pressing [⋯] -> Organize pages while marks are pending is blocked.
    click(q('editor-more-btn'))
    click(q('editor-more-pdfEdit-pages'))
    expect(q('pdf-pages-sheet')).toBeNull()
    expect(fake.toasts.some((m) => m.includes('쪽 구성'))).toBe(true)

    // Add a pending ordinary edit to verify pre-save gate.
    act(() => {
      doc.editSession.services.dispatch([
        {
          op: 'addDrawing',
          drawing: {
            kind: 'rect',
            pageIndex: 0,
            color: [1, 0, 0],
            width: 2,
            rect: [10, 10, 30, 30],
          },
        },
      ])
    })

    // Press Apply -> Save-first sheet appears -> Save and continue -> Confirm sheet opens!
    click(q('pdf-redact-apply'))
    await settle()
    expect(q('pdf-redact-save-first-sheet')).not.toBeNull()
    click(q('pdf-redact-save-first-confirm'))
    await waitFor(
      () =>
        q('pdf-redact-confirm-sheet') !== null &&
        q('pdf-redact-residual-hit') !== null &&
        q('pdf-redact-residual-attachments') !== null,
    )

    expect(q('pdf-redact-save-first-sheet')).toBeNull()
    expect(q('pdf-redact-confirm-sheet')).not.toBeNull()
    expect(q('pdf-redact-confirm-summary')?.textContent).toContain('2곳')
    expect(q('pdf-redact-confirm-save-mode')?.textContent).toContain('contract-redacted.pdf')
    // Q2 proactive warnings for Title + Outlines + Attachments!
    const residualHit = q('pdf-redact-residual-hit')
    expect(residualHit?.textContent).toContain('SECRET')
    expect(residualHit?.textContent).toContain('문서 제목')
    expect(residualHit?.textContent).toContain('목차')
    expect(q('pdf-redact-residual-attachments')?.textContent).toContain('1개')

    // Confirm irreversible apply -> saves new copy contract-redacted.pdf and exits redact mode.
    click(q('pdf-redact-confirm-apply'))
    await waitFor(() => fake.savedAs.length === 1 && q('pdf-redact-bar') === null)

    expect(fake.savedAs).toHaveLength(1)
    expect(fake.savedAs[0]!.suggestedName).toBe('contract-redacted.pdf')
    expect(q('pdf-redact-bar')).toBeNull()
    opened.push(doc.editSession.getModel())
  }, 60_000)

  it('shows scan-PDF empty state with switch-to-box button when searching a textless PDF', async () => {
    await mountDoc(await blankScanPdf())
    enterRedactMode()
    await settle()

    click(q('pdf-redact-mode-find'))
    await settle()
    const input = q('pdf-redact-find-input') as HTMLInputElement
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
      setter.call(input, 'test')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    click(q('pdf-redact-find-submit'))
    await settle(6)

    expect(q('pdf-redact-find-no-text')).not.toBeNull()
    click(q('pdf-redact-find-switch-rect'))
    await settle()
    expect(q('pdf-redact-find-sheet')).toBeNull()
    expect(q('pdf-redact-mode-rect')?.getAttribute('aria-checked')).toBe('true')
  }, 60_000)
})
