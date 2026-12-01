// The page editor's frame may load anew under the app: the studio is then empty. Nothing of that
// may be saved, shared or kept as a recovery copy, and the document comes back in a new frame.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MobileClient, MobileDocSession } from '@genoffice/mobile-bridge/transport'

interface Studio {
  frame: HTMLIFrameElement
  /** What the page editor holds; null is the empty document of a studio that just started. */
  holds: string | null
}
const EMPTY = 'EMPTY'
const studios = vi.hoisted(() => ({
  all: [] as Array<{ frame: HTMLIFrameElement; holds: string | null }>,
  /** Runs while the studio exports. */
  duringExport: null as (() => void) | null,
  /** Holds back loading a document into a studio. */
  beforeLoad: null as Promise<void> | null,
}))

vi.mock('@rhwp/editor', () => ({
  createStudio: vi.fn(async (container: HTMLElement) => {
    const frame = document.createElement('iframe')
    container.appendChild(frame)
    const studio = { frame, holds: null as string | null }
    studios.all.push(studio)
    const text = async () => {
      const run = studios.duringExport
      studios.duringExport = null
      run?.()
      return new TextEncoder().encode(studio.holds ?? 'EMPTY')
    }
    return {
      element: frame,
      chrome: { set: async () => {} },
      commands: {
        execute: async () => {},
        context: async () => ({ passwordProtected: false }),
      },
      plugins: { load: async () => {}, invoke: async () => null },
      loadFile: async (bytes: Uint8Array) => {
        await studios.beforeLoad
        studio.holds = new TextDecoder().decode(bytes)
      },
      exportHwp: text,
      exportHwpx: text,
      exportHwpVerify: async () => ({ pageCountBefore: 1, pageCountAfter: 1, recovered: true }),
      notifySaved: async () => {},
      destroy: () => frame.remove(),
    }
  }),
}))
vi.mock('../src/renderer/assets/fonts', () => ({ registerMobileKoreanFonts: async () => {} }))
vi.mock('../src/renderer/editors/rhwpEngine', () => ({
  openFlowDocument: async () => ({ free: () => {} }),
  releaseRhwpEngine: () => {},
}))

import type { EditorDocument } from '../src/renderer/editors/editorKind'
import { hwpEditorKind } from '../src/renderer/editors/hwpKind'
import { MobileLocaleProvider } from '../src/renderer/i18n'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let host: HTMLDivElement
let root: Root
const b64 = (text: string) => btoa(text)
const last = (): Studio => studios.all[studios.all.length - 1]
const settle = () =>
  act(async () => {
    for (let i = 0; i < 15; i++) await new Promise((r) => setTimeout(r, 0))
  })

/** The frame of the newest studio loads another document. `holds` is empty from then on. */
function reload({ event = true } = {}) {
  const studio = last()
  const spare = document.createElement('iframe')
  document.body.appendChild(spare)
  const doc = spare.contentDocument!
  spare.remove()
  Object.defineProperty(studio.frame, 'contentDocument', { value: doc, configurable: true })
  studio.holds = null
  if (event) act(() => void studio.frame.dispatchEvent(new Event('load')))
}

const session: MobileDocSession = {
  sessionId: 's',
  docKey: 'k',
  name: 'sample.hwpx',
  ext: 'hwpx',
  format: 'hwpx',
  writable: true,
  ephemeral: false,
}

async function open(options: { untitled?: boolean; recovery?: string } = {}) {
  const files = { disk: 'DISK', recovery: null as string | null }
  /** Everything that left the app. */
  const out: string[] = []
  const client = {
    readFileBytes: vi.fn(async () => ({ bytesBase64: b64(files.disk) })),
    hwpNewTabs: async () => [],
    saveFileBytes: vi.fn(async (_id: string, bytes: string) => {
      files.disk = atob(bytes)
      out.push(`save ${files.disk}`)
      return {}
    }),
    saveAsFileBytes: vi.fn(async (params: { bytesBase64: string }) => {
      files.disk = atob(params.bytesBase64)
      out.push(`saveAs ${files.disk}`)
      return session
    }),
    shareFile: vi.fn(async (params: { bytesBase64?: string }) => {
      out.push(`share ${atob(params.bytesBase64 ?? '')}`)
      return { ok: true }
    }),
    recoveryWrite: vi.fn(async (params: { bytesBase64: string }) => {
      files.recovery = atob(params.bytesBase64)
      out.push(`recovery ${files.recovery}`)
      return { ok: true }
    }),
    recoveryRead: vi.fn(async () => b64(files.recovery ?? '')),
    recoveryDiscard: vi.fn(async () => {
      files.recovery = null
      return { ok: true }
    }),
  }
  const opened = await hwpEditorKind.open({
    session,
    client: client as unknown as MobileClient,
    isUntitled: options.untitled ?? false,
    recoveryBytesBase64: options.recovery === undefined ? undefined : b64(options.recovery),
  })
  const marks: boolean[] = []
  const notices: Array<string | null> = []
  const toasts: string[] = []
  const noop = () => {}
  const doc: EditorDocument = opened.start({
    client: client as unknown as MobileClient,
    markDirty: (dirty) => void marks.push(dirty),
    updateSession: noop,
    setNotice: (text) => void notices.push(text),
    showToast: (input) => void toasts.push(typeof input === 'string' ? input : input.message),
    contentChanged: noop,
    refreshHome: async () => {},
    openSession: async () => {},
    translate: (name) => name,
    windowClass: () => 'compact',
  })
  const Workspace = doc.Workspace
  act(() =>
    root.render(
      <MobileLocaleProvider lang="en">
        <Workspace
          frame={{
            docTitle: 'sample.hwpx',
            docFormat: 'hwpx',
            saveState: 'saved',
            mode: 'edit',
            canEdit: true,
            aiEnabled: false,
            aiPanelContent: null,
            onBack: noop,
            onEnterEdit: noop,
            onDone: noop,
            onExitEdit: noop,
            onSave: noop,
            onShare: noop,
            onOpenBackups: noop,
          }}
          mode="edit"
          canEdit
          lang="en"
          theme="light"
        />
      </MobileLocaleProvider>,
    ),
  )
  await settle()
  const state = {
    session,
    dirty: true,
    isUntitled: options.untitled ?? false,
    encrypted: false,
    distribution: false,
  } as Parameters<NonNullable<EditorDocument['save']>>[0]
  return {
    out,
    files,
    marks,
    notices,
    toasts,
    client,
    doc,
    /** The reader types in the page editor. */
    type(text: string) {
      const studio = last()
      studio.holds = text
      act(() => {
        studio.frame.contentWindow!.dispatchEvent(new CustomEvent('ieum:dirty', { detail: true }))
      })
    },
    run: (what: 'save' | 'saveAs' | 'share' | 'recovery') =>
      act(async () => {
        if (what === 'save') return void (await doc.save!(state, false))
        if (what === 'saveAs') return void (await doc.save!(state, true))
        if (what === 'share') return doc.share(state)
        await doc.writeRecovery!(state)
      }),
    dispose: () => act(() => doc.dispose!()),
  }
}

const everything = ['save', 'saveAs', 'share', 'recovery'] as const

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  Object.defineProperty(window, 'innerWidth', { value: 390, configurable: true, writable: true })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  studios.all.length = 0
  studios.duringExport = null
  studios.beforeLoad = null
  window.localStorage.clear()
  vi.restoreAllMocks()
})

describe('a page editor whose frame loaded anew', () => {
  it('hands nothing out until the document is back', async () => {
    const it = await open()
    it.type('EDITED')
    let back = () => {}
    studios.beforeLoad = new Promise((resolve) => {
      back = resolve
    })
    reload()
    for (const what of everything) await it.run(what)
    await settle()
    expect(studios.all).toHaveLength(2)
    for (const what of everything) await it.run(what)
    expect(it.out).toEqual([])
    expect(it.toasts).toContain('checkRunning')
    back()
    await settle()
    expect(last().holds).toBe('DISK')
    await it.run('save')
    expect(it.out).toEqual(['save DISK'])
  })

  it.each(everything)('is noticed by %s before the frame says so', async (what) => {
    const it = await open()
    it.type('EDITED')
    reload({ event: false })
    await it.run(what)
    expect(it.out).toEqual([])
    await settle()
    expect(studios.all).toHaveLength(2)
    expect(last().holds).toBe('DISK')
  })

  it.each(everything)('is noticed by %s in the middle of an export', async (what) => {
    const it = await open()
    it.type('EDITED')
    studios.duringExport = () => reload({ event: false })
    await it.run(what)
    expect(it.out).toEqual([])
    await settle()
    expect(studios.all).toHaveLength(2)
    expect(last().holds).toBe('DISK')
  })

  it('opens the file again when only viewed, without a word', async () => {
    const it = await open()
    reload()
    await settle()
    expect(studios.all).toHaveLength(2)
    expect(last().holds).toBe('DISK')
    expect(it.notices).toEqual([])
    expect(it.marks).toEqual([])
  })

  it('goes on from the recovery copy of this session', async () => {
    const it = await open()
    it.type('EDITED')
    await it.run('recovery')
    expect(it.out).toEqual(['recovery EDITED'])
    it.type('EDITED MORE')
    reload()
    await settle()
    expect(last().holds).toBe('EDITED')
    expect(it.notices).toEqual(['hwpLostRecovered'])
    expect(it.marks.at(-1)).toBe(true)
    await it.run('save')
    expect(it.out.at(-1)).toBe('save EDITED')
  })

  it('does not take an older recovery copy, and says what was lost', async () => {
    const it = await open()
    it.files.recovery = 'FROM AN EARLIER CRASH'
    it.type('EDITED')
    reload()
    await settle()
    expect(last().holds).toBe('DISK')
    expect(it.notices).toEqual(['hwpLostReopened'])
    expect(it.marks.at(-1)).toBe(false)
    // and the older copy is still there
    expect(it.files.recovery).toBe('FROM AN EARLIER CRASH')
  })

  it('takes what was saved last, not what was opened or copied before the save', async () => {
    const it = await open()
    it.type('FIRST')
    await it.run('recovery')
    it.type('SECOND')
    await it.run('save')
    it.files.recovery = 'FIRST' // the copy could not be removed
    reload()
    await settle()
    expect(last().holds).toBe('SECOND')
    expect(it.notices).toEqual([])
  })

  it('does not count a copy that was begun before a save', async () => {
    const it = await open()
    it.type('FIRST')
    let write = () => {}
    it.client.recoveryWrite.mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => {
        write = resolve
      })
      it.files.recovery = 'FIRST'
      return { ok: true }
    })
    const copying = it.run('recovery')
    await settle()
    it.type('SECOND')
    await it.run('save')
    await act(async () => write())
    await copying
    it.type('THIRD')
    reload()
    await settle()
    expect(last().holds).toBe('SECOND')
  })

  it('brings a new or recovered document back as it was opened', async () => {
    const it = await open({ untitled: true, recovery: 'RECOVERED' })
    reload()
    await settle()
    expect(last().holds).toBe('RECOVERED')
    it.type('EDITED')
    reload()
    await settle()
    expect(last().holds).toBe('RECOVERED')
    expect(it.client.readFileBytes).not.toHaveBeenCalled()
  })

  it('stays closed to saving when the document cannot be opened again', async () => {
    const it = await open()
    it.type('EDITED')
    it.client.readFileBytes.mockRejectedValue(new Error('gone'))
    reload()
    await settle()
    expect(it.notices).toEqual(['incomingOpenFailed'])
    for (const what of everything) await it.run(what)
    expect(it.out).toEqual([])
  })

  it('is not mounted for ever', async () => {
    const it = await open()
    for (let i = 0; i < 6; i++) {
      reload()
      await settle()
    }
    expect(studios.all).toHaveLength(4)
    for (const what of everything) await it.run(what)
    expect(it.out).toEqual([])
    expect(it.notices).toEqual(['incomingOpenFailed'])
  })

  it('that was only let go by closing the document is not opened again', async () => {
    const it = await open()
    it.dispose()
    reload()
    await settle()
    expect(studios.all).toHaveLength(1)
  })
})

describe('a page editor whose document is not in it yet', () => {
  it('hands out the document, never the empty one', async () => {
    let back = () => {}
    studios.beforeLoad = new Promise((resolve) => {
      back = resolve
    })
    const it = await open()
    expect(last().holds).toBeNull()
    await it.run('recovery')
    const saving = it.run('save')
    await settle()
    back()
    await saving
    expect(it.out.join()).not.toContain(EMPTY)
    expect(it.out.at(-1)).toBe('save DISK')
  })
})
