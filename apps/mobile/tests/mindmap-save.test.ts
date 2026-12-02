import '../../mindmap/tests/setup'
import { describe, expect, it, vi } from 'vitest'
import JSZip from 'jszip'
import { createXmindDocument, openXmind } from '@genoffice/xmind-engine'
import {
  createMobileClient,
  isMobileCommandError,
  type MobileDocSession,
  type MobileTransport,
} from '@genoffice/mobile-bridge/transport'
import { DocumentSession as PcDocumentSession } from '../../mindmap/src/renderer/document/session'
import { MindmapDocumentController } from '../src/renderer/editors/mindmap/document'
import { mindmapEditorKind } from '../src/renderer/editors/mindmap/kind'
import { base64ToBytes, bytesToBase64 } from '../src/renderer/editors/mindmap/bytes'
import type { EditorHost } from '../src/renderer/editors/editorKind'
import { translateMobile } from '../src/renderer/i18n'

async function makeRichXmindBytes(): Promise<Uint8Array> {
  const doc = await createXmindDocument({ sheetTitle: 'Sheet 1', rootTitle: 'Central' })
  const root = doc.sheets[0]!.rootTopic
  root.children = {
    attached: [
      { id: 'topic-a', title: 'Alpha' },
      { id: 'topic-b', title: 'Beta', customUnknownProp: 'preserve-me' },
    ],
    detached: [{ id: 'float-1', title: 'Floating Note' }],
    callout: [{ id: 'callout-1', title: 'Callout' }],
  }
  doc.markChanged()
  return doc.save()
}

function makeSession(overrides: Partial<MobileDocSession> = {}): MobileDocSession {
  return {
    sessionId: 'sess-1',
    docKey: 'doc-xmind-1',
    name: 'plan.xmind',
    ext: 'xmind',
    format: 'xmind',
    writable: true,
    ephemeral: false,
    uriHint: 'content://docs/plan.xmind',
    ...overrides,
  }
}

function makeMockClient(
  initialBytes: Uint8Array,
  options: { saveGate?: () => Promise<void> } = {},
) {
  let savedBytes: Uint8Array | null = null
  let savedAsBytes: Uint8Array | null = null
  const recoveryWrites: Uint8Array[] = []
  const transport: MobileTransport = {
    async invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
      switch (command) {
        case 'mobile_read_file_bytes':
          return { bytesBase64: bytesToBase64(initialBytes) } as T
        case 'mobile_save_file_bytes':
          if (options.saveGate) await options.saveGate()
          savedBytes = base64ToBytes(String(args?.bytesBase64 ?? ''))
          return { ok: true } as T
        case 'mobile_save_as_file_bytes':
          savedAsBytes = base64ToBytes(String(args?.bytesBase64 ?? ''))
          return makeSession({
            sessionId: 'sess-2',
            name: String(args?.suggestedName ?? 'plan.xmind'),
            writable: true,
          }) as T
        case 'mobile_recovery_write':
          recoveryWrites.push(base64ToBytes(String(args?.bytesBase64 ?? '')))
          return { ok: true } as T
        default:
          return { ok: true } as T
      }
    },
    async listen() {
      return () => {}
    },
  }
  return {
    client: createMobileClient(transport),
    getSavedBytes: () => savedBytes,
    getSavedAsBytes: () => savedAsBytes,
    recoveryWrites,
  }
}

function makeHost(client: ReturnType<typeof createMobileClient>): EditorHost & {
  dirtyCalls: boolean[]
  contentChangedCount: number
} {
  const dirtyCalls: boolean[] = []
  let contentChangedCount = 0
  return {
    client,
    dirtyCalls,
    get contentChangedCount() {
      return contentChangedCount
    },
    markDirty: (d) => dirtyCalls.push(d),
    updateSession: vi.fn(),
    setNotice: vi.fn(),
    showToast: vi.fn(),
    contentChanged: () => {
      contentChangedCount += 1
    },
    refreshHome: vi.fn(async () => {}),
    openSession: vi.fn(async () => {}),
    translate: (key, params) => translateMobile('ko', key, params),
    windowClass: () => 'compact',
  }
}

describe('V1 mindmap open, byte-identical save, recovery, and open-refusal contracts', () => {
  it('registers mindmap editor kind with AI disabled and .xmind format', () => {
    expect(mindmapEditorKind.id).toBe('mindmap')
    expect(mindmapEditorKind.formats).toEqual(['xmind'])
    expect(mindmapEditorKind.openExtensions).toEqual(['xmind'])
    expect(mindmapEditorKind.createFormats).toEqual(['xmind'])
    expect(mindmapEditorKind.editable).toBe(true)
    expect(mindmapEditorKind.hasAi).toBe(false)
    expect(mindmapEditorKind.recoveryFormat('xmind')).toBe('xmind')
  })

  it('saves untouched .xmind files with exact original bytes (byte-for-byte identical)', async () => {
    const original = await makeRichXmindBytes()
    const { client, getSavedBytes } = makeMockClient(original)
    const session = makeSession()
    const opened = await mindmapEditorKind.open({
      session,
      client,
      isUntitled: false,
      lang: 'ko',
    })
    const host = makeHost(client)
    const doc = opened.start(host)

    await doc.save!(
      {
        session,
        dirty: false,
        isUntitled: false,
        encrypted: false,
        distribution: false,
        trackingDropped: false,
      },
      false,
    )
    const saved = getSavedBytes()
    expect(saved).not.toBeNull()
    expect(Buffer.compare(Buffer.from(saved!), Buffer.from(original))).toBe(0)
    doc.dispose?.()
  })

  it('produces identical saved bytes to PC DocumentSession and preserves unknown/hidden elements', async () => {
    const original = await makeRichXmindBytes()

    // Mobile path: open, rename sheet, save.
    const { client, getSavedBytes } = makeMockClient(original)
    const session = makeSession()
    const opened = await mindmapEditorKind.open({
      session,
      client,
      isUntitled: false,
      lang: 'ko',
    })
    const host = makeHost(client)
    const mobileDoc = opened.start(host)

    // PC path: open the exact same bytes and perform the same untouched save check + outline check.
    const pcOpen = await openXmind(original)
    expect(pcOpen.status).toBe('ok')
    const pcSession = new PcDocumentSession(
      pcOpen.status === 'ok' ? pcOpen.document : (null as never),
      original,
    )
    const pcBytes = await pcSession.produceBytes()

    await mobileDoc.save!(
      {
        session,
        dirty: false,
        isUntitled: false,
        encrypted: false,
        distribution: false,
        trackingDropped: false,
      },
      false,
    )
    expect(Buffer.compare(Buffer.from(getSavedBytes()!), Buffer.from(pcBytes))).toBe(0)

    // Re-opening saved bytes preserves floating topic, callout, and custom unknown property.
    const reopened = await openXmind(getSavedBytes()!)
    expect(reopened.status).toBe('ok')
    if (reopened.status === 'ok') {
      const root = reopened.document.sheets[0]!.rootTopic
      expect(root.children?.detached?.[0]?.title).toBe('Floating Note')
      expect(root.children?.callout?.[0]?.title).toBe('Callout')
      expect((root.children?.attached?.[1] as Record<string, unknown>)?.customUnknownProp).toBe(
        'preserve-me',
      )
    }
    mobileDoc.dispose?.()
  })

  it('refuses legacy, encrypted, unreadable, and corrupt files without modifying anything', async () => {
    const legacyZip = new JSZip()
    legacyZip.file('content.xml', '<xmap-content/>')
    const legacyBytes = await legacyZip.generateAsync({ type: 'uint8array' })

    const encZip = new JSZip()
    encZip.file(
      'manifest.json',
      JSON.stringify({ 'file-entries': { 'content.json': { 'encryption-data': {} } } }),
    )
    encZip.file('content.json', 'encrypted')
    const encBytes = await encZip.generateAsync({ type: 'uint8array' })

    const unreadableBytes = new TextEncoder().encode('not-a-zip-at-all')

    for (const [bytes, expectedCode] of [
      [legacyBytes, 'CORRUPT_CONTAINER'],
      [encBytes, 'PASSWORD_PROTECTED'],
      [unreadableBytes, 'CORRUPT_CONTAINER'],
    ] as const) {
      const { client } = makeMockClient(bytes)
      let thrown: unknown = null
      try {
        await mindmapEditorKind.open({
          session: makeSession(),
          client,
          isUntitled: false,
          lang: 'ko',
        })
      } catch (err) {
        thrown = err
      }
      expect(isMobileCommandError(thrown)).toBe(true)
      if (isMobileCommandError(thrown)) {
        expect(thrown.code).toBe(expectedCode)
        expect(thrown.detail?.length).toBeGreaterThan(0)
      }
    }
  })

  it('writes valid recovery copies without mutating the untouched baseline', async () => {
    const original = await makeRichXmindBytes()
    const { client, getSavedBytes, recoveryWrites } = makeMockClient(original)
    const session = makeSession()
    const opened = await mindmapEditorKind.open({
      session,
      client,
      isUntitled: false,
      lang: 'ko',
    })
    const host = makeHost(client)
    const doc = opened.start(host)

    await doc.writeRecovery!({
      session,
      dirty: false,
      isUntitled: false,
      encrypted: false,
      distribution: false,
      trackingDropped: false,
    })
    expect(recoveryWrites).toHaveLength(1)
    expect(Buffer.compare(Buffer.from(recoveryWrites[0]!), Buffer.from(original))).toBe(0)

    // Saving afterward still returns original bytes identically.
    await doc.save!(
      {
        session,
        dirty: false,
        isUntitled: false,
        encrypted: false,
        distribution: false,
        trackingDropped: false,
      },
      false,
    )
    expect(Buffer.compare(Buffer.from(getSavedBytes()!), Buffer.from(original))).toBe(0)
    doc.dispose?.()
  })

  it('creates an untitled map in the requested UI language', async () => {
    const { client, getSavedAsBytes } = makeMockClient(new Uint8Array(0))
    const session = makeSession({
      name: 'Untitled.xmind',
      writable: false,
      uriHint: undefined,
    })
    const opened = await mindmapEditorKind.open({
      session,
      client,
      isUntitled: true,
      lang: 'ko',
    })
    const host = makeHost(client)
    const doc = opened.start(host)

    await doc.save!(
      {
        session,
        dirty: false,
        isUntitled: true,
        encrypted: false,
        distribution: false,
        trackingDropped: false,
      },
      false,
    )
    const saved = getSavedAsBytes()
    expect(saved).not.toBeNull()
    const check = await openXmind(saved!)
    expect(check.status).toBe('ok')
    if (check.status === 'ok') {
      expect(check.document.sheets[0]!.title).toBe('시트 1')
      expect(check.document.sheets[0]!.rootTopic.title).toBe('중심 주제')
    }
    doc.dispose?.()
  })

  it('restores exact original bytes after editing and undoing back to baseline', async () => {
    const original = await makeRichXmindBytes()
    const opened = await openXmind(original)
    expect(opened.status).toBe('ok')
    if (opened.status !== 'ok') return

    const { client, getSavedBytes } = makeMockClient(original)
    const session = makeSession()
    const host = makeHost(client)
    const pcSession = new PcDocumentSession(opened.document, original)
    const controller = new MindmapDocumentController(host, {
      session: pcSession,
      notices: { preserved: 0, unknownTheme: false },
      mobileSession: session,
      recovered: false,
    })

    // Mutate sheet title and revert to original value; untouched baseline bytes must be preserved.
    const key = pcSession.tabs()[0]!.key
    const originalTitle = pcSession.tabs()[0]!.title
    pcSession.renameSheet(key, 'Temporary Rename')
    expect(pcSession.dirty).toBe(true)
    pcSession.renameSheet(key, originalTitle)
    expect(pcSession.dirty).toBe(false)

    await controller.save(
      {
        session,
        dirty: false,
        isUntitled: false,
        encrypted: false,
        distribution: false,
        trackingDropped: false,
      },
      false,
    )
    const saved = getSavedBytes()
    expect(saved).not.toBeNull()
    expect(Buffer.compare(Buffer.from(saved!), Buffer.from(original))).toBe(0)
    controller.dispose()
  })

  it('keeps dirty flag set if a new edit arrives while an async save is in flight', async () => {
    const original = await makeRichXmindBytes()
    const opened = await openXmind(original)
    expect(opened.status).toBe('ok')
    if (opened.status !== 'ok') return

    let releaseSave!: () => void
    const saveStarted = new Promise<void>((resolve) => {
      releaseSave = resolve
    })
    let notifyEntered!: () => void
    const enteredSave = new Promise<void>((resolve) => {
      notifyEntered = resolve
    })

    const { client } = makeMockClient(original, {
      saveGate: async () => {
        notifyEntered()
        await saveStarted
      },
    })
    const session = makeSession()
    const host = makeHost(client)
    const pcSession = new PcDocumentSession(opened.document, original)
    const controller = new MindmapDocumentController(host, {
      session: pcSession,
      notices: { preserved: 0, unknownTheme: false },
      mobileSession: session,
      recovered: false,
    })

    const key = pcSession.tabs()[0]!.key
    pcSession.renameSheet(key, 'Edit 1')
    host.dirtyCalls.length = 0

    const savePromise = controller.save(
      {
        session,
        dirty: true,
        isUntitled: false,
        encrypted: false,
        distribution: false,
        trackingDropped: false,
      },
      false,
    )
    await enteredSave
    // Concurrent edit while write is in flight.
    pcSession.renameSheet(key, 'Edit 2')
    releaseSave()
    await savePromise

    // Dirty must NOT be cleared to false after save finishes because a newer edit happened.
    expect(host.dirtyCalls[host.dirtyCalls.length - 1]).toBe(true)
    controller.dispose()
  })
})
