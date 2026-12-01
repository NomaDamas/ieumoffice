// A lost HWP document in the app: what opens it again, and what becomes of its recovery copy.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMobileClient, type MobileTransport } from '@genoffice/mobile-bridge/transport'

const studios = vi.hoisted(() => ({
  all: [] as Array<{ frame: HTMLIFrameElement; holds: string }>,
}))
vi.mock('@rhwp/editor', () => ({
  createStudio: vi.fn(async (container: HTMLElement) => {
    const frame = document.createElement('iframe')
    container.appendChild(frame)
    const studio = { frame, holds: 'EMPTY' }
    studios.all.push(studio)
    const text = async () => new TextEncoder().encode(studio.holds)
    return {
      element: frame,
      chrome: { set: async () => {} },
      commands: { execute: async () => {}, context: async () => ({ passwordProtected: false }) },
      plugins: { load: async () => {}, invoke: async () => null },
      loadFile: async (bytes: Uint8Array) => {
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

import { MobileApp } from '../src/renderer/App'
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const b64 = (text: string) => btoa(text)
const last = () => studios.all[studios.all.length - 1]
let root: Root
let div: HTMLElement
const settle = () =>
  act(async () => {
    for (let i = 0; i < 25; i++) await new Promise((r) => setTimeout(r, 0))
  })
const byId = (id: string) => div.querySelector<HTMLElement>(`[data-testid="${id}"]`)
const press = async (id: string) => {
  expect(byId(id), id).not.toBeNull()
  await act(async () => byId(id)!.click())
  await settle()
}

/** The app with one file, and what is on the device. */
async function start() {
  const device = {
    file: 'DISK',
    copies: new Map<string, string>(),
    log: [] as string[],
    /** Holds back a command. */
    hold: {} as Record<string, Promise<void> | undefined>,
    failing: new Set<string>(),
  }
  let untitled = 0
  const session = {
    sessionId: 'session',
    docKey: 'key',
    name: 'sample.hwpx',
    ext: 'hwpx',
    format: 'hwpx',
    writable: true,
    ephemeral: false,
    uriHint: 'content://sample',
  }
  const transport: MobileTransport = {
    async invoke<T>(command: string, args: Record<string, unknown> = {}): Promise<T> {
      const answer = (value: unknown) => value as T
      if (/recovery_(write|discard)|save|discard_session|share/.test(command))
        device.log.push(`${command.replace('mobile_', '')} ${args.docKey ?? args.sessionId ?? ''}`)
      await device.hold[command]
      if (device.failing.has(command)) throw new Error(command)
      switch (command) {
        case 'mobile_get_app_prefs':
        case 'mobile_set_app_prefs':
          return answer({ lang: 'en', theme: 'system', hwpDefaultFormat: 'hwpx', aiEnabled: false })
        case 'mobile_get_ai_settings':
          return answer({ selectedProvider: 'auto', modelByProvider: {}, configuredProviders: {} })
        case 'mobile_chatgpt_status':
          return answer({ state: 'hidden' })
        case 'mobile_list_recent_docs':
          return answer([
            { id: 'r', docKey: 'key', name: 'sample.hwpx', format: 'hwpx', openedAt: 1 },
          ])
        case 'mobile_hwp_backup_list':
        case 'mobile_hwp_new_tabs':
          return answer([])
        case 'mobile_consume_pending_open_intent':
          return answer(null)
        case 'mobile_open_recent_doc':
          return answer(session)
        case 'mobile_create_untitled_session':
          untitled += 1
          return answer({
            ...session,
            sessionId: `untitled-${untitled}`,
            docKey: `untitled-key-${untitled}`,
            writable: false,
            uriHint: undefined,
          })
        case 'mobile_read_file_bytes':
          return answer({ bytesBase64: b64(device.file) })
        case 'mobile_save_file_bytes':
          device.file = atob(args.bytesBase64 as string)
          return answer({})
        case 'mobile_recovery_write':
          device.copies.set(args.docKey as string, atob(args.bytesBase64 as string))
          return answer({ ok: true })
        case 'mobile_recovery_read':
          return answer(b64(device.copies.get(args.docKey as string) ?? ''))
        case 'mobile_recovery_discard':
          device.copies.delete(args.docKey as string)
          return answer({ ok: true })
        case 'mobile_recovery_list':
          return answer(
            [...device.copies].map(([docKey, text]) => ({
              docKey,
              format: 'hwpx',
              title: `copy of ${docKey}`,
              updatedAt: 1,
              sizeBytes: text.length,
            })),
          )
        default:
          return answer({ ok: true })
      }
    },
    async listen() {
      return () => {}
    },
  }
  await act(async () => root.render(<MobileApp client={createMobileClient(transport)} />))
  await settle()
  return device
}
const openFile = async () => {
  await press('home-file-row-open-recent:r')
  expect(last().holds).toBe('DISK')
}
const type = async (text: string) => {
  if (byId('editor-save-btn') === null) await press('editor-mode-toggle')
  last().holds = text
  await act(async () => {
    last().frame.contentWindow!.dispatchEvent(new CustomEvent('ieum:dirty', { detail: true }))
  })
  await settle()
}
/** The app goes to the background: the recovery copy is written. */
const copyNow = async () => {
  const state = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
  act(() => void document.dispatchEvent(new Event('visibilitychange')))
  state.mockRestore()
  await settle()
}
const lose = async () => {
  const studio = last()
  const spare = document.createElement('iframe')
  document.body.appendChild(spare)
  const doc = spare.contentDocument!
  spare.remove()
  Object.defineProperty(studio.frame, 'contentDocument', { value: doc, configurable: true })
  studio.holds = 'EMPTY'
  act(() => void studio.frame.dispatchEvent(new Event('load')))
  await settle()
  expect(byId('hwp-lost-reopen')).not.toBeNull()
  // there is nothing to edit
  expect(byId('editor-mode-toggle')).toBeNull()
}
const hold = (device: Awaited<ReturnType<typeof start>>, command: string) => {
  let release = () => {}
  device.hold[command] = new Promise<void>((resolve) => {
    release = () => {
      device.hold[command] = undefined
      resolve()
    }
  })
  return async () => {
    release()
    await settle()
  }
}
const asking = () => div.querySelector('[data-testid="unsaved-switch-modal"]')

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  Object.defineProperty(window, 'innerWidth', { value: 390, configurable: true, writable: true })
  div = document.createElement('div')
  document.body.appendChild(div)
  root = createRoot(div)
})
afterEach(async () => {
  await act(async () => root.unmount())
  div.remove()
  studios.all.length = 0
  window.localStorage.clear()
  vi.restoreAllMocks()
})

describe('a lost document, opened again', () => {
  it('is the file as it is now, in a new page editor', async () => {
    const device = await start()
    await openFile()
    await lose()
    device.file = 'DISK, CHANGED ELSEWHERE'
    await press('hwp-lost-reopen')
    expect(byId('hwp-lost-reopen')).toBeNull()
    expect(studios.all).toHaveLength(2)
    expect(last().holds).toBe('DISK, CHANGED ELSEWHERE')
    // the session on the device stays
    expect(device.log).toEqual([])
    await type('EDITED')
    await press('editor-save-btn')
    expect(device.file).toBe('EDITED')
  })

  it('without a copy of its changes is the file, and not said to be changed', async () => {
    const device = await start()
    await openFile()
    await type('EDITED')
    await lose()
    await press('hwp-lost-reopen')
    expect(last().holds).toBe('DISK')
    expect(asking()).toBeNull()
    await press('editor-back-btn')
    expect(asking()).toBeNull()
    expect(device.file).toBe('DISK')
  })

  it('with a copy goes to the home, which asks; the copy comes back unsaved', async () => {
    const device = await start()
    await openFile()
    await type('EDITED')
    await copyNow()
    expect(device.copies.get('key')).toBe('EDITED')
    await type('EDITED MORE')
    await lose()
    await copyNow()
    await press('hwp-lost-reopen')
    expect(asking()).toBeNull()
    expect(device.copies.get('key')).toBe('EDITED')
    expect(device.file).toBe('DISK')
    const banner = byId('home-recovery-banner')!
    expect(banner.textContent).toContain('copy of key')
    await act(async () => banner.querySelector('button')!.click())
    await settle()
    expect(last().holds).toBe('EDITED')
    expect(byId('editor-save-btn')!.getAttribute('data-state')).toBe('dirty')
    // lost once more, it is still not taken for saved, and its copy is there
    await lose()
    expect(byId('editor-save-btn')!.getAttribute('data-state')).toBe('dirty')
    await press('hwp-lost-reopen')
    expect(byId('home-recovery-banner')!.textContent).toContain('copy of key')
  })

  it.each(['editor-back-btn', 'hwp-lost-reopen'])(
    'keeps the copy and does not ask to save on %s',
    async (button) => {
      const device = await start()
      await openFile()
      await type('EDITED')
      await copyNow()
      await lose()
      await press(button)
      expect(asking()).toBeNull()
      expect(byId('home-recovery-banner')).not.toBeNull()
      expect(device.copies.get('key')).toBe('EDITED')
      expect(device.log.some((entry) => entry.startsWith('recovery_discard'))).toBe(false)
    },
  )

  it('waits for the save being written, and is what that wrote', async () => {
    const device = await start()
    await openFile()
    await type('EDITED')
    await copyNow()
    const go = hold(device, 'mobile_save_file_bytes')
    await press('editor-save-btn')
    await lose()
    await press('hwp-lost-reopen')
    expect(studios.all).toHaveLength(1)
    await go()
    expect(byId('home-recovery-banner')).toBeNull()
    expect(last().holds).toBe('EDITED')
    expect(studios.all).toHaveLength(2)
    expect(device.copies.size).toBe(0)
    expect(device.file).toBe('EDITED')
  })

  it('waits for the copy being written, and finds it at home', async () => {
    const device = await start()
    await openFile()
    await type('EDITED')
    const go = hold(device, 'mobile_recovery_write')
    await copyNow()
    await lose()
    await press('hwp-lost-reopen')
    expect(byId('home-recovery-banner')).toBeNull()
    await go()
    expect(byId('home-recovery-banner')).not.toBeNull()
    expect(device.copies.get('key')).toBe('EDITED')
  })

  it('that cannot be read keeps its session and can be tried again', async () => {
    const device = await start()
    await openFile()
    await lose()
    device.failing.add('mobile_read_file_bytes')
    await press('hwp-lost-reopen')
    expect(byId('hwp-lost-reopen')).not.toBeNull()
    expect(device.log).toEqual([])
    device.failing.clear()
    await press('hwp-lost-reopen')
    expect(byId('hwp-lost-reopen')).toBeNull()
    expect(last().holds).toBe('DISK')
  })
})

describe('the recovery copy of an open document', () => {
  it('thrown away while one is being written does not come back', async () => {
    const device = await start()
    await openFile()
    await type('EDITED')
    const go = hold(device, 'mobile_recovery_write')
    await copyNow()
    await press('editor-back-btn')
    const discard = [...asking()!.querySelectorAll('button')].find((button) =>
      /don.t save|discard/i.test(button.textContent ?? ''),
    )
    expect(discard).toBeDefined()
    await act(async () => discard!.click())
    await settle()
    await go()
    expect(device.log).toEqual([
      'recovery_write key',
      'recovery_discard key',
      'discard_session session',
    ])
    expect(device.copies.size).toBe(0)
  })

  it('does not come back after a save that ended before its write', async () => {
    const device = await start()
    await openFile()
    await type('EDITED')
    const go = hold(device, 'mobile_recovery_write')
    await copyNow()
    await press('editor-save-btn')
    await go()
    expect(device.file).toBe('EDITED')
    expect(device.copies.size).toBe(0)
  })
})
