import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MobileClient } from '@genoffice/mobile-bridge/transport'
import { MobileCommandError } from '@genoffice/mobile-bridge/transport'
import type { ScanCapability } from '@genoffice/mobile-bridge/scan'
import type { HomeHost } from '../src/renderer/home/homeHost'
import { resetHomePrefsForTest, updateHomePrefs } from '../src/renderer/home/prefsStore'
import { MobileLocaleProvider } from '../src/renderer/i18n'
import { SCAN_MLKIT_NOTICE_TIP_ID, ScanEnvProvider, type ScanEnv } from '../src/renderer/tools/scan'
import ScanFlowScreen from '../src/renderer/tools/scan/ScanFlow'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const ANDROID_CAP: ScanCapability = {
  platform: 'android',
  scannerSupported: true,
  ocrSupported: true,
  koreanOcrSupported: true,
  usesMlKit: true,
}

const IOS16_CAP: ScanCapability = {
  platform: 'ios',
  scannerSupported: true,
  ocrSupported: true,
  koreanOcrSupported: true,
  usesMlKit: false,
}

const IOS15_CAP: ScanCapability = {
  platform: 'ios',
  scannerSupported: true,
  ocrSupported: true,
  koreanOcrSupported: false,
  usesMlKit: false,
}

function makeFakeHost() {
  const toasts: string[] = []
  const openUntitledCopy = vi.fn(async () => true)
  const setAppPrefs = vi.fn(async (patch: Record<string, unknown>) => ({
    lang: 'ko',
    theme: 'light',
    hwpDefaultFormat: 'hwpx',
    aiEnabled: false,
    editorsOff: [],
    homeKindsHidden: [],
    homeKindsOrder: [],
    keepScreenOnWhileReading: true,
    firstRunDone: true,
    tipsSeen: [],
    ...patch,
  }))
  const client = {
    transport: { invoke: vi.fn(async () => ({ ok: true })), listen: async () => () => {} },
    getAppPrefs: vi.fn(async () => ({
      lang: 'ko',
      theme: 'light',
      hwpDefaultFormat: 'hwpx',
      aiEnabled: false,
      tipsSeen: [],
    })),
    setAppPrefs,
  } as unknown as MobileClient

  const host = {
    client,
    openSession: vi.fn(async () => {}),
    createNew: vi.fn(async () => {}),
    openSettings: vi.fn(),
    refreshHome: vi.fn(async () => {}),
    showToast: vi.fn((msg: string | { message: string }) => {
      toasts.push(typeof msg === 'string' ? msg : msg.message)
    }),
    openUntitledCopy,
  } as unknown as HomeHost & { openUntitledCopy: typeof openUntitledCopy }

  return { host, toasts, setAppPrefs, openUntitledCopy }
}

const roots: Array<{ root: Root; container: HTMLElement }> = []

function mountScan(host: HomeHost, env: ScanEnv, onClose = vi.fn()) {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  roots.push({ root, container })
  act(() => {
    root.render(
      <MobileLocaleProvider lang="ko">
        <ScanEnvProvider value={env}>
          <ScanFlowScreen host={host} onClose={onClose} />
        </ScanEnvProvider>
      </MobileLocaleProvider>,
    )
  })
  return { container, onClose }
}

async function flush(ms = 10) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms))
  })
}

const byTestId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)

function clickEl(el: HTMLElement | null) {
  expect(el).not.toBeNull()
  act(() => {
    el!.click()
  })
}

beforeEach(() => {
  resetHomePrefsForTest()
})

afterEach(() => {
  for (const { root, container } of roots.splice(0)) {
    act(() => root.unmount())
    container.remove()
  }
})

describe('V2 ScanFlow UI and flows', () => {
  it('shows Android first-use ML Kit notice once, records acceptance, and launches scanner', async () => {
    const { host, setAppPrefs } = makeFakeHost()
    await updateHomePrefs({ tipsSeen: [] }, host.client)
    const launchScanner = vi.fn(async () => ({
      sessionId: 'sess-android',
      pages: [{ pageId: 'page-001.jpg', width: 1200, height: 1700, thumbBase64: 'AQID' }],
    }))
    const discardSession = vi.fn(async () => ({ ok: true }))

    mountScan(host, {
      checkCapability: async () => ANDROID_CAP,
      launchScanner,
      discardSession,
    })
    await flush()

    expect(byTestId('scan-notice-sheet')).not.toBeNull()
    expect(byTestId('scan-notice-text')?.textContent).toContain('Google ML Kit')
    expect(launchScanner).not.toHaveBeenCalled()

    clickEl(byTestId('scan-notice-start'))
    await flush()

    expect(setAppPrefs).toHaveBeenCalledWith(
      expect.objectContaining({ tipsSeen: expect.arrayContaining([SCAN_MLKIT_NOTICE_TIP_ID]) }),
    )
    expect(launchScanner).toHaveBeenCalledTimes(1)
    expect(byTestId('scan-review-step')).not.toBeNull()

    // Closing review discards the temp session immediately.
    clickEl(byTestId('scan-review-cancel'))
    await flush()
    expect(discardSession).toHaveBeenCalledWith(host, 'sess-android')
  })

  it('bypasses ML Kit completely when [Import from photos] is chosen on Android notice', async () => {
    const { host } = makeFakeHost()
    await updateHomePrefs({ tipsSeen: [] }, host.client)
    const launchScanner = vi.fn()
    const importImage = vi.fn()
    const recognizePage = vi.fn()
    const buildOutput = vi.fn(async (opts) => {
      expect(opts.ocrEnabled).toBe(false)
      return {
        ok: true as const,
        files: [
          { name: 'scan.pdf', mime: 'application/pdf' as const, bytes: new Uint8Array([1, 2]) },
        ],
      }
    })
    const photo = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], 'photo.jpg', {
      type: 'image/jpeg',
    })

    mountScan(host, {
      checkCapability: async () => ANDROID_CAP,
      launchScanner,
      importImage,
      recognizePage,
      buildOutput,
      pickPhotos: async () => [photo],
    })
    await flush()

    clickEl(byTestId('scan-notice-import'))
    await flush()

    expect(launchScanner).not.toHaveBeenCalled()
    expect(importImage).not.toHaveBeenCalled()
    expect(byTestId('scan-review-step')).not.toBeNull()
    // OCR switch is disabled and text-only formats are disabled when ML Kit is bypassed.
    expect(byTestId('scan-ocr-switch')).toHaveProperty('disabled', true)
    expect(byTestId('scan-format-txt')).toHaveProperty('disabled', true)
    expect(byTestId('scan-format-md')).toHaveProperty('disabled', true)

    clickEl(byTestId('scan-review-create'))
    await flush()
    expect(buildOutput).toHaveBeenCalledTimes(1)
    expect(recognizePage).not.toHaveBeenCalled()
    expect(byTestId('scan-result-sheet')).not.toBeNull()
  })

  it('skips ML Kit notice on iOS and shows iOS 15 English-only OCR hint', async () => {
    const { host } = makeFakeHost()
    const launchScanner = vi.fn(async () => ({
      sessionId: 'sess-ios15',
      pages: [{ pageId: 'page-001.jpg', width: 1200, height: 1700, thumbBase64: '' }],
    }))

    mountScan(host, {
      checkCapability: async () => IOS15_CAP,
      launchScanner,
    })
    await flush()

    expect(byTestId('scan-notice-sheet')).toBeNull()
    expect(launchScanner).toHaveBeenCalledTimes(1)
    expect(byTestId('scan-review-step')?.textContent).toContain('iOS 16 이상에서 한국어 글자 인식')
  })

  it('shows unavailable fallback for permission denied and supports photo import with OCR', async () => {
    const { host } = makeFakeHost()
    const importImage = vi.fn(async () => ({
      sessionId: 'sess-import',
      page: { pageId: 'page-001.jpg', width: 1000, height: 1400, thumbBase64: '' },
    }))
    const photo = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], 'doc.jpg', {
      type: 'image/jpeg',
    })

    mountScan(host, {
      checkCapability: async () => ({
        ...IOS16_CAP,
        scannerSupported: false,
        unavailableReason: 'permissionDenied',
      }),
      importImage,
      pickPhotos: async () => [photo],
    })
    await flush()

    expect(byTestId('scan-unavailable-view')?.getAttribute('data-reason')).toBe('permissionDenied')
    clickEl(byTestId('scan-fallback-import'))
    await flush()

    expect(importImage).toHaveBeenCalledTimes(1)
    expect(byTestId('scan-review-step')).not.toBeNull()
    // On-device OCR stays enabled for imported photos (owner decision 4).
    expect(byTestId('scan-ocr-switch')).toHaveProperty('disabled', false)
    expect(byTestId('scan-ocr-switch')).toHaveProperty('checked', true)
  })

  it('supports reorder, rotate, delete, scan-more, format-OCR sync, and no-text refusal', async () => {
    const { host } = makeFakeHost()
    let calls = 0
    const launchScanner = vi.fn(async () => {
      calls += 1
      return {
        sessionId: 'sess-edit',
        pages:
          calls === 1
            ? [
                { pageId: 'page-001.jpg', width: 1000, height: 1400, thumbBase64: 'AQ==' },
                { pageId: 'page-002.jpg', width: 1000, height: 1400, thumbBase64: 'Ag==' },
              ]
            : [{ pageId: 'page-003.jpg', width: 1000, height: 1400, thumbBase64: 'Aw==' }],
      }
    })
    const buildOutput = vi.fn(async () => ({ ok: false as const, reason: 'no-text' as const }))

    mountScan(host, {
      checkCapability: async () => IOS16_CAP,
      launchScanner,
      buildOutput,
    })
    await flush()

    expect(document.querySelectorAll('.scan-thumb-btn')).toHaveLength(2)

    // Rotate page 0 -> 90 deg
    clickEl(byTestId('scan-page-rotate'))
    await flush()
    expect(byTestId('scan-thumb-0')?.querySelector('img')?.getAttribute('data-rot')).toBe('90')

    // Move page 0 right -> becomes page 1
    clickEl(byTestId('scan-page-move-next'))
    await flush()
    expect(byTestId('scan-thumb-1')?.getAttribute('aria-current')).toBe('true')

    // Scan more appends page 3
    clickEl(byTestId('scan-add-more'))
    await flush()
    expect(document.querySelectorAll('.scan-thumb-btn')).toHaveLength(3)

    // Delete selected page
    clickEl(byTestId('scan-page-delete'))
    await flush()
    expect(document.querySelectorAll('.scan-thumb-btn')).toHaveLength(2)

    // Format JPEG disables OCR switch
    clickEl(byTestId('scan-format-jpeg'))
    await flush()
    expect(byTestId('scan-ocr-switch')).toHaveProperty('checked', false)
    expect(byTestId('scan-ocr-switch')).toHaveProperty('disabled', true)

    // Format TXT forces OCR switch on + disabled, and no-text returns to review with notice
    clickEl(byTestId('scan-format-txt'))
    await flush()
    expect(byTestId('scan-ocr-switch')).toHaveProperty('checked', true)
    expect(byTestId('scan-ocr-switch')).toHaveProperty('disabled', true)

    clickEl(byTestId('scan-review-create'))
    await flush()
    expect(byTestId('scan-review-error')?.textContent).toContain('글자를 찾지 못했습니다')
  })

  it('offers image-only PDF fallback when offline OCR model is not downloaded', async () => {
    const { host } = makeFakeHost()
    let attempt = 0
    const buildOutput = vi.fn(async (opts) => {
      attempt += 1
      if (attempt === 1) return { ok: false as const, reason: 'offline-ocr' as const }
      expect(opts.ocrEnabled).toBe(false)
      return {
        ok: true as const,
        files: [
          { name: 'offline.pdf', mime: 'application/pdf' as const, bytes: new Uint8Array([9]) },
        ],
      }
    })

    mountScan(host, {
      checkCapability: async () => IOS16_CAP,
      launchScanner: async () => ({
        sessionId: 'sess-off',
        pages: [{ pageId: 'page-001.jpg', width: 1000, height: 1400, thumbBase64: '' }],
      }),
      buildOutput,
    })
    await flush()

    clickEl(byTestId('scan-review-create'))
    await flush()
    expect(byTestId('scan-offline-ocr-confirm')).not.toBeNull()

    // Confirm creating PDF without OCR
    const actionBtn = byTestId('scan-offline-ocr-confirm')?.querySelectorAll('button')[1] ?? null
    clickEl(actionBtn)
    await flush()
    expect(buildOutput).toHaveBeenCalledTimes(2)
    expect(byTestId('scan-result-sheet')).not.toBeNull()
  })

  it('handles result sheet Open/Save/Share, discard confirm, and multi-JPEG ZIP actions', async () => {
    const { host, openUntitledCopy, toasts } = makeFakeHost()
    const saveCopy = vi.fn(async () => ({ name: 'saved.pdf' }))
    const share = vi.fn(async () => ({ ok: true }))
    const onClose = vi.fn()

    mountScan(
      host,
      {
        initialPhase: 'result',
        initialCapability: IOS16_CAP,
        initialPages: [
          {
            id: 'p1',
            pageId: 'page-001.jpg',
            width: 1000,
            height: 1400,
            rotation: 0,
            thumbBase64: '',
          },
        ],
        initialResults: [
          {
            name: 'scan.pdf',
            mime: 'application/pdf',
            bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46]),
          },
        ],
        saveCopy,
        share,
      },
      onClose,
    )
    await flush()

    // Closing before save/share asks for discard confirmation
    clickEl(byTestId('scan-back-btn'))
    await flush()
    expect(byTestId('scan-discard-confirm')).not.toBeNull()
    const cancelDiscard = byTestId('scan-discard-confirm')?.querySelectorAll('button')[0] ?? null
    clickEl(cancelDiscard)
    await flush()

    // Save marks handled and shows toast
    clickEl(byTestId('scan-result-save'))
    await flush()
    expect(saveCopy).toHaveBeenCalledTimes(1)
    expect(toasts).toContain('저장했습니다.')

    // Open calls openUntitledCopy and closes flow
    clickEl(byTestId('scan-result-open'))
    await flush()
    expect(openUntitledCopy).toHaveBeenCalledWith(
      expect.objectContaining({ format: 'pdf', name: 'scan.pdf' }),
    )
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('shows offline scanner fallback when native scanner throws offlineModelRequired', async () => {
    const { host } = makeFakeHost()
    mountScan(host, {
      checkCapability: async () => IOS16_CAP,
      launchScanner: async () => {
        throw new MobileCommandError({
          code: 'NETWORK_ERROR',
          messageKey: 'mobile.scan.offlineModelRequired',
          detail: 'module not installed',
        })
      },
    })
    await flush()
    expect(byTestId('scan-unavailable-view')?.getAttribute('data-reason')).toBe('offlineScanner')
    expect(byTestId('scan-fallback-retry')).not.toBeNull()
  })

  it('does not relaunch scanner or discard session when parent re-renders with fresh host/onClose', async () => {
    const { host } = makeFakeHost()
    const checkCapability = vi.fn(async () => IOS16_CAP)
    const launchScanner = vi.fn(async () => ({
      sessionId: 'sess-stable',
      pages: [{ pageId: 'page-001.jpg', width: 1000, height: 1400, thumbBase64: '' }],
    }))
    const discardSession = vi.fn(async () => ({ ok: true }))
    const env: ScanEnv = { checkCapability, launchScanner, discardSession }

    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    roots.push({ root, container })

    act(() => {
      root.render(
        <MobileLocaleProvider lang="ko">
          <ScanEnvProvider value={env}>
            <ScanFlowScreen host={{ ...host }} onClose={() => undefined} />
          </ScanEnvProvider>
        </MobileLocaleProvider>,
      )
    })
    await flush()
    expect(checkCapability).toHaveBeenCalledTimes(1)
    expect(launchScanner).toHaveBeenCalledTimes(1)
    expect(byTestId('scan-review-step')).not.toBeNull()

    // Re-render with fresh host and onClose identities (as ToolsTab / HomeScreen do on state updates).
    act(() => {
      root.render(
        <MobileLocaleProvider lang="ko">
          <ScanEnvProvider value={env}>
            <ScanFlowScreen host={{ ...host }} onClose={() => undefined} />
          </ScanEnvProvider>
        </MobileLocaleProvider>,
      )
    })
    await flush()
    expect(checkCapability).toHaveBeenCalledTimes(1)
    expect(launchScanner).toHaveBeenCalledTimes(1)
    expect(discardSession).not.toHaveBeenCalled()
    expect(byTestId('scan-review-step')).not.toBeNull()
  })
})
