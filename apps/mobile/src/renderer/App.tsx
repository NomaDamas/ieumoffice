import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { normalizeLang, type Lang } from '@genoffice/i18n'
import {
  createMobileSessionController,
  type ActiveDocState,
  type UnsavedSwitchChoice,
} from '@genoffice/mobile-bridge/session-state'
import {
  commitMobileSession,
  createMobileClient,
  createTauriMobileTransport,
  discardMobileSession,
  isMobileCommandError,
  type HwpBackupEntry,
  type MobileAppPrefs,
  type MobileAppPrefsPatch,
  type MobileClient,
  type MobileDocFormat,
  type MobileDocSession,
  type MobileRestoreTarget,
  type RecentDocEntry,
  type RecoveryEntry,
} from '@genoffice/mobile-bridge/transport'
import { initialDocumentMode, type DocumentMode } from '@genoffice/mobile-bridge/view-edit-gate'
import { useMobileAi } from './ai/useMobileAi'
import { HomeScreen } from './components/HomeScreen'
import { ToastHost, useToast } from './components/Toast'
import { UnsavedModal } from './components/UnsavedModal'
import type { EditorDocument, EditorHost, EditorKind } from './editors/editorKind'
import { findEditorKind, openableExtensions } from './editors/registry'
import { homeActErrorKeyOf } from './home/actions'
import { confirmEditorOn } from './home/editorGate'
import { HomeAppLayer } from './home/HomeAppLayer'
import type { HomeHost } from './home/homeHost'
import { receiveIncomingDocument } from './home/incoming'
import { MobileLocaleProvider, translateMobile } from './i18n'
import { DEFAULT_PREFS, detectSystemLang, resolveInitialLang } from './settings/defaultPrefs'
import { SettingsContent, SettingsScreen } from './settings/SettingsScreen'
import { documentClient, type DocumentLease } from './documentClient'
import { orderRecovery } from './recoveryOrder'
import { BackStackProvider } from './shell/backStack'
import { EditorLayer } from './shell/EditorLayer'
import type { EditorSaveState } from './shell/EditorShell'
import { useViewportLayout } from './shell/useViewportLayout'
import { documentOpenErrorKey } from './editors/docx/read/errors'
import { applyDocumentTheme, useNativeSystemDark } from './theme'

function editorSaveState(saving: boolean, dirty: boolean): EditorSaveState {
  if (saving) return 'saving'
  return dirty ? 'dirty' : 'saved'
}

/** How long the end of a save is waited for after its file was written. */
export const SAVE_RESULT_MS = 2000
/**
 * How long leaving a document waits for its Save As. The system's file picker may never answer: on
 * iOS one that cannot be presented says nothing, on Android one that another request came after.
 */
export const SAVE_AS_WAIT_MS = 10_000

/** Whether `work` ended within `ms`. */
const endsWithin = (work: Promise<unknown>, ms: number): Promise<boolean> =>
  new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), ms)
    const done = () => {
      clearTimeout(timer)
      resolve(true)
    }
    work.then(done, done)
  })
const RECOVERY_IDLE_MS = 2000
const RECOVERY_PERIODIC_MS = 30000

type ScreenView = 'home' | 'editor' | 'settings'

/** The active document, the kind that opened it and which open it was (the Workspace key). */
interface OpenedDocument {
  readonly kind: EditorKind
  readonly doc: EditorDocument
  readonly seq: number
  readonly lease: DocumentLease
}

export interface MobileAppProps {
  readonly client?: MobileClient
}

export function MobileApp({ client: injectedClient }: MobileAppProps) {
  const {
    client,
    copy: copyForRecovery,
    know: knowSession,
  } = useMemo(
    () => orderRecovery(injectedClient ?? createMobileClient(createTauriMobileTransport())),
    [injectedClient],
  )
  // Publishes data-window and --m-kb on <html> for every screen, not only the editor.
  const viewport = useViewportLayout()
  const windowClassRef = useRef(viewport.windowClass)
  windowClassRef.current = viewport.windowClass

  const [screen, setScreen] = useState<ScreenView>('home')
  // The home's [Settings] tab. 'settings' of ScreenView is the Back screen over an open document.
  const [settingsTabOpen, setSettingsTabOpen] = useState(false)
  // The open document was restored in the settings tab: closing it goes back there, once.
  const returnToSettingsTabRef = useRef(false)
  const [prefs, setPrefs] = useState<MobileAppPrefs>(() => ({
    ...DEFAULT_PREFS,
    lang: detectSystemLang(),
  }))
  const [recentDocs, setRecentDocs] = useState<RecentDocEntry[]>([])
  const [recoveryEntries, setRecoveryEntries] = useState<RecoveryEntry[]>([])
  const [backups, setBackups] = useState<HwpBackupEntry[]>([])
  const [permissionDeniedRecentId, setPermissionDeniedRecentId] = useState<string | null>(null)

  const [activeDoc, setActiveDoc] = useState<ActiveDocState | null>(null)
  const [mode, setMode] = useState<DocumentMode>('view')
  const [openedDoc, setOpenedDoc] = useState<OpenedDocument | null>(null)
  const openedDocRef = useRef<OpenedDocument | null>(null)
  const openSeqRef = useRef(0)
  /** The opening whose [Done] is saving. */
  const doneRef = useRef<number | null>(null)
  // Bumped on every content change the document reports: restarts the recovery idle timer.
  const [contentVersion, setContentVersion] = useState(0)
  const [noticeBanner, setNoticeBanner] = useState<string | null>(null)
  const { toast, showToast, dismissToast } = useToast()
  /** The opening whose save is under way. */
  const [savingSeq, setSavingSeq] = useState<number | null>(null)
  const saveAsNoticeFor = useRef<number | null>(null)

  const [unsavedPromptDoc, setUnsavedPromptDoc] = useState<string | null>(null)
  const unsavedResolverRef = useRef<((choice: UnsavedSwitchChoice) => void) | null>(null)

  const lang: Lang = normalizeLang(prefs.lang)
  const langRef = useRef(lang)
  langRef.current = lang

  const modeRef = useRef(mode)
  modeRef.current = mode
  const activeDocRef = useRef(activeDoc)
  activeDocRef.current = activeDoc

  const canEditActive =
    activeDoc && openedDoc
      ? !activeDoc.encrypted &&
        !activeDoc.distribution &&
        openedDoc.kind.editable &&
        openedDoc.doc.editable !== false
      : false

  /** Tells once per opening that a received file saves to a new file ([Edit] or the AI). */
  function noticeSaveAsReceived(doc: ActiveDocState | null, opened: OpenedDocument | null) {
    if (
      doc &&
      opened &&
      !doc.isUntitled &&
      (!doc.session.writable || doc.session.ephemeral) &&
      saveAsNoticeFor.current !== opened.seq
    ) {
      saveAsNoticeFor.current = opened.seq
      showToast(translateMobile(langRef.current, 'homeRunSaveAsReceived'))
    }
  }

  function enterEdit() {
    if (!activeDoc || !openedDoc || !canEditActive) return
    noticeSaveAsReceived(activeDoc, openedDoc)
    setMode('edit')
  }

  const ai = useMobileAi({
    client,
    aiEnabled: prefs.aiEnabled,
    // the AI edits whatever [Edit] edits; a received file then saves to a new file
    canMutate: canEditActive,
    getActiveDoc: () => activeDocRef.current,
    getOpenedDocument: () => openedDocRef.current?.doc ?? null,
    getAiEditing: () => openedDocRef.current?.kind.aiEditing,
    getMode: () => modeRef.current,
    setModeEdit: () => {
      noticeSaveAsReceived(activeDocRef.current, openedDocRef.current)
      setMode('edit')
      modeRef.current = 'edit'
    },
    getLang: () => langRef.current,
    openSettings: () => setScreen('settings'),
  })
  const { refreshAiState, resetForDocument: resetAiForDocument, cancel: cancelAiRun } = ai

  const nativeSystemDark = useNativeSystemDark()

  useEffect(() => {
    if (typeof document === 'undefined') return
    applyDocumentTheme(document, prefs.theme, nativeSystemDark)
  }, [prefs.theme, nativeSystemDark])

  const homeDataSeqRef = useRef(0)
  const refreshHomeData = useCallback(async () => {
    const seq = ++homeDataSeqRef.current
    const [recent, recovery, bk] = await Promise.all([
      client.listRecentDocs().catch(() => []),
      client.recoveryList().catch(() => []),
      client.hwpBackupList().catch(() => []),
    ])
    // a later refresh (e.g. after opening a document) already read newer lists
    if (seq !== homeDataSeqRef.current) return
    setRecentDocs(recent)
    setRecoveryEntries(recovery)
    setBackups(bk)
  }, [client])

  const requestUnsavedChoice = useCallback(
    async (doc: ActiveDocState): Promise<UnsavedSwitchChoice> => {
      return new Promise((resolve) => {
        unsavedResolverRef.current = resolve
        setUnsavedPromptDoc(doc.session.name)
      })
    },
    [],
  )

  const resolveUnsavedChoice = useCallback((choice: UnsavedSwitchChoice) => {
    setUnsavedPromptDoc(null)
    const resolver = unsavedResolverRef.current
    unsavedResolverRef.current = null
    resolver?.(choice)
  }, [])

  const savesRef = useRef(new Set<Promise<unknown>>())
  const savesAsRef = useRef(new Set<Promise<unknown>>())
  /** Of those, what was waited for in vain. */
  const gaveUpRef = useRef(new WeakSet<Promise<unknown>>())
  const writeRecoveryRef = useRef<() => Promise<void>>(async () => {})
  const saveDocumentInternal = useCallback(
    async (doc: ActiveDocState, forceSaveAs = false): Promise<boolean> => {
      // a kind without saving does not save
      const opening = openSeqRef.current
      const run = openedDocRef.current?.doc.save?.(doc, forceSaveAs)
      if (!run) return false
      savesRef.current.add(run)
      let saved: boolean
      try {
        saved = await run
      } finally {
        savesRef.current.delete(run)
      }
      const now = sessionControllerRef.current?.getActive()
      // a copy begun while the save was ending would stay behind a document that has it all
      if (saved && openSeqRef.current === opening && now && !now.dirty) {
        void client.recoveryDiscard(doc.session.docKey).catch(() => {})
      }
      return saved
    },
    [client],
  )

  /** Saves the active document and keeps the app bar's save state in step. */
  const runSave = useCallback(
    async (doc: ActiveDocState, forceSaveAs: boolean): Promise<boolean> => {
      const opening = openSeqRef.current
      setSavingSeq(opening)
      try {
        return await saveDocumentInternal(doc, forceSaveAs)
      } finally {
        setSavingSeq((seq) => (seq === opening ? null : seq))
      }
    },
    [saveDocumentInternal],
  )

  /** [완료]: write the original only when there are changes, then go back to view mode. */
  const handleDone = useCallback(async () => {
    const doc = activeDocRef.current
    const opening = openSeqRef.current
    if (doc?.dirty) {
      // pressed again while its save is written: not another save
      if (doneRef.current === opening) return
      doneRef.current = opening
      try {
        const ok = await runSave(doc, false)
        if (!ok) return
      } finally {
        if (doneRef.current === opening) doneRef.current = null
      }
    }
    // the save may have ended after another document was opened
    if (openSeqRef.current !== opening) return
    setMode('view')
  }, [runSave])

  const saveDocumentRef = useRef(saveDocumentInternal)
  saveDocumentRef.current = saveDocumentInternal

  /**
   * What a document is not left before: the writes a lost one has begun, and a Save As, whose end
   * would put the new file in the place of the document that opened meanwhile.
   */
  const settleWrites = useCallback(async () => {
    const awaited = () => [...savesAsRef.current].filter((work) => !gaveUpRef.current.has(work))
    if (awaited().length > 0) showToast(translateMobile(langRef.current, 'saveStateSaving'))
    for (let works = awaited(); works.length > 0; works = awaited()) {
      if (!(await endsWithin(Promise.allSettled(works), SAVE_AS_WAIT_MS))) {
        for (const work of works) gaveUpRef.current.add(work)
        continue
      }
      // and its editor has taken the result over, unless that does not come
      await endsWithin(Promise.allSettled([...savesRef.current]), SAVE_RESULT_MS)
    }
    const doc = openedDocRef.current?.doc
    if (!doc?.lost?.()) return
    const settled = Promise.resolve(doc.settled?.())
    if (savesAsRef.current.size > 0) await endsWithin(settled, SAVE_RESULT_MS)
    else await settled
  }, [showToast])

  /**
   * Once no Save As is under way. A late one still takes the active place on the native side; until
   * then the document that was left stays in it, and the one that is open in the other place.
   */
  const afterSavesAs = useCallback(
    (run: () => void) => {
      const late = [...savesAsRef.current]
      if (late.length === 0) {
        run()
        return
      }
      void Promise.allSettled(late).then((results) => {
        run()
        const open = sessionControllerRef.current?.getActive()?.session.sessionId
        for (const result of results) {
          const saved = result.status === 'fulfilled' ? (result.value as MobileDocSession) : null
          if (!saved?.sessionId || saved.sessionId === open) continue
          void discardMobileSession(client, saved.sessionId).catch(() => {})
        }
        // it deleted the copy of its document, which may be open again
        void writeRecoveryRef.current()
      })
    },
    [client],
  )

  const sessionControllerRef = useRef<ReturnType<typeof createMobileSessionController> | null>(null)
  if (!sessionControllerRef.current) {
    sessionControllerRef.current = createMobileSessionController({
      confirmUnsavedSwitch: async (current) => {
        const doc = openedDocRef.current?.doc
        // nothing of a lost one can be saved, and its recovery copy stays (below)
        const choice = doc?.lost?.() ? 'discard' : await requestUnsavedChoice(current)
        await settleWrites()
        return choice
      },
      saveCurrentDocument: (current) => saveDocumentRef.current(current, false),
      discardRecovery: async (docKey) => {
        const doc = openedDocRef.current?.doc
        if (doc?.lost?.()) return
        doc?.dropRecovery?.()
        await client.recoveryDiscard(docKey).catch(() => {})
      },
      onResetAiMemory: (_prev, nextDocKey) => {
        resetAiForDocument(nextDocKey)
      },
      onSessionChanged: (next) => {
        setActiveDoc(next)
      },
    })
  }

  /** Refusal of a file whose format no registered editor opens (spec: open gate). */
  const notifyNotOpenable = useCallback(
    (error?: unknown) => {
      const key = documentOpenErrorKey(error) ?? 'formatNotOpenable'
      showToast({ message: translateMobile(langRef.current, key), tone: 'error' })
    },
    [showToast],
  )

  const openLoadedSessionRef = useRef<(session: MobileDocSession) => Promise<boolean>>(
    async () => false,
  )

  const reopenLostRef = useRef<() => Promise<void>>(async () => {})

  /**
   * What App lends an open document (reads the latest state through refs). What it says about itself
   * counts only while it is the open one: a save may end after another document was opened.
   */
  const editorHostOf = useCallback(
    (opening: number, client: MobileClient): EditorHost => ({
      client,
      markDirty: (dirty) => {
        if (openSeqRef.current === opening) sessionControllerRef.current?.markDirty(dirty)
      },
      updateSession: (meta) => {
        knowSession(meta.session)
        if (openSeqRef.current === opening)
          sessionControllerRef.current?.updateSessionMetadata(meta)
      },
      setNotice: (text) => {
        if (openSeqRef.current === opening) setNoticeBanner(text)
      },
      showToast: (input) => showToast(input),
      dismissToast: (id) => {
        if (openSeqRef.current === opening) dismissToast(id)
      },
      contentChanged: () => {
        if (openSeqRef.current === opening) setContentVersion((version) => version + 1)
      },
      refreshHome: () => refreshHomeData(),
      openSession: async (session) => {
        await openLoadedSessionRef.current(session)
      },
      reopen: () => reopenLostRef.current(),
      translate: (key, params) => translateMobile(langRef.current, key, params),
      windowClass: () => windowClassRef.current,
    }),
    [dismissToast, knowSession, refreshHomeData, showToast],
  )

  const openLoadedSession = useCallback(
    async (
      session: MobileDocSession,
      options?: {
        isUntitled?: boolean
        recoveryBytesBase64?: string
        returnToSettingsTab?: boolean
        /** Only in place of this opening (a lost document opened again). */
        replaces?: number
      },
    ): Promise<boolean> => {
      const gone = () =>
        options?.replaces !== undefined &&
        (openSeqRef.current !== options.replaces || !openedDocRef.current)
      knowSession(session)
      const controller = sessionControllerRef.current!
      const discardStaged = () => {
        // a lost document is opened again in its own session, which it keeps when that fails
        if (session.sessionId === activeDocRef.current?.session.sessionId) return
        void discardMobileSession(client, session.sessionId).catch(() => {})
      }
      const kind = findEditorKind(session.format)
      if (!kind) {
        discardStaged()
        notifyNotOpenable()
        return false
      }
      if (!(await confirmEditorOn(kind, client))) {
        discardStaged()
        return false
      }
      const isUntitled =
        options?.isUntitled ?? (!session.writable && !session.ephemeral && !session.uriHint)

      const lease: DocumentLease = { ended: false }
      const docClient = documentClient(client, lease, savesAsRef.current)
      let opened: Awaited<ReturnType<EditorKind['open']>>
      try {
        opened = await kind.open({
          session,
          client: docClient,
          isUntitled,
          lang: langRef.current,
          recoveryBytesBase64: options?.recoveryBytesBase64,
        })
      } catch (err) {
        discardStaged()
        // the editor asked something while opening (e.g. a password) and the user cancelled
        if (isMobileCommandError(err) && err.code === 'USER_CANCELLED') return false
        throw err
      }

      await openedDocRef.current?.doc.changesKnown?.()
      await settleWrites()
      const outcome = gone()
        ? { switched: false }
        : await controller.switchTo(async () => {
            await settleWrites()
            if (gone()) return null
            // from here on the document before this one has nothing more to say
            openSeqRef.current += 1
            if (openedDocRef.current) openedDocRef.current.lease.ended = true
            return {
              session,
              encrypted: opened.encrypted,
              distribution: opened.distribution,
              trackingDropped: opened.trackingDropped,
              isUntitled,
            }
          })
      if (!outcome.switched) {
        opened.discard?.()
        discardStaged()
        return false
      }
      const seq = openSeqRef.current
      afterSavesAs(() => {
        const now = controller.getActive()
        if (openSeqRef.current !== seq || !now) return
        void commitMobileSession(client, now.session.sessionId).catch(() => {})
      })
      openedDocRef.current?.doc.dispose?.()
      const next: OpenedDocument = {
        kind,
        doc: opened.start(editorHostOf(seq, docClient)),
        seq,
        lease,
      }
      openedDocRef.current = next
      setOpenedDoc(next)
      // a read-only kind or document opens in view mode, even when untitled
      setMode(
        kind.editable && next.doc.editable !== false ? initialDocumentMode({ isUntitled }) : 'view',
      )
      setNoticeBanner(opened.noticeKey ? translateMobile(langRef.current, opened.noticeKey) : null)
      setScreen('editor')
      setSettingsTabOpen(false)
      returnToSettingsTabRef.current = options?.returnToSettingsTab ?? false
      await refreshHomeData()
      return true
    },
    [
      afterSavesAs,
      client,
      editorHostOf,
      knowSession,
      notifyNotOpenable,
      refreshHomeData,
      settleWrites,
    ],
  )
  openLoadedSessionRef.current = openLoadedSession

  // Initial load + external Share-In / Open-With intent check.
  useEffect(() => {
    let mounted = true
    void (async () => {
      // The home's lists and the AI state load beside: a received document does not wait for them.
      void refreshHomeData()
      void refreshAiState()
      const [loadedPrefs] = await Promise.all([
        client.getAppPrefs().catch(() => DEFAULT_PREFS),
        // the open gate: only the registered editors' formats open
        client.setOpenableExtensions(openableExtensions()).catch(() => {}),
      ])
      if (!mounted) return
      const resolvedLang = resolveInitialLang(loadedPrefs.lang)
      langRef.current = resolvedLang
      setPrefs({ ...loadedPrefs, lang: resolvedLang })

      await receiveIncomingDocument(
        client,
        (session) => openLoadedSession(session, { isUntitled: false }),
        (key) => showToast({ message: translateMobile(langRef.current, key), tone: 'error' }),
      )
    })()
    return () => {
      mounted = false
    }
  }, [client, openLoadedSession, refreshAiState, refreshHomeData, showToast])

  // Write recovery copy on idle, periodic tick, and backgrounding; cancel active AI stream on hide.
  const writeRecoveryNow = useCallback(async () => {
    const doc = activeDocRef.current
    if (!doc || !doc.dirty || doc.encrypted || doc.distribution) return
    const opened = openedDocRef.current
    // a kind without a recovery copy writes none
    if (!opened?.doc.writeRecovery) return
    await copyForRecovery(opened.seq, doc.session.docKey, async () => {
      const now = sessionControllerRef.current?.getActive()
      // still the document, and still changed, when it is made once more
      if (openedDocRef.current !== opened || !now?.dirty) return
      await opened.doc.writeRecovery?.(now)
    })
  }, [copyForRecovery])
  writeRecoveryRef.current = writeRecoveryNow

  useEffect(() => {
    if (!activeDoc?.dirty) return
    const idleTimer = setTimeout(() => {
      void writeRecoveryNow()
    }, RECOVERY_IDLE_MS)
    const periodic = setInterval(() => {
      void writeRecoveryNow()
    }, RECOVERY_PERIODIC_MS)
    return () => {
      clearTimeout(idleTimer)
      clearInterval(periodic)
    }
  }, [activeDoc?.dirty, contentVersion, writeRecoveryNow])

  useEffect(() => {
    if (typeof document === 'undefined') return
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        cancelAiRun()
        void writeRecoveryNow()
      }
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [cancelAiRun, writeRecoveryNow])

  const handleCreateNew = useCallback(
    async (format: MobileDocFormat) => {
      const session = await client.createUntitledSession(format)
      await openLoadedSession(session, { isUntitled: true })
    },
    [client, openLoadedSession],
  )

  const openSettingsFromHome = useCallback(() => {
    void refreshAiState()
    void refreshHomeData()
    setScreen('settings')
  }, [refreshAiState, refreshHomeData])

  const openSettingsTab = useCallback(() => {
    void refreshAiState()
    void refreshHomeData()
    setSettingsTabOpen(true)
  }, [refreshAiState, refreshHomeData])

  /** What the home's tabs and sheets (T6, T3) may ask of the app. */
  const homeHost = useMemo<HomeHost>(
    () => ({
      client,
      openSession: async (session) => {
        await openLoadedSession(session)
      },
      createNew: (format) => handleCreateNew(format),
      showToast: (input) => showToast(input),
      refreshHome: refreshHomeData,
      openSettings: openSettingsFromHome,
      openUntitledCopy: async ({ format, name, bytesBase64 }) => {
        const kind = findEditorKind(format)
        if (!kind) {
          notifyNotOpenable()
          return false
        }
        const session = await client.createUntitledSession(kind.recoveryFormat(format))
        const switched = await openLoadedSession(
          { ...session, name },
          { isUntitled: true, recoveryBytesBase64: bytesBase64 },
        )
        if (switched) sessionControllerRef.current?.markDirty(true)
        return switched
      },
    }),
    [
      client,
      handleCreateNew,
      notifyNotOpenable,
      openLoadedSession,
      openSettingsFromHome,
      refreshHomeData,
      showToast,
    ],
  )

  const handlePickOpenFile = useCallback(async () => {
    try {
      const session = await client.pickOpenFile(openableExtensions())
      setPermissionDeniedRecentId(null)
      await openLoadedSession(session, { isUntitled: false })
    } catch (err) {
      if (isMobileCommandError(err) && err.code === 'USER_CANCELLED') return
      if (documentOpenErrorKey(err)) {
        notifyNotOpenable(err)
        return
      }
      setNoticeBanner(err instanceof Error ? err.message : String(err))
    }
  }, [client, notifyNotOpenable, openLoadedSession])

  const handleOpenRecent = useCallback(
    async (entry: RecentDocEntry) => {
      try {
        const session = await client.openRecentDoc(entry.id)
        setPermissionDeniedRecentId(null)
        await openLoadedSession(session, { isUntitled: false })
      } catch (err) {
        if (isMobileCommandError(err) && err.code === 'PERMISSION_DENIED') {
          setPermissionDeniedRecentId(entry.id)
          return
        }
        if (documentOpenErrorKey(err)) {
          notifyNotOpenable(err)
          return
        }
        setNoticeBanner(err instanceof Error ? err.message : String(err))
      }
    },
    [client, notifyNotOpenable, openLoadedSession],
  )

  const handleRemoveRecent = useCallback(
    async (id: string) => {
      await client.removeRecentDoc(id).catch(() => {})
      setPermissionDeniedRecentId((prev) => (prev === id ? null : prev))
      await refreshHomeData()
    },
    [client, refreshHomeData],
  )

  const handleRestoreRecovery = useCallback(
    async (entry: RecoveryEntry) => {
      try {
        const bytesBase64 = await client.recoveryRead(entry.docKey)
        const kind = findEditorKind(entry.format)
        if (!kind) {
          notifyNotOpenable()
          return
        }
        const session = await client.createUntitledSession(kind.recoveryFormat(entry.format))
        const switched = await openLoadedSession(
          { ...session, name: entry.title },
          { isUntitled: true, recoveryBytesBase64: bytesBase64 },
        )
        if (switched) sessionControllerRef.current?.markDirty(true)
      } catch (err) {
        if (!documentOpenErrorKey(err)) throw err
        notifyNotOpenable(err)
      }
    },
    [client, notifyNotOpenable, openLoadedSession],
  )

  const handleDiscardRecovery = useCallback(
    async (docKey: string) => {
      await client.recoveryDiscard(docKey).catch(() => {})
      await refreshHomeData()
    },
    [client, refreshHomeData],
  )

  const handleBackFromEditor = useCallback(
    async (opening = openedDocRef.current?.seq) => {
      // what is asked and waited for on the way may end after another document was opened
      const stillOpen = () =>
        openedDocRef.current?.seq === opening && openSeqRef.current === opening
      await settleWrites()
      if (!stillOpen()) return
      const closingSessionId = sessionControllerRef.current!.getActive()?.session.sessionId ?? null
      const outcome = await sessionControllerRef.current!.closeActive(stillOpen)
      if (outcome.switched) {
        if (closingSessionId) {
          afterSavesAs(() => {
            void discardMobileSession(client, closingSessionId).catch(() => {})
          })
        }
        if (openedDocRef.current) openedDocRef.current.lease.ended = true
        openedDocRef.current?.doc.dispose?.()
        openedDocRef.current = null
        setOpenedDoc(null)
        setScreen('home')
        setNoticeBanner(null)
        if (returnToSettingsTabRef.current) {
          returnToSettingsTabRef.current = false
          openSettingsTab()
        } else {
          await refreshHomeData()
        }
      }
    },
    [afterSavesAs, client, openSettingsTab, refreshHomeData, settleWrites],
  )

  reopenLostRef.current = async () => {
    const lost = openedDocRef.current
    if (!lost?.doc.lost?.()) return
    await settleWrites()
    const doc = sessionControllerRef.current!.getActive()
    if (!doc || openedDocRef.current !== lost) return
    const { docKey } = doc.session
    const atHome =
      doc.isUntitled ||
      (doc.dirty &&
        (await client
          .recoveryList()
          .then((entries) => entries.some((entry) => entry.docKey === docKey))
          .catch(() => true)))
    if (openedDocRef.current !== lost) return
    if (atHome) {
      // the home asks what is to become of a recovery copy
      await handleBackFromEditor(lost.seq)
      return
    }
    try {
      await openLoadedSession(doc.session, {
        isUntitled: false,
        replaces: lost.seq,
        // the same document: closing it goes where it would have gone
        returnToSettingsTab: returnToSettingsTabRef.current,
      })
    } catch {
      showToast({ message: translateMobile(langRef.current, 'incomingOpenFailed'), tone: 'error' })
    }
  }

  const handleShare = useCallback(async () => {
    const doc = activeDocRef.current
    if (!doc) return
    await openedDocRef.current?.doc.share(doc)
  }, [])

  const exportingPdfRef = useRef(false)
  const runPdfAction = useCallback(
    async (target: 'print' | 'share') => {
      const doc = activeDocRef.current
      const opened = openedDocRef.current
      if (!doc || !opened?.doc.exportPdf || exportingPdfRef.current) return
      if (doc.encrypted || doc.distribution) {
        showToast({
          message: translateMobile(langRef.current, 'homePrintProtected'),
          tone: 'error',
        })
        return
      }
      exportingPdfRef.current = true
      try {
        showToast(translateMobile(langRef.current, 'homePdfExportWorking'))
        const exported = await opened.doc.exportPdf(doc, target)
        if (!exported) return
        const printBridge = await import('@genoffice/mobile-bridge/print')
        if (exported.kind === 'session-original') {
          if (target === 'print') {
            await printBridge.printSessionPdf(client, doc.session.sessionId)
          } else {
            await opened.doc.share(doc)
          }
        } else if (target === 'print') {
          await printBridge.printPdfBytes(client, {
            sessionId: doc.session.sessionId,
            suggestedName: exported.fileName,
            bytes: exported.bytes,
          })
          if (exported.noticeKey) {
            showToast(translateMobile(langRef.current, exported.noticeKey))
          }
        } else {
          await printBridge.sharePdfBytes(client, {
            sessionId: doc.session.sessionId,
            suggestedName: exported.fileName,
            bytes: exported.bytes,
          })
          if (exported.noticeKey) {
            showToast(translateMobile(langRef.current, exported.noticeKey))
          }
        }
      } catch (err) {
        if (isMobileCommandError(err)) {
          if (err.code === 'USER_CANCELLED') return
          if (err.code === 'PASSWORD_PROTECTED') {
            showToast({
              message: translateMobile(langRef.current, 'homePrintProtected'),
              tone: 'error',
            })
            return
          }
          if (err.messageKey === 'mobile.print.tooLarge') {
            showToast({
              message: translateMobile(langRef.current, 'homePrintTooLarge'),
              tone: 'error',
            })
            return
          }
        }
        showToast({
          message: translateMobile(
            langRef.current,
            target === 'print' ? 'homePrintFailed' : 'homePdfExportFailed',
          ),
          tone: 'error',
        })
      } finally {
        exportingPdfRef.current = false
      }
    },
    [client, showToast],
  )

  const handleUpdatePrefs = useCallback(
    async (patch: MobileAppPrefsPatch) => {
      const updated = await client.setAppPrefs(patch)
      const resolvedLang = resolveInitialLang(updated.lang)
      langRef.current = resolvedLang
      setPrefs({ ...updated, lang: resolvedLang })
    },
    [client],
  )

  /** A backup action that failed; a cancelled file picker says nothing. */
  const notifyBackupError = (err: unknown) => {
    const key = homeActErrorKeyOf(err)
    if (key) showToast({ message: translateMobile(langRef.current, key), tone: 'error' })
  }

  const handleRestoreBackup = async (
    backupId: string,
    target: MobileRestoreTarget,
    returnToSettingsTab: boolean,
  ) => {
    try {
      const res = await client.hwpBackupRestore(backupId, target)
      await refreshHomeData()
      if (res.session) {
        await openLoadedSession(res.session, { isUntitled: false, returnToSettingsTab })
      }
    } catch (err) {
      notifyBackupError(err)
    }
  }

  const settingsProps = {
    prefs,
    ...ai.settingsProps,
    backups,
    onUpdatePrefs: (patch: MobileAppPrefsPatch) => void handleUpdatePrefs(patch),
    onDeleteBackup: async (backupId: string) => {
      try {
        await client.hwpBackupDelete(backupId)
        await refreshHomeData()
      } catch (err) {
        notifyBackupError(err)
      }
    },
    aiSlot: ai.settingsSlot,
  }

  const ActiveWorkspace = openedDoc?.doc.Workspace ?? null

  return (
    <MobileLocaleProvider lang={lang}>
      <BackStackProvider>
        {screen === 'home' && (
          <HomeScreen
            recentDocs={recentDocs}
            recoveryEntries={recoveryEntries}
            permissionDeniedRecentId={permissionDeniedRecentId}
            defaultHwpFormat={prefs.hwpDefaultFormat}
            onCreateNew={(fmt) => void handleCreateNew(fmt)}
            onOpenFile={() => void handlePickOpenFile()}
            onOpenRecent={(entry) => void handleOpenRecent(entry)}
            onRemoveRecent={(id) => void handleRemoveRecent(id)}
            onRestoreRecovery={(entry) => void handleRestoreRecovery(entry)}
            onDiscardRecovery={(docKey) => void handleDiscardRecovery(docKey)}
            onOpenSettings={openSettingsFromHome}
            settingsTab={{
              open: settingsTabOpen,
              onOpen: openSettingsTab,
              onClose: () => setSettingsTabOpen(false),
              render: (goToRecent) => (
                <SettingsContent
                  {...settingsProps}
                  onReplayGuide={goToRecent}
                  onRestoreBackup={(backupId, target) =>
                    handleRestoreBackup(backupId, target, true)
                  }
                />
              ),
            }}
            host={homeHost}
          />
        )}

        {screen === 'settings' && (
          <SettingsScreen
            {...settingsProps}
            onBack={() => setScreen(activeDoc ? 'editor' : 'home')}
            onRestoreBackup={(backupId, target) => handleRestoreBackup(backupId, target, false)}
          />
        )}

        {screen !== 'home' && activeDoc && openedDoc && ActiveWorkspace && (
          <EditorLayer key={openedDoc.seq} covered={screen === 'settings'}>
            <ActiveWorkspace
              frame={{
                client,
                docTitle: activeDoc.session.name,
                docFormat: activeDoc.session.format,
                saveState: editorSaveState(savingSeq === openedDoc.seq, activeDoc.dirty),
                mode,
                canEdit: canEditActive,
                aiEnabled:
                  prefs.aiEnabled && openedDoc.kind.hasAi && openedDoc.doc.aiAvailable !== false,
                noticeBanner,
                onDismissNotice: () => setNoticeBanner(null),
                onBack: () => void handleBackFromEditor(),
                onEnterEdit: enterEdit,
                onDone: () => void handleDone(),
                onExitEdit: () => setMode('view'),
                onSave: () => void runSave(activeDoc, false),
                ...(openedDoc.kind.editable && typeof openedDoc.doc.save === 'function'
                  ? { onSaveAs: () => void runSave(activeDoc, true) }
                  : {}),
                onShare: () => void handleShare(),
                ...(typeof openedDoc.doc.exportPdf === 'function'
                  ? {
                      onPrint: () => void runPdfAction('print'),
                      ...(activeDoc.session.format !== 'pdf'
                        ? { onSharePdf: () => void runPdfAction('share') }
                        : {}),
                      ...(openedDoc.doc.exportPdfScope
                        ? { printScope: openedDoc.doc.exportPdfScope }
                        : {}),
                    }
                  : {}),
                onOpenBackups: () => {
                  void refreshHomeData()
                  setScreen('settings')
                },
                aiPanelContent: ai.panel,
              }}
              mode={mode}
              canEdit={canEditActive}
              lang={lang}
              theme={prefs.theme}
            />
          </EditorLayer>
        )}

        <UnsavedModal
          open={unsavedPromptDoc !== null}
          docTitle={unsavedPromptDoc ?? ''}
          onChoice={resolveUnsavedChoice}
        />
        <HomeAppLayer
          host={homeHost}
          screen={screen}
          settingsTabOpen={settingsTabOpen}
          activeDoc={activeDoc}
          mode={mode}
        />
        <ToastHost toast={toast} onDismiss={dismissToast} />
      </BackStackProvider>
    </MobileLocaleProvider>
  )
}
