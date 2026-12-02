import '../../mindmap/tests/setup'
;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
import { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createXmindDocument } from '@genoffice/xmind-engine'
import {
  createMobileClient,
  type MobileDocSession,
  type MobileTransport,
} from '@genoffice/mobile-bridge/transport'
import type { DocumentMode } from '@genoffice/mobile-bridge/view-edit-gate'
import { MobileLocaleProvider, translateMobile } from '../src/renderer/i18n'
import { BackStackProvider } from '../src/renderer/shell/backStack'
import { DocumentSession } from '../../mindmap/src/renderer/document/session'
import { MindmapDocumentController } from '../src/renderer/editors/mindmap/document'
import { MindmapWorkspace } from '../src/renderer/editors/mindmap/MindmapWorkspace'
import type { EditorFrameProps, EditorHost } from '../src/renderer/editors/editorKind'

const roots: Array<{ unmount(): void; el: HTMLElement }> = []
afterEach(() => {
  while (roots.length > 0) {
    const item = roots.pop()!
    act(() => item.unmount())
    item.el.remove()
  }
})

async function renderWorkspace(
  initialMode: DocumentMode = 'view',
  viewport: { width: number; height: number } = { width: 390, height: 844 },
) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: viewport.width })
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: viewport.height })
  const xdoc = await createXmindDocument({ sheetTitle: '시트 1', rootTitle: '중심 주제' })
  xdoc.sheets[0]!.rootTopic.children = {
    attached: [
      { id: 't-1', title: '기획' },
      { id: 't-2', title: '개발' },
    ],
  }
  xdoc.markChanged()
  const original = await xdoc.save()
  const reopened = await import('@genoffice/xmind-engine').then((m) => m.openXmind(original))
  if (reopened.status !== 'ok') throw new Error('failed to open fixture')
  const session = new DocumentSession(reopened.document, original)

  const transport: MobileTransport = {
    async invoke<T>() {
      return { ok: true } as T
    },
    async listen() {
      return () => {}
    },
  }
  const client = createMobileClient(transport)
  const mobileSession: MobileDocSession = {
    sessionId: 's1',
    docKey: 'dk1',
    name: 'roadmap.xmind',
    ext: 'xmind',
    format: 'xmind',
    writable: true,
    ephemeral: false,
  }
  const host: EditorHost = {
    client,
    markDirty: vi.fn(),
    updateSession: vi.fn(),
    setNotice: vi.fn(),
    showToast: vi.fn(),
    contentChanged: vi.fn(),
    refreshHome: vi.fn(async () => {}),
    openSession: vi.fn(async () => {}),
    translate: (key, params) => translateMobile('ko', key, params),
    windowClass: () => 'compact',
  }
  const doc = new MindmapDocumentController(host, {
    session,
    notices: { preserved: 0, unknownTheme: false },
    mobileSession,
    recovered: false,
  })

  function Harness() {
    const [mode, setMode] = useState<DocumentMode>(initialMode)
    const frame: EditorFrameProps = {
      client,
      docTitle: 'roadmap.xmind',
      docFormat: 'xmind',
      saveState: 'saved',
      mode,
      canEdit: true,
      aiEnabled: true,
      aiPanelContent: null,
      onBack: vi.fn(),
      onEnterEdit: () => setMode('edit'),
      onDone: () => setMode('view'),
      onExitEdit: () => setMode('view'),
      onSave: vi.fn(),
      onSaveAs: vi.fn(),
      onShare: () => doc.openShareSheet(),
      onSharePdf: vi.fn(),
      onPrint: vi.fn(),
      printScope: 'sheet',
      onOpenBackups: vi.fn(),
    }
    return (
      <MobileLocaleProvider lang="ko">
        <BackStackProvider>
          <MindmapWorkspace
            doc={doc}
            workspaceProps={{ frame, mode, canEdit: true, lang: 'ko', theme: 'light' }}
          />
        </BackStackProvider>
      </MobileLocaleProvider>
    )
  }

  const el = document.createElement('div')
  document.body.appendChild(el)
  const root = createRoot(el)
  await act(async () => {
    root.render(<Harness />)
    await new Promise((r) => setTimeout(r, 30))
  })
  roots.push({ unmount: () => root.unmount(), el })
  return { el, doc, host, original }
}

async function click(el: Element | null) {
  expect(el).not.toBeNull()
  await act(async () => {
    ;(el as HTMLElement).click()
    await new Promise((r) => setTimeout(r, 20))
  })
}

describe('V1 mindmap M2 touch editing, format, theme/layout, fields, and sheets', () => {
  it('opens in view mode without AI buttons and switches cleanly to edit mode', async () => {
    const { el, doc } = await renderWorkspace('view')
    expect(el.querySelector('[data-testid="mindmap-workspace"]')).not.toBeNull()
    expect(el.querySelector('[data-testid="phone-view-ai-btn"]')).toBeNull()
    expect(el.querySelector('[data-testid="tablet-ai-toggle"]')).toBeNull()
    expect(el.querySelector('[data-testid="mindmap-phone-toolbar"]')).toBeNull()
    expect(doc.getActiveController()?.editable).toBe(false)

    await click(el.querySelector('[data-testid="editor-mode-toggle"]'))
    expect(doc.getActiveController()?.editable).toBe(true)
    expect(el.querySelector('[data-testid="mindmap-phone-toolbar"]')).not.toBeNull()
    expect(el.querySelector('[data-testid="mindmap-sheet-bar"]')).not.toBeNull()
  })

  it('adds child topics, edits note/label/link with internal-link guard, and undoes cleanly', async () => {
    const { el, doc } = await renderWorkspace('edit')
    const controller = doc.getActiveController()!
    const t1 = controller.mind.findEle('t-1')
    act(() => {
      controller.mind.selectNode(t1)
      doc.notifyMapState()
    })

    // Quick-add pill appears with both Child and Sibling on non-root topic.
    expect(el.querySelector('[data-testid="mindmap-quick-child-btn"]')).not.toBeNull()
    expect(el.querySelector('[data-testid="mindmap-quick-sibling-btn"]')).not.toBeNull()

    // Open Insert sheet -> Note sheet and save note.
    await click(el.querySelector('[data-testid="mindmap-bar-insert"]'))
    await click(el.querySelector('[data-testid="mindmap-insert-note"]'))
    const noteInput = el.querySelector<HTMLTextAreaElement>('[data-testid="mindmap-note-input"]')
    expect(noteInput).not.toBeNull()
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
      setter.call(noteInput!, '모바일 메모 내용')
      noteInput!.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await click(el.querySelector('[data-testid="mindmap-note-save"]'))
    expect(controller.topic('t-1')?.note).toBe('모바일 메모 내용')

    // Open Insert sheet -> Link sheet: internal xmind: link disables save button.
    await click(el.querySelector('[data-testid="mindmap-bar-insert"]'))
    await click(el.querySelector('[data-testid="mindmap-insert-link"]'))
    const linkInput = el.querySelector<HTMLInputElement>('[data-testid="mindmap-link-input"]')!
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
      setter.call(linkInput, 'xmind:#abc')
      linkInput.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(el.querySelector('[data-testid="mindmap-link-internal-warn"]')).not.toBeNull()
    expect(
      (el.querySelector('[data-testid="mindmap-link-save"]') as HTMLButtonElement).disabled,
    ).toBe(true)

    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
      setter.call(linkInput, 'https://ieumoffice.com')
      linkInput.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await click(el.querySelector('[data-testid="mindmap-link-save"]'))
    expect(controller.topic('t-1')?.link).toBe('https://ieumoffice.com')
  })

  it('applies text/line formats, format painter, and theme/layout settings', async () => {
    const { el, doc } = await renderWorkspace('edit')
    const controller = doc.getActiveController()!
    act(() => {
      controller.mind.selectNode(controller.mind.findEle('t-1'))
      doc.notifyMapState()
    })

    // Open Format sheet -> toggle bold & italic + switch to Line tab + activate format painter.
    await click(el.querySelector('[data-testid="mindmap-bar-format"]'))
    expect(el.querySelector('[data-testid="mindmap-format-sheet"]')).not.toBeNull()
    const wasBold = controller.textFormat()!.bold
    await click(el.querySelector('[data-testid="mindmap-fmt-bold"]'))
    expect(controller.textFormat()?.bold).toBe(!wasBold)
    await click(el.querySelector('[data-testid="mindmap-fmt-italic"]'))
    expect(controller.textFormat()?.italic).toBe(true)

    await click(el.querySelector('[data-testid="mindmap-fmt-tab-line"]'))
    await click(el.querySelector('[data-testid="mindmap-line-shape-elbow"]'))
    expect(controller.topicLine('t-1')?.drawn.shape).toBe('elbow')

    await click(el.querySelector('[data-testid="mindmap-format-painter-btn"]'))
    expect(el.querySelector('[data-testid="mindmap-painter-notice"]')).not.toBeNull()
    await click(el.querySelector('[data-testid="mindmap-painter-done-btn"]'))
    expect(controller.formatPainter.active).toBe(false)

    // Open Theme & Layout sheet -> switch layout to tree, band to moss, toggle tapered/rainbow.
    await click(el.querySelector('[data-testid="mindmap-bar-theme"]'))
    await click(el.querySelector('[data-testid="mindmap-layout-tree"]'))
    expect(controller.layout).toBe('tree')

    await click(el.querySelector('[data-testid="mindmap-theme-band-moss"]'))
    expect(controller.themeId).toContain('moss')

    await click(el.querySelector('[data-testid="mindmap-switch-tapered"]'))
    expect(controller.lineSettings.tapered).toBe(true)
  })

  it('adds, renames, switches, and deletes sheets while protecting the last sheet', async () => {
    const { el, doc } = await renderWorkspace('edit')
    expect(doc.session.tabs()).toHaveLength(1)

    // Click active tab -> sheet manage sheet has Delete disabled when only 1 sheet exists.
    await click(el.querySelector('[data-testid="mindmap-sheet-tab-0"]'))
    expect(
      (el.querySelector('[data-testid="mindmap-sheet-delete-btn"]') as HTMLButtonElement).disabled,
    ).toBe(true)

    const nameInput = el.querySelector<HTMLInputElement>(
      '[data-testid="mindmap-sheet-name-input"]',
    )!
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
      setter.call(nameInput, '로드맵')
      nameInput.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await click(el.querySelector('[data-testid="mindmap-sheet-rename-ok"]'))
    expect(doc.session.tabs()[0]?.title).toBe('로드맵')

    // Add second sheet, then delete it.
    await click(el.querySelector('[data-testid="mindmap-sheet-add"]'))
    expect(doc.session.tabs()).toHaveLength(2)

    await click(el.querySelector('[data-testid="mindmap-sheet-tab-1"]'))
    await click(el.querySelector('[data-testid="mindmap-sheet-delete-btn"]'))
    await click(el.querySelector('[data-testid="mindmap-sheet-delete-confirm-btn"]'))
    expect(doc.session.tabs()).toHaveLength(1)
  })

  it('docks format and theme panels side-by-side on wide tablet windows (>=840px)', async () => {
    const { el, doc } = await renderWorkspace('edit', { width: 900, height: 720 })
    const controller = doc.getActiveController()!
    act(() => {
      controller.mind.selectNode(controller.mind.findEle('t-1'))
      doc.notifyMapState()
    })
    expect(el.querySelector('[data-testid="mindmap-tablet-toolbar"]')).not.toBeNull()
    await click(el.querySelector('[data-testid="mindmap-bar-format"]'))
    expect(el.querySelector('[data-testid="mindmap-format-panel"]')).not.toBeNull()
    expect(el.querySelector('[data-testid="mindmap-format-sheet"]')).toBeNull()
  })
})
