import { act } from 'react'
import { createRoot } from 'react-dom/client'
import {
  MobileCommandError,
  type MobileClient,
  type MobileDocSession,
} from '@genoffice/mobile-bridge/transport'
import { expect, it, vi } from 'vitest'
import { buildDocx } from '../../../packages/docx-engine/tests/helpers/build-docx'
import { createDocxEditorKind, type DocxParts } from '../src/renderer/editors/docx/docxKind'
import { documentOpenErrorKey } from '../src/renderer/editors/docx/read/errors'
import { parseDocxForRead } from '../src/renderer/editors/docx/read/parse'
import { DOCX_READ_MAX_BYTES } from '../src/renderer/editors/docx/read/limits'
import { DOCX_EDIT_MAX_BYTES } from '../src/renderer/editors/docx/save'
import type { DocxEditorHandle } from '../src/renderer/editors/docx/contract'
import type { EditorFrameProps, EditorHost } from '../src/renderer/editors/editorKind'
import { findEditorKind, openableExtensions } from '../src/renderer/editors/registry'
import { MobileLocaleProvider, translateMobile } from '../src/renderer/i18n'
import { BackStackProvider } from '../src/renderer/shell/backStack'

const session: MobileDocSession = {
  sessionId: 'word',
  docKey: 'word-key',
  name: 'word.docx',
  ext: 'docx',
  format: 'docx',
  writable: true,
  ephemeral: false,
}

function parts() {
  const handle = {
    onChange: () => () => {},
    isDirty: () => true,
    getSaveInput: () => ({ model: 'draft' }),
    destroy: vi.fn(),
    setEditable: vi.fn(),
    markSaved: vi.fn(),
  } as unknown as DocxEditorHandle
  return {
    handle,
    mount: vi.fn(async (options: { container: HTMLElement }) => {
      options.container.textContent = 'Editing surface'
      return handle
    }),
    save: {
      checkEditable: vi.fn(async () => ({ editable: true })),
      buildBytes: vi.fn(async () => new Uint8Array([1, 2, 3])),
      verify: vi.fn(async () => {}),
    },
    buildRecovery: vi.fn(async () => new Uint8Array([4, 5, 6])),
    Toolbar: () => <div data-testid="word-fake-toolbar" />,
  }
}

const request = {
  session,
  isUntitled: false,
  client: {
    readFileBytes: async () => ({ bytesBase64: 'AQID' }),
    saveFileBytes: vi.fn(async () => ({ ok: true })),
    recoveryWrite: vi.fn(async () => ({ ok: true })),
  } as unknown as MobileClient,
}

const host: EditorHost = {
  client: request.client,
  markDirty: vi.fn(),
  updateSession: vi.fn(),
  setNotice: vi.fn(),
  showToast: vi.fn(),
  contentChanged: vi.fn(),
  refreshHome: vi.fn(async () => {}),
  openSession: vi.fn(async () => {}),
  translate: (key, params) => translateMobile('en', key, params),
  windowClass: () => 'compact',
}

it('registers DOCX for open and settings without creation or AI and maps legacy DOC errors', () => {
  const kind = findEditorKind('docx')!
  expect(openableExtensions()).toContain('docx')
  expect(openableExtensions()).not.toContain('doc')
  expect(kind.labelKey).toBe('docxReadKindLabel')
  expect(kind.createFormats).toBeUndefined()
  expect(kind.hasAi).toBe(false)
  expect(DOCX_READ_MAX_BYTES).toBe(DOCX_EDIT_MAX_BYTES)
  expect(
    documentOpenErrorKey(
      new MobileCommandError({ code: 'INVALID_ARGUMENT', messageKey: 'mobile.format.legacyDoc' }),
    ),
  ).toBe('docxReadLegacy')
})

it.each(['mount', 'save', 'Toolbar'] as const)(
  'keeps view-only when the %s slot is missing',
  async (missing) => {
    const ready = parts()
    const slots = { ...ready, [missing]: null }
    const kind = createDocxEditorKind({
      loadParts: async () => slots,
      parse: () => ({ result: Promise.resolve(null), dispose: vi.fn() }),
    })
    const doc = (await kind.open(request)).start(host)
    try {
      expect(doc.editable).toBe(false)
      expect(ready.mount).not.toHaveBeenCalled()
    } finally {
      doc.dispose?.()
    }
  },
)

it('opens in view mode, mounts the editable surface and saves only verified bytes', async () => {
  const slots = parts()
  let allowEditing = () => {}
  const pendingDecision = new Promise<{ editable: boolean }>((resolve) => {
    allowEditing = () => resolve({ editable: true })
  })
  slots.save.checkEditable.mockReturnValueOnce(pendingDecision)
  const parsed = await parseDocxForRead(
    await buildDocx({ bodyXml: '<w:p><w:r><w:t>Reading surface</w:t></w:r></w:p>' }),
  )
  const cancel = vi.fn()
  const kind = createDocxEditorKind({
    loadParts: async () => slots satisfies DocxParts,
    parse: () => ({ result: Promise.resolve({ parsed }), dispose: cancel }),
  })
  const opened = await kind.open(request)
  expect(opened.noticeKey).toBe('docxReadLayout')
  const doc = opened.start(host)
  const Workspace = doc.Workspace
  const container = document.body.appendChild(document.createElement('div'))
  const root = createRoot(container)
  const render = async (mode: 'view' | 'edit') => {
    const frame: EditorFrameProps = {
      docTitle: session.name,
      docFormat: 'docx',
      saveState: 'saved',
      mode,
      canEdit: doc.editable === true,
      aiEnabled: false,
      aiPanelContent: null,
      onBack: vi.fn(),
      onEnterEdit: vi.fn(),
      onDone: vi.fn(),
      onExitEdit: vi.fn(),
      onSave: vi.fn(),
      onShare: vi.fn(),
      onOpenBackups: vi.fn(),
    }
    await act(async () => {
      root.render(
        <MobileLocaleProvider lang="en">
          <BackStackProvider>
            <Workspace frame={frame} mode={mode} canEdit={frame.canEdit} lang="en" theme="light" />
          </BackStackProvider>
        </MobileLocaleProvider>,
      )
    })
  }
  const wait = (check: () => void) =>
    vi.waitFor(async () => {
      await act(async () => {})
      check()
    })
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  try {
    await render('view')
    await wait(() => expect(container.textContent).toContain('Reading surface'))
    expect(container.querySelector('[data-testid="editor-mode-toggle"]')).toBeNull()
    expect(slots.mount).not.toHaveBeenCalled()
    expect(slots.save.checkEditable).toHaveBeenCalledWith(new Uint8Array([1, 2, 3]), parsed)
    await act(async () => allowEditing())
    await wait(() =>
      expect(container.querySelector('[data-testid="editor-mode-toggle"]')).not.toBeNull(),
    )
    await render('edit')
    await wait(() =>
      expect(container.querySelector('[data-testid="word-fake-toolbar"]')).not.toBeNull(),
    )
    expect(container.querySelector('[data-testid="phone-quick-toolbar"]')).toBeNull()
    expect(slots.handle.setEditable).toHaveBeenCalledWith(true)
    const state = {
      session,
      isUntitled: false,
      dirty: true,
      encrypted: false,
      distribution: false,
      trackingDropped: false,
    }
    await doc.writeRecovery?.(state)
    expect(slots.buildRecovery).toHaveBeenCalledWith({ model: 'draft' }, new Uint8Array([1, 2, 3]))
    expect(slots.save.buildBytes).not.toHaveBeenCalled()
    expect(request.client.recoveryWrite).toHaveBeenCalledWith({
      docKey: 'word-key',
      format: 'docx',
      title: 'word.docx',
      bytesBase64: 'BAUG',
    })
    slots.save.verify.mockRejectedValueOnce(new Error('invalid output'))
    await expect(doc.save?.(state, false)).rejects.toThrow('invalid output')
    expect(request.client.saveFileBytes).not.toHaveBeenCalled()
    await expect(doc.save?.(state, false)).resolves.toBe(true)
    expect(request.client.saveFileBytes).toHaveBeenCalledWith('word', 'AQID')
    await render('view')
    expect(container.textContent).toContain('Editing surface')
    expect(slots.handle.setEditable).toHaveBeenLastCalledWith(false)
  } finally {
    await act(async () => root.unmount())
    doc.dispose?.()
    container.remove()
    vi.unstubAllGlobals()
  }
  expect(cancel).toHaveBeenCalledOnce()
  expect(slots.handle.destroy).toHaveBeenCalledOnce()
}, 120_000)
