/**
 * Full-screen Document Scan layer (mobile v2 track V2, design doc 3.2).
 *
 * Orchestrates capability check -> optional Android first-use ML Kit notice -> OS document
 * scanner (or photo import fallback) -> review & output options -> processing (on-device OCR
 * + PDF/JPEG/text creation with screen kept awake) -> result sheet, with every layer wired to
 * `useBackLayer` and immediate temporary-session cleanup on close.
 */
import {
  checkScanCapability,
  discardScanSession,
  importScanImage,
  isScanOfflineModelError,
  isScanUnsupportedError,
  launchDocumentScanner,
  readScanPage,
  recognizeScanPageText,
  saveScanResultCopy,
  shareScanResult,
  type ScanCapability,
  type ScanImportImagePayload,
  type ScanImportImageResult,
  type ScanLaunchResult,
  type ScanOcrLine,
  type ScanResultPayload,
} from '@genoffice/mobile-bridge/scan'
import { bytesToBase64 } from '@genoffice/mobile-bridge/pdf-tools'
import { isMobileCommandError, type MobileDocFormat } from '@genoffice/mobile-bridge/transport'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type ReactNode,
} from 'react'
import { IconBack } from '../../components/MobileIcons'
import { Button, IconButton, LinearProgress, Spinner, iconPx } from '../../ds'
import type { HomeHost } from '../../home/homeHost'
import { useKeepScreenOn } from '../../home/keepScreenOn'
import { getHomePrefs, updateHomePrefs } from '../../home/prefsStore'
import { useMobileLocale, type MobileStringKey } from '../../i18n'
import { useBackLayer } from '../../shell/backStack'
import { useEditorOpens } from '../env'
import { ConfirmDialog } from '../flow/ConfirmDialog'
import { ScanNoticeSheet } from './ScanNoticeSheet'
import { ScanResultSheet } from './ScanResultSheet'
import { ScanReviewStep } from './ScanReviewStep'
import { ScanUnavailableView, type ScanFallbackKind } from './ScanUnavailableView'
import {
  buildScanOutput,
  defaultScanBaseName,
  zipScanFiles,
  type ScanBuildOptions,
  type ScanBuildOutcome,
  type ScanOutputFormat,
  type ScanResultFile,
  type ScanReviewPage,
  type ScanRotation,
} from './scanEngine'
import './scan.css'

/** Recorded in `prefs.tipsSeen` once the user accepts Android's first-use ML Kit notice. */
export const SCAN_MLKIT_NOTICE_TIP_ID = 'scanMlKitNotice:v1'

type HostWithCopy = HomeHost & {
  openUntitledCopy?(params: {
    format: MobileDocFormat
    name: string
    bytesBase64: string
  }): Promise<boolean | void>
}

/** Test / preview dependency injection hooks for ScanFlow. */
export interface ScanEnv {
  readonly checkCapability?: (host: HomeHost) => Promise<ScanCapability>
  readonly launchScanner?: (
    host: HomeHost,
    options?: { readonly sessionId?: string; readonly maxPages?: number },
  ) => Promise<ScanLaunchResult>
  readonly importImage?: (
    host: HomeHost,
    payload: ScanImportImagePayload,
  ) => Promise<ScanImportImageResult>
  readonly readPage?: (host: HomeHost, sessionId: string, pageId: string) => Promise<Uint8Array>
  readonly recognizePage?: (
    host: HomeHost,
    sessionId: string,
    pageId: string,
    preferredLangs?: readonly string[],
  ) => Promise<ScanOcrLine[]>
  readonly discardSession?: (host: HomeHost, sessionId: string) => Promise<{ ok: boolean }>
  readonly saveCopy?: (host: HomeHost, payload: ScanResultPayload) => Promise<{ name: string }>
  readonly share?: (host: HomeHost, payload: ScanResultPayload) => Promise<{ ok: boolean }>
  readonly buildOutput?: (options: ScanBuildOptions) => Promise<ScanBuildOutcome>
  readonly pickPhotos?: () => Promise<readonly File[] | null>
  readonly initialPhase?: Phase
  readonly initialCapability?: ScanCapability
  readonly initialPages?: readonly ScanReviewPage[]
  readonly initialResults?: readonly ScanResultFile[]
  readonly initialFallback?: ScanFallbackKind
  readonly initialProgress?: {
    readonly stage: 'ocr' | 'build'
    readonly done: number
    readonly total: number
  }
}

const ScanEnvContext = createContext<ScanEnv>({})

export function ScanEnvProvider({
  value,
  children,
}: {
  readonly value: ScanEnv
  readonly children: ReactNode
}) {
  return <ScanEnvContext.Provider value={value}>{children}</ScanEnvContext.Provider>
}

type Phase = 'checking' | 'notice' | 'scanning' | 'unavailable' | 'review' | 'processing' | 'result'

type ConfirmState =
  | { readonly kind: 'stop' }
  | { readonly kind: 'discard-close' }
  | { readonly kind: 'discard-open'; readonly index: number }
  | { readonly kind: 'offline-ocr' }

export interface ScanFlowProps {
  readonly host: HomeHost
  readonly onClose: () => void
}

const isCancelled = (err: unknown) => isMobileCommandError(err) && err.code === 'USER_CANCELLED'
const isPermissionDenied = (err: unknown) =>
  isMobileCommandError(err) && err.code === 'PERMISSION_DENIED'

function preferredOcrLangsFor(uiLang: string): string[] {
  const map: Record<string, string> = {
    ko: 'ko-KR',
    en: 'en-US',
    ja: 'ja-JP',
    zh: 'zh-Hans',
    'zh-TW': 'zh-Hant',
    de: 'de-DE',
    fr: 'fr-FR',
    es: 'es-ES',
    it: 'it-IT',
    pt: 'pt-BR',
    ru: 'ru-RU',
    vi: 'vi-VN',
  }
  const langs: string[] = []
  const primary = map[uiLang]
  if (primary) langs.push(primary)
  for (const fallback of ['ko-KR', 'en-US']) {
    if (!langs.includes(fallback)) langs.push(fallback)
  }
  return langs
}

async function prepareImportedPhoto(
  file: File,
): Promise<{ bytes: Uint8Array; width: number; height: number; thumbBase64: string }> {
  const raw = new Uint8Array(await file.arrayBuffer())
  if (typeof document === 'undefined' || typeof createImageBitmap === 'undefined') {
    return { bytes: raw, width: 1240, height: 1754, thumbBase64: '' }
  }
  try {
    const bitmap = await createImageBitmap(file)
    try {
      const maxEdge = 2480
      const longest = Math.max(bitmap.width, bitmap.height)
      const scale = longest > maxEdge ? maxEdge / longest : 1
      const w = Math.max(1, Math.round(bitmap.width * scale))
      const h = Math.max(1, Math.round(bitmap.height * scale))

      let jpegBytes = raw
      const isJpeg =
        file.type === 'image/jpeg' || (raw.length >= 2 && raw[0] === 0xff && raw[1] === 0xd8)
      if (!isJpeg || scale < 1) {
        const canvas = document.createElement('canvas')
        canvas.width = w
        canvas.height = h
        const ctx = canvas.getContext('2d')
        if (ctx) {
          ctx.drawImage(bitmap, 0, 0, w, h)
          const blob = await new Promise<Blob | null>((resolve) =>
            canvas.toBlob(resolve, 'image/jpeg', 0.88),
          )
          if (blob) jpegBytes = new Uint8Array(await blob.arrayBuffer())
        }
      }

      const thumbMax = 320
      const tScale = Math.min(1, thumbMax / Math.max(bitmap.width, bitmap.height))
      const tw = Math.max(1, Math.round(bitmap.width * tScale))
      const th = Math.max(1, Math.round(bitmap.height * tScale))
      let thumbBase64 = ''
      const tCanvas = document.createElement('canvas')
      tCanvas.width = tw
      tCanvas.height = th
      const tCtx = tCanvas.getContext('2d')
      if (tCtx) {
        tCtx.drawImage(bitmap, 0, 0, tw, th)
        const tBlob = await new Promise<Blob | null>((resolve) =>
          tCanvas.toBlob(resolve, 'image/jpeg', 0.8),
        )
        if (tBlob) thumbBase64 = bytesToBase64(new Uint8Array(await tBlob.arrayBuffer()))
      }
      return { bytes: jpegBytes, width: w, height: h, thumbBase64 }
    } finally {
      bitmap.close()
    }
  } catch {
    return { bytes: raw, width: 1240, height: 1754, thumbBase64: '' }
  }
}

function nextRotation(rot: ScanRotation): ScanRotation {
  return ((rot + 90) % 360) as ScanRotation
}

function formatOfResultFile(file: ScanResultFile): MobileDocFormat | null {
  if (file.mime === 'application/pdf') return 'pdf'
  if (file.mime === 'text/plain') return 'txt'
  if (file.mime === 'text/markdown') return 'md'
  return null
}

export default function ScanFlowScreen({ host, onClose }: ScanFlowProps) {
  const { t, lang } = useMobileLocale()
  const env = useContext(ScanEnvContext)
  const editorOpens = useEditorOpens()
  const copyHost = host as HostWithCopy

  const mountedRef = useRef(true)
  const sessionIdRef = useRef<string | null>(null)
  const nextPageKeyRef = useRef(1)
  const abortRef = useRef<AbortController | null>(null)
  const photoInputRef = useRef<HTMLInputElement | null>(null)
  const pendingPhotoModeRef = useRef<{ bypassMlKit: boolean } | null>(null)
  const zipRef = useRef<ScanResultFile | null>(null)

  const [phase, setPhase] = useState<Phase>(env.initialPhase ?? 'checking')
  const [capability, setCapability] = useState<ScanCapability | null>(env.initialCapability ?? null)
  const [fallbackReason, setFallbackReason] = useState<ScanFallbackKind>(
    env.initialFallback ?? 'unsupportedPlatform',
  )
  const [mlKitBypassed, setMlKitBypassed] = useState(false)
  const [pages, setPages] = useState<readonly ScanReviewPage[]>(env.initialPages ?? [])
  const [selectedIndex, setSelectedIndex] = useState(0)
  const [fileName, setFileName] = useState(() => defaultScanBaseName(t('scanDefaultNamePrefix')))
  const [format, setFormat] = useState<ScanOutputFormat>('pdf')
  const [ocrEnabled, setOcrEnabled] = useState(true)
  const [reviewError, setReviewError] = useState<MobileStringKey | null>(null)
  const [progress, setProgress] = useState<{
    readonly stage: 'ocr' | 'build'
    readonly done: number
    readonly total: number
  }>(env.initialProgress ?? { stage: 'ocr', done: 0, total: 1 })
  const [results, setResults] = useState<readonly ScanResultFile[] | null>(
    env.initialResults ?? null,
  )
  const [handled, setHandled] = useState<ReadonlySet<number>>(new Set())
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState<ConfirmState | null>(null)

  useKeepScreenOn(host.client, phase === 'processing')

  const cleanupSession = useCallback(() => {
    const sid = sessionIdRef.current
    sessionIdRef.current = null
    if (!sid) return
    const discard = env.discardSession ?? ((h, id) => discardScanSession(h.client, id))
    void discard(host, sid).catch(() => undefined)
  }, [env.discardSession, host])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      abortRef.current?.abort()
      cleanupSession()
    }
  }, [cleanupSession])

  const closeCleanly = useCallback(() => {
    abortRef.current?.abort()
    cleanupSession()
    onClose()
  }, [cleanupSession, onClose])

  const pagesRef = useRef(pages)
  pagesRef.current = pages

  const startNativeScan = useCallback(
    async (cap: ScanCapability, append: boolean) => {
      if (!cap.scannerSupported) {
        setFallbackReason(cap.unavailableReason ?? 'unsupportedPlatform')
        setPhase(pagesRef.current.length > 0 ? 'review' : 'unavailable')
        return
      }
      setPhase('scanning')
      const launch = env.launchScanner ?? ((h, opts) => launchDocumentScanner(h.client, opts))
      try {
        const res = await launch(host, {
          ...(append && sessionIdRef.current ? { sessionId: sessionIdRef.current } : {}),
        })
        if (!mountedRef.current) {
          const discard = env.discardSession ?? ((h, id) => discardScanSession(h.client, id))
          void discard(host, res.sessionId).catch(() => undefined)
          return
        }
        sessionIdRef.current = res.sessionId
        const added: ScanReviewPage[] = res.pages.map((p) => ({
          id: `scan-p-${nextPageKeyRef.current++}`,
          pageId: p.pageId,
          width: p.width,
          height: p.height,
          rotation: 0,
          thumbBase64: p.thumbBase64,
        }))
        if (added.length === 0) {
          if (pagesRef.current.length === 0) closeCleanly()
          else setPhase('review')
          return
        }
        setPages((prev) => (append ? [...prev, ...added] : added))
        setSelectedIndex(append ? pagesRef.current.length : 0)
        setReviewError(null)
        setResults(null)
        zipRef.current = null
        setPhase('review')
      } catch (err) {
        if (!mountedRef.current) return
        if (isCancelled(err)) {
          if (pagesRef.current.length === 0) closeCleanly()
          else setPhase('review')
          return
        }
        if (isPermissionDenied(err)) {
          setFallbackReason('permissionDenied')
          setPhase(pagesRef.current.length > 0 ? 'review' : 'unavailable')
          return
        }
        if (isScanOfflineModelError(err)) {
          setFallbackReason('offlineScanner')
          setPhase(pagesRef.current.length > 0 ? 'review' : 'unavailable')
          return
        }
        if (isScanUnsupportedError(err)) {
          setFallbackReason(cap.unavailableReason ?? 'unsupportedPlatform')
          setPhase(pagesRef.current.length > 0 ? 'review' : 'unavailable')
          return
        }
        host.showToast({ message: t('scanErrFailed'), tone: 'error' })
        if (pagesRef.current.length === 0) closeCleanly()
        else setPhase('review')
      }
    },
    [closeCleanly, env.discardSession, env.launchScanner, host, t],
  )

  // Initial capability check on mount unless a preview/test supplied an initial phase.
  useEffect(() => {
    if (env.initialPhase) return
    let cancelled = false
    const check = env.checkCapability ?? ((h) => checkScanCapability(h.client))
    void check(host)
      .then((cap) => {
        if (cancelled || !mountedRef.current) return
        setCapability(cap)
        setOcrEnabled(cap.ocrSupported)
        const seenNotice = getHomePrefs().tipsSeen.includes(SCAN_MLKIT_NOTICE_TIP_ID)
        if (cap.usesMlKit && !seenNotice) {
          setPhase('notice')
          return
        }
        if (!cap.scannerSupported) {
          setFallbackReason(cap.unavailableReason ?? 'unsupportedPlatform')
          setPhase('unavailable')
          return
        }
        void startNativeScan(cap, false)
      })
      .catch(() => {
        if (cancelled || !mountedRef.current) return
        setFallbackReason('unsupportedPlatform')
        setPhase('unavailable')
      })
    return () => {
      cancelled = true
    }
  }, [env.checkCapability, env.initialPhase, host, startNativeScan])

  const ocrAllowed = Boolean(capability?.ocrSupported) && !mlKitBypassed
  const canScanMore = Boolean(capability?.scannerSupported) && !mlKitBypassed
  const ios15LatinOnly =
    capability?.platform === 'ios' && capability.ocrSupported && !capability.koreanOcrSupported

  const ingestPickedPhotos = useCallback(
    async (files: readonly File[], bypassMlKit: boolean) => {
      if (files.length === 0) {
        if (pagesRef.current.length === 0 && phase === 'notice') closeCleanly()
        return
      }
      const nextBypass = mlKitBypassed || bypassMlKit
      if (nextBypass) {
        setMlKitBypassed(true)
        setOcrEnabled(false)
        setFormat((cur) => (cur === 'txt' || cur === 'md' ? 'pdf' : cur))
      }
      const canUseNativeSession = Boolean(capability?.ocrSupported) && !nextBypass
      const importFn = env.importImage ?? ((h, payload) => importScanImage(h.client, payload))
      const added: ScanReviewPage[] = []
      try {
        for (const file of files) {
          const prepared = await prepareImportedPhoto(file)
          if (canUseNativeSession) {
            const imported = await importFn(host, {
              ...(sessionIdRef.current ? { sessionId: sessionIdRef.current } : {}),
              bytes: prepared.bytes,
              width: prepared.width,
              height: prepared.height,
              thumbBase64: prepared.thumbBase64,
            })
            sessionIdRef.current = imported.sessionId
            added.push({
              id: `scan-p-${nextPageKeyRef.current++}`,
              pageId: imported.page.pageId,
              width: imported.page.width,
              height: imported.page.height,
              rotation: 0,
              thumbBase64: imported.page.thumbBase64,
            })
          } else {
            const localId = `inline-${nextPageKeyRef.current++}.jpg`
            added.push({
              id: `scan-p-${nextPageKeyRef.current++}`,
              pageId: localId,
              width: prepared.width,
              height: prepared.height,
              rotation: 0,
              thumbBase64: prepared.thumbBase64,
              inlineBytes: prepared.bytes,
            })
          }
        }
      } catch {
        if (mountedRef.current) {
          host.showToast({ message: t('scanErrImportFailed'), tone: 'error' })
        }
        return
      }
      if (!mountedRef.current || added.length === 0) return
      const prevLen = pagesRef.current.length
      setPages((prev) => [...prev, ...added])
      setSelectedIndex(prevLen)
      setReviewError(null)
      setResults(null)
      zipRef.current = null
      setPhase('review')
    },
    [capability?.ocrSupported, closeCleanly, env.importImage, host, mlKitBypassed, phase, t],
  )

  const openPhotoPicker = useCallback(
    async (bypassMlKit: boolean) => {
      if (env.pickPhotos) {
        const picked = await env.pickPhotos()
        if (!mountedRef.current) return
        if (!picked || picked.length === 0) {
          if (pagesRef.current.length === 0 && phase === 'notice') closeCleanly()
          return
        }
        await ingestPickedPhotos(picked, bypassMlKit)
        return
      }
      pendingPhotoModeRef.current = { bypassMlKit }
      const input = photoInputRef.current
      if (input) {
        input.value = ''
        input.click()
      }
    },
    [closeCleanly, env.pickPhotos, ingestPickedPhotos, phase],
  )

  const handlePhotoInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    const list = event.target.files ? Array.from(event.target.files) : []
    const mode = pendingPhotoModeRef.current ?? { bypassMlKit: false }
    pendingPhotoModeRef.current = null
    void ingestPickedPhotos(list, mode.bypassMlKit)
  }

  const handleNoticeStart = useCallback(async () => {
    const prefs = getHomePrefs()
    if (!prefs.tipsSeen.includes(SCAN_MLKIT_NOTICE_TIP_ID)) {
      await updateHomePrefs(
        { tipsSeen: [...prefs.tipsSeen, SCAN_MLKIT_NOTICE_TIP_ID] },
        host.client,
      ).catch(() => undefined)
    }
    if (!mountedRef.current) return
    const cap = capability ?? {
      platform: 'android',
      scannerSupported: false,
      ocrSupported: false,
      koreanOcrSupported: false,
      usesMlKit: true,
      unavailableReason: 'unsupportedPlatform',
    }
    void startNativeScan(cap, false)
  }, [capability, host.client, startNativeScan])

  const runBuild = useCallback(
    async (overrideOcrEnabled?: boolean) => {
      if (pages.length === 0) return
      const controller = new AbortController()
      abortRef.current = controller
      setReviewError(null)
      setConfirm(null)
      const effectiveOcr =
        overrideOcrEnabled !== undefined
          ? overrideOcrEnabled
          : format === 'txt' || format === 'md'
            ? true
            : format === 'pdf' && ocrAllowed && ocrEnabled
      setProgress({ stage: effectiveOcr ? 'ocr' : 'build', done: 0, total: pages.length })
      setPhase('processing')

      const envReadPage = env.readPage
      const envRecognizePage = env.recognizePage
      const envBuildOutput = env.buildOutput
      const readFn = envReadPage ?? ((h, sid, pid) => readScanPage(h.client, sid, pid))
      const ocrFn =
        envRecognizePage ??
        ((h, sid, pid, langs) => recognizeScanPageText(h.client, sid, pid, langs))
      const builder = envBuildOutput ?? buildScanOutput

      const outcome = await builder({
        baseName: fileName,
        format,
        ocrEnabled: effectiveOcr,
        pages,
        preferredLangs: preferredOcrLangsFor(lang),
        readPageBytes: async (page) => {
          if (page.inlineBytes) return page.inlineBytes
          const sid = sessionIdRef.current
          if (!sid) throw new Error('missing scan session')
          return readFn(host, sid, page.pageId)
        },
        recognizePage: async (page, preferredLangs) => {
          if (page.inlineBytes) return []
          const sid = sessionIdRef.current
          if (!sid) return []
          return ocrFn(host, sid, page.pageId, preferredLangs)
        },
        isOfflineOcrError: isScanOfflineModelError,
        onProgress: (stage, done, total) => {
          if (mountedRef.current) setProgress({ stage, done, total })
        },
        signal: controller.signal,
      })

      if (abortRef.current === controller) abortRef.current = null
      if (!mountedRef.current) return

      if (outcome.ok) {
        setResults(outcome.files)
        setHandled(new Set())
        zipRef.current = null
        setPhase('result')
        return
      }
      if (outcome.reason === 'cancelled') {
        setPhase('review')
        return
      }
      if (outcome.reason === 'no-text') {
        setReviewError('scanErrNoText')
        setPhase('review')
        return
      }
      if (outcome.reason === 'offline-ocr' && format === 'pdf') {
        setPhase('review')
        setConfirm({ kind: 'offline-ocr' })
        return
      }
      setReviewError(outcome.reason === 'too-large' ? 'scanErrTooLarge' : 'scanErrFailed')
      setPhase('review')
    },
    [env, fileName, format, host, lang, ocrAllowed, ocrEnabled, pages],
  )

  const unhandledCount = () =>
    results ? results.filter((_, index) => !handled.has(index)).length : 0

  const canOpenResult = (file: ScanResultFile) => {
    const fmt = formatOfResultFile(file)
    if (!fmt || !copyHost.openUntitledCopy) return false
    return fmt === 'pdf' ? editorOpens('pdf') : editorOpens('markdown')
  }

  const openResult = async (index: number) => {
    setConfirm(null)
    const file = results?.[index]
    const open = copyHost.openUntitledCopy
    const fmt = file ? formatOfResultFile(file) : null
    if (!file || !open || !fmt) return
    try {
      const opened = await open.call(copyHost, {
        format: fmt,
        name: file.name,
        bytesBase64: bytesToBase64(file.bytes),
      })
      if (opened !== false && mountedRef.current) closeCleanly()
    } catch (err) {
      if (!isCancelled(err)) host.showToast({ message: t('scanErrFailed'), tone: 'error' })
    }
  }

  const askOpenResult = (index: number) => {
    const otherUnhandled = results?.some((_, i) => i !== index && !handled.has(i)) ?? false
    if (otherUnhandled) setConfirm({ kind: 'discard-open', index })
    else void openResult(index)
  }

  const markHandled = (indices: readonly number[]) => {
    setHandled((prev) => {
      const next = new Set(prev)
      for (const i of indices) next.add(i)
      return next
    })
  }

  const handleShare = async (file: ScanResultFile, indices: readonly number[]) => {
    setBusy(true)
    try {
      const shareFn = env.share ?? ((h, payload) => shareScanResult(h.client, payload))
      const res = await shareFn(host, file)
      if (res.ok !== false) markHandled(indices)
    } catch (err) {
      if (!isCancelled(err)) host.showToast({ message: t('scanErrShareFailed'), tone: 'error' })
    } finally {
      if (mountedRef.current) setBusy(false)
    }
  }

  const handleSave = async (file: ScanResultFile, indices: readonly number[]) => {
    setBusy(true)
    try {
      const saveFn = env.saveCopy ?? ((h, payload) => saveScanResultCopy(h.client, payload))
      await saveFn(host, file)
      markHandled(indices)
      host.showToast(t('scanSavedToast'))
    } catch (err) {
      if (!isCancelled(err)) host.showToast({ message: t('scanErrSaveFailed'), tone: 'error' })
    } finally {
      if (mountedRef.current) setBusy(false)
    }
  }

  const makeZip = async (): Promise<ScanResultFile | null> => {
    if (!results) return null
    if (zipRef.current) return zipRef.current
    setBusy(true)
    try {
      const zip = await zipScanFiles(results, fileName)
      zipRef.current = zip
      return zip
    } catch {
      host.showToast({ message: t('scanErrFailed'), tone: 'error' })
      return null
    } finally {
      if (mountedRef.current) setBusy(false)
    }
  }

  const allIndices = () => (results ? results.map((_, idx) => idx) : [])

  const requestCloseResult = () => {
    if (unhandledCount() > 0) setConfirm({ kind: 'discard-close' })
    else closeCleanly()
  }

  const handleAppBarBack = () => {
    if (phase === 'processing') {
      setConfirm({ kind: 'stop' })
      return
    }
    if (phase === 'result') {
      requestCloseResult()
      return
    }
    closeCleanly()
  }

  useBackLayer(true, handleAppBarBack)

  const movePage = (from: number, to: number) => {
    if (from === to || to < 0 || to >= pages.length) return
    setPages((prev) => {
      const copy = [...prev]
      const [moved] = copy.splice(from, 1)
      if (!moved) return prev
      copy.splice(to, 0, moved)
      return copy
    })
    setSelectedIndex(to)
  }

  const rotatePage = (index: number) => {
    setPages((prev) =>
      prev.map((page, i) =>
        i === index ? { ...page, rotation: nextRotation(page.rotation) } : page,
      ),
    )
  }

  const deletePage = (index: number) => {
    setPages((prev) => prev.filter((_, i) => i !== index))
    setSelectedIndex((cur) => Math.max(0, Math.min(cur, pages.length - 2)))
  }

  const pct =
    progress.total > 0 ? Math.min(100, Math.round((progress.done / progress.total) * 100)) : 0

  return (
    <div className="pdf-tools-flow scan-flow" data-testid="scan-flow">
      <input
        ref={photoInputRef}
        type="file"
        accept="image/*"
        multiple
        className="scan-hidden-input"
        onChange={handlePhotoInputChange}
        data-testid="scan-photo-input"
      />

      <header className="mobile-appbar">
        <IconButton
          onClick={handleAppBarBack}
          label={t('back')}
          icon={<IconBack size={iconPx('m')} />}
          data-testid="scan-back-btn"
        />
        <h1 className="mobile-appbar-title">{t('scanTitle')}</h1>
        <span className="mobile-header-spacer" aria-hidden="true" />
      </header>

      <main className="pdf-tools-flow-body scan-flow-body">
        {(phase === 'checking' || phase === 'scanning') && (
          <div className="scan-loading" data-testid="scan-loading">
            <Spinner label={t('scanTitle')} />
          </div>
        )}

        {phase === 'unavailable' && (
          <ScanUnavailableView
            reason={fallbackReason}
            onImportPhotos={() => void openPhotoPicker(false)}
            onRetry={
              capability ? () => void startNativeScan(capability, pages.length > 0) : undefined
            }
          />
        )}

        {(phase === 'review' || phase === 'result') && (
          <ScanReviewStep
            pages={pages}
            selectedIndex={selectedIndex}
            fileName={fileName}
            format={format}
            ocrEnabled={ocrEnabled}
            ocrAllowed={ocrAllowed}
            ios15LatinOnly={ios15LatinOnly}
            mlKitBypassed={mlKitBypassed}
            canScanMore={canScanMore}
            errorKey={reviewError}
            onSelectPage={setSelectedIndex}
            onMovePage={movePage}
            onRotatePage={rotatePage}
            onDeletePage={deletePage}
            onScanMore={() => capability && void startNativeScan(capability, true)}
            onImportPhotos={() => void openPhotoPicker(mlKitBypassed)}
            onChangeFileName={setFileName}
            onChangeFormat={(next) => {
              setFormat(next)
              setReviewError(null)
            }}
            onChangeOcr={setOcrEnabled}
            onCancel={closeCleanly}
            onCreate={() => void runBuild()}
          />
        )}

        {phase === 'processing' && (
          <div className="pdf-tools-running scan-processing" data-testid="scan-processing">
            <p className="pdf-tools-running-label" role="status">
              {progress.stage === 'ocr'
                ? t('scanProcessingOcr', {
                    done: Math.min(progress.done + 1, progress.total),
                    total: progress.total,
                  })
                : t('scanProcessingBuild')}
            </p>
            <LinearProgress value={pct} label={t('scanTitle')} />
            <div className="pdf-tools-step-actions">
              <Button
                variant="secondary"
                onClick={() => setConfirm({ kind: 'stop' })}
                data-testid="scan-stop-btn"
              >
                {t('scanStop')}
              </Button>
            </div>
          </div>
        )}
      </main>

      <ScanNoticeSheet
        open={phase === 'notice'}
        onStartScan={() => void handleNoticeStart()}
        onImportPhotos={() => void openPhotoPicker(true)}
        onCancel={closeCleanly}
      />

      {phase === 'result' && results && (
        <ScanResultSheet
          files={results}
          busy={busy}
          canScanMore={canScanMore}
          canOpen={canOpenResult}
          onOpen={askOpenResult}
          onShare={(index) => void handleShare(results[index]!, [index])}
          onSave={(index) => void handleSave(results[index]!, [index])}
          onZipShare={async () => {
            const zip = await makeZip()
            if (zip) await handleShare(zip, allIndices())
          }}
          onZipSave={async () => {
            const zip = await makeZip()
            if (zip) await handleSave(zip, allIndices())
          }}
          onScanMore={() => {
            setResults(null)
            if (capability) void startNativeScan(capability, true)
          }}
          onClose={requestCloseResult}
        />
      )}

      {confirm?.kind === 'stop' && (
        <ConfirmDialog
          testId="scan-stop-confirm"
          message={t('scanStopConfirm')}
          cancelLabel={t('scanContinue')}
          actionLabel={t('scanStop')}
          danger
          onCancel={() => setConfirm(null)}
          onAction={() => {
            abortRef.current?.abort()
            setConfirm(null)
            setPhase('review')
          }}
        />
      )}

      {(confirm?.kind === 'discard-close' || confirm?.kind === 'discard-open') && (
        <ConfirmDialog
          testId="scan-discard-confirm"
          message={t('scanDiscardConfirm')}
          cancelLabel={t('scanNoticeCancel')}
          actionLabel={t('scanDiscardClose')}
          danger
          onCancel={() => setConfirm(null)}
          onAction={() => {
            if (confirm.kind === 'discard-open') void openResult(confirm.index)
            else closeCleanly()
          }}
        />
      )}

      {confirm?.kind === 'offline-ocr' && (
        <ConfirmDialog
          testId="scan-offline-ocr-confirm"
          message={t('scanOfflineOcrMessage')}
          cancelLabel={t('scanNoticeCancel')}
          actionLabel={t('scanCreateWithoutOcr')}
          onCancel={() => setConfirm(null)}
          onAction={() => {
            setOcrEnabled(false)
            void runBuild(false)
          }}
        />
      )}
    </div>
  )
}
