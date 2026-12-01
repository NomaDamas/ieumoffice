import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { createStudio, type RhwpEditor } from '@rhwp/editor'
import type { Lang } from '@genoffice/i18n'
import type { DocumentMode } from '@genoffice/mobile-bridge/view-edit-gate'
import type { MobileTheme } from '@genoffice/mobile-bridge/transport'
import {
  MOBILE_STUDIO_SETTINGS_KEY,
  mobileHwpStudioUrl,
  seedMobileHwpStudioSettings,
  type MobileHwpEditorPort,
} from '@genoffice/mobile-bridge/hwp'
import blankHwpUrl from '../../../../hwp/src/renderer/assets/blank.hwp?url'
import { registerMobileKoreanFonts } from '../assets/fonts'
import { resolveMobileTheme, useNativeSystemDark } from '../theme'
import { createInputGate, type ClosedInput } from './inputGate'
import { attachPinchZoom } from './pinchZoom'
import { HwpPageSelection } from './HwpPageSelection'
import type { PageSelectionRequest } from './hwpPageSelectionModel'

export type HwpQuickAction =
  | 'undo'
  | 'redo'
  | 'bold'
  | 'italic'
  | 'underline'
  | 'strikethrough'
  | 'fontBigger'
  | 'fontSmaller'
  | 'alignLeft'
  | 'alignCenter'
  | 'alignRight'
  | 'alignJustify'
  | 'lineSpacingWider'
  | 'lineSpacingNarrower'
  | 'bulletList'
  | 'numberedList'
  | 'insertTable'
  | 'insertImage'

/** rhwp-studio command for each mobile action. */
const HWP_ACTION_COMMANDS: Record<HwpQuickAction, string> = {
  undo: 'edit:undo',
  redo: 'edit:redo',
  bold: 'format:bold',
  italic: 'format:italic',
  underline: 'format:underline',
  strikethrough: 'format:strikethrough',
  fontBigger: 'format:font-size-increase',
  fontSmaller: 'format:font-size-decrease',
  alignLeft: 'format:align-left',
  alignCenter: 'format:align-center',
  alignRight: 'format:align-right',
  alignJustify: 'format:align-justify',
  lineSpacingWider: 'format:line-spacing-increase',
  lineSpacingNarrower: 'format:line-spacing-decrease',
  bulletList: 'format:toggle-bullet',
  numberedList: 'format:toggle-numbering',
  insertTable: 'table:create',
  insertImage: 'insert:image',
}

export interface HwpMobileEditorHandle {
  readonly getSavePort: () => MobileHwpEditorPort
  readonly runAction: (action: HwpQuickAction) => void
  readonly fitToWidth: () => void
  /** The bytes of a save are about to be made: what changes from here on is not in them. */
  readonly beginSave: () => Promise<void>
  /**
   * Reports a change the page editor has not been asked about yet, also when it does not tell.
   * In view mode it waits for the question asked when editing ended; null when there is none.
   * Never rejects.
   */
  readonly settleDirty: () => Promise<void> | null
  /** Refuses input from now on, until it is released; null when a composition does not end. */
  readonly closeInput: () => Promise<ClosedInput | null>
  /** Opens input, whoever closed it. */
  readonly openInput: () => void
  /** Replaces the open document with these bytes (edits handed over from the flow view). */
  readonly loadBytes: (bytes: Uint8Array) => Promise<void>
  /**
   * Calls a method of the app's page-editor plugin (apps/hwp/studio-plugin/agent-plugin.mjs,
   * shipped in the same studio bundle), loading it on first use as the PC bridge does.
   */
  readonly callPlugin: (method: string, ...args: unknown[]) => Promise<unknown>
}

export interface HwpMobileEditorProps {
  readonly fileName: string
  readonly documentBytes: Uint8Array | null
  readonly mode: DocumentMode
  readonly canEdit?: boolean
  readonly hidden?: boolean
  readonly lang: Lang
  readonly theme: MobileTheme
  readonly onDirty: () => void
  readonly onReady?: () => void
  readonly onError?: (message: string) => void
}

/** Matches `PASSWORD_FLAG` in `apps/hwp/scripts/rhwp-patches.mjs`. */
const PASSWORD_FLAG = 'passwordProtected'
const STUDIO_DIRTY_EVENT = 'ieum:dirty'
/** What the app's studio plugin sends (DIRTY_EVENT in apps/hwp/studio-plugin/agent-plugin.mjs). */
const PLUGIN_DIRTY_EVENT = 'ieum:dirty-changed'
const DIRTY_ANSWER_MS = 1000
/** Id of the app's studio plugin (AGENT_PLUGIN_ID in apps/hwp/studio-plugin/agent-plugin.mjs). */
const AGENT_PLUGIN_ID = 'ieum-agent'
const DIRTY_POLL_MS = 2000
/** The plugin's methods that only read (METHODS in apps/hwp/src/renderer/ai/agent-bridge.ts). */
const PLUGIN_READS =
  /^((read|list)[A-Z]\w*|document(Profile|Revision|Fonts|Shape)|foreignChanges|formatting|pageCount|pageSetup|pageLayout)$/

const MOBILE_HIDDEN_CHROME = {
  menu: false,
  toolbar: false,
  statusbar: false,
} as const

/** Studio zoom bounds (mirrors rhwp-studio's 10%-500% range, clamped to 25%-400% for pinch). */
const STUDIO_PINCH_MIN = 0.25
const STUDIO_PINCH_MAX = 4
const STUDIO_SLIDER_MIN_PCT = 10
const STUDIO_SLIDER_MID_PCT = 100
const STUDIO_SLIDER_MAX_PCT = 500
const STUDIO_SLIDER_MAX = 1000
const STUDIO_SLIDER_MID = 500

/**
 * Maps a zoom percentage (10..500) to rhwp-studio's logarithmic `#sb-zoom-range`
 * slider value (0..1000, midpoint 500 = 100%).
 */
export function studioZoomPercentToSlider(percent: number): number {
  const clamped = Number.isFinite(percent)
    ? Math.max(STUDIO_SLIDER_MIN_PCT, Math.min(STUDIO_SLIDER_MAX_PCT, percent))
    : STUDIO_SLIDER_MID_PCT
  if (clamped === STUDIO_SLIDER_MID_PCT) return STUDIO_SLIDER_MID
  if (clamped < STUDIO_SLIDER_MID_PCT) {
    const t =
      Math.log(clamped / STUDIO_SLIDER_MIN_PCT) /
      Math.log(STUDIO_SLIDER_MID_PCT / STUDIO_SLIDER_MIN_PCT)
    return Math.round(t * STUDIO_SLIDER_MID)
  }
  const t =
    Math.log(clamped / STUDIO_SLIDER_MID_PCT) /
    Math.log(STUDIO_SLIDER_MAX_PCT / STUDIO_SLIDER_MID_PCT)
  return Math.round(STUDIO_SLIDER_MID + t * (STUDIO_SLIDER_MAX - STUDIO_SLIDER_MID))
}

/** Reads the studio's current zoom ratio synchronously from `#sb-zoom-range`. */
export function readStudioZoom(doc: Document): number {
  const slider = doc.getElementById('sb-zoom-range') as HTMLInputElement | null
  const text = slider?.getAttribute('aria-valuetext') ?? ''
  const match = /(\d+(?:\.\d+)?)%/.exec(text)
  if (match) {
    const pct = Number(match[1])
    if (Number.isFinite(pct) && pct > 0) return pct / 100
  }
  return 1
}

/** Commits a target zoom ratio into rhwp-studio (via slider input, else zoom-in/out commands). */
function applyStudioZoom(doc: Document, editor: RhwpEditor, targetZoom: number): void {
  const clamped = Math.max(STUDIO_PINCH_MIN, Math.min(STUDIO_PINCH_MAX, targetZoom))
  const slider = doc.getElementById('sb-zoom-range') as HTMLInputElement | null
  if (slider) {
    const pct = Math.round(clamped * 100)
    slider.value = String(studioZoomPercentToSlider(pct))
    slider.dispatchEvent(new Event('input', { bubbles: true }))
    return
  }
  const current = readStudioZoom(doc)
  const diff = clamped - current
  if (Math.abs(diff) < 0.05) return
  const cmd = diff > 0 ? 'view:zoom-in' : 'view:zoom-out'
  void editor.commands.execute(cmd).catch(() => {})
}

/**
 * Strips desktop centimeter rulers inside the same-origin rhwp-studio iframe on
 * narrow phone viewports so the Hangul page uses the full width cleanly, and
 * disables browser-level page zoom inside the iframe so our pinch handler owns zoom.
 */
function applyMobileStudioCanvasStyle(editor: RhwpEditor): void {
  try {
    const doc = editor.element?.contentDocument
    if (!doc?.head) return
    const viewportMeta = doc.querySelector('meta[name="viewport"]')
    const lockedViewport =
      'width=device-width, initial-scale=1.0, minimum-scale=1.0, maximum-scale=1.0, user-scalable=no'
    if (viewportMeta) {
      viewportMeta.setAttribute('content', lockedViewport)
    } else {
      const meta = doc.createElement('meta')
      meta.name = 'viewport'
      meta.content = lockedViewport
      doc.head.appendChild(meta)
    }
    const existing = doc.getElementById('ieum-mobile-studio-style')
    if (existing) return
    const style = doc.createElement('style')
    style.id = 'ieum-mobile-studio-style'
    style.textContent = `
      html,
      body,
      #scroll-container {
        touch-action: pan-x pan-y;
      }
      #scroll-container {
        -webkit-touch-callout: none;
        -webkit-user-select: none;
        user-select: none;
      }
      /* Hide rhwp-studio's text caret and IME composition caret in view and read-only modes. */
      :root[data-ieum-readonly="true"] .caret,
      :root[data-ieum-readonly="true"] .caret-composition {
        display: none !important;
        visibility: hidden !important;
      }
      /* compact and medium window classes (< 840px, see useViewportLayout) */
      @media (max-width: 839px) {
        #ruler-corner,
        #h-ruler,
        #v-ruler {
          display: none !important;
        }
        #editor-area {
          grid-template-columns: 0 1fr !important;
          grid-template-rows: 0 1fr !important;
        }
        #scroll-container {
          grid-column: 1 / -1 !important;
          grid-row: 1 / -1 !important;
        }
      }
    `
    doc.head.appendChild(style)
  } catch {
    // Ignore cross-origin restrictions in non-same-origin test harnesses.
  }
}

/** Attaches document-only two-finger pinch-zoom to the same-origin rhwp-studio iframe. */
function attachStudioPinchZoom(editor: RhwpEditor): (() => void) | null {
  try {
    const doc = editor.element?.contentDocument
    if (!doc) return null
    const content = doc.getElementById('scroll-content')
    return attachPinchZoom(doc, {
      getScale: () => readStudioZoom(doc),
      min: STUDIO_PINCH_MIN,
      max: STUDIO_PINCH_MAX,
      onPreview: (_scale, ratio) => {
        if (!content) return
        if (Math.abs(ratio - 1) < 0.005) {
          content.style.transform = ''
          content.style.transformOrigin = ''
        } else {
          content.style.transformOrigin = 'top left'
          content.style.transform = `scale(${ratio})`
        }
      },
      onCommit: (nextScale) => {
        if (content) {
          content.style.transform = ''
          content.style.transformOrigin = ''
        }
        applyStudioZoom(doc, editor, nextScale)
      },
    })
  } catch {
    return null
  }
}

/** Calls `.blur()` across iframe realms without relying on parent `instanceof HTMLElement`. */
function blurElement(node: unknown): void {
  if (node && typeof node === 'object' && 'blur' in node && typeof node.blur === 'function') {
    ;(node as { blur: () => void }).blur()
  }
}

/** Locks or unlocks text-input elements inside the same-origin rhwp-studio iframe. */
function syncStudioEditLock(editor: RhwpEditor, interactive: boolean): void {
  try {
    const iframe = editor.element
    const doc = iframe?.contentDocument
    if (!doc) return
    if (interactive) {
      doc.documentElement.removeAttribute('data-ieum-readonly')
    } else {
      doc.documentElement.setAttribute('data-ieum-readonly', 'true')
    }
    const fields = doc.querySelectorAll('textarea, input:not([type="range"]), [contenteditable]')
    for (const node of fields) {
      const tag = node.tagName
      if (tag === 'TEXTAREA' || tag === 'INPUT') {
        const field = node as HTMLTextAreaElement | HTMLInputElement
        field.readOnly = !interactive
        field.inputMode = interactive ? '' : 'none'
        field.tabIndex = interactive ? 0 : -1
      } else {
        const el = node as HTMLElement
        if (!interactive) {
          if (!el.hasAttribute('data-ieum-ce')) {
            el.setAttribute('data-ieum-ce', el.getAttribute('contenteditable') ?? 'true')
          }
          el.setAttribute('contenteditable', 'false')
          el.tabIndex = -1
        } else if (el.hasAttribute('data-ieum-ce')) {
          el.setAttribute('contenteditable', el.getAttribute('data-ieum-ce') ?? 'true')
          el.removeAttribute('data-ieum-ce')
          el.tabIndex = 0
        }
      }
    }
    if (!interactive) {
      blurElement(doc.activeElement)
      if (typeof document !== 'undefined' && document.activeElement === iframe) {
        blurElement(iframe)
      }
    }
  } catch {
    // Ignore cross-origin restrictions in non-same-origin test harnesses.
  }
}

/**
 * Asks the page editor anew, by a pointer that moves to the place, whether a link is there: it
 * then shows the address and the hand. What it showed before may be from before a scroll; a
 * state in which it does not look finds none.
 */
function studioLinkAt(doc: Document, target: EventTarget, x: number, y: number): boolean {
  const surface = doc.getElementById('scroll-container')
  if (!surface?.contains(target as Node)) return false
  surface.removeAttribute('title')
  surface.style.cursor = ''
  target.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: x, clientY: y }))
  return surface.title !== '' && surface.style.cursor === 'pointer'
}

/** A press that moved farther than this follows no link (the studio's own distance). */
const LINK_PRESS_PX = 3

/**
 * Blocks focus, virtual keyboard activation, and everything that changes the document inside
 * the same-origin rhwp-studio iframe whenever the mobile view is read-only, in view mode, or
 * hidden under the flow reading view. Presses never reach the studio: they set form fields,
 * start table, object and ruler drags and reorder shapes. Scrolling, pinch-zoom, the app's
 * long-press selection (pointer events) and links stay.
 */
function attachStudioReadOnlyGuard(
  editor: RhwpEditor,
  isInteractive: () => boolean,
): (() => void) | null {
  try {
    const doc = editor.element?.contentDocument
    if (!doc) return null

    const blockFocus = (event: Event) => {
      if (isInteractive()) return
      syncStudioEditLock(editor, false)
      blurElement(event.target)
      blurElement(editor.element)
    }

    const blockInput = (event: Event) => {
      if (isInteractive()) return
      event.preventDefault()
      event.stopImmediatePropagation()
    }

    const inputEvents = [
      'beforeinput',
      'keydown',
      'keypress',
      'compositionstart',
      'paste',
      'cut',
      // a double click only starts edits in the studio (it may even create a header)
      'dblclick',
      'contextmenu',
      'dragenter',
      'dragover',
      'drop',
    ] as const

    let linkPress: { x: number; y: number } | null = null
    let replaying = false
    // No preventDefault: the press still works the scroll bar.
    const blockPress = (event: MouseEvent) => {
      if (replaying) return
      linkPress = null
      if (isInteractive()) return
      event.stopImmediatePropagation()
      const { target, clientX: x, clientY: y } = event
      if (event.button === 0 && target && studioLinkAt(doc, target, x, y)) linkPress = { x, y }
    }
    // The studio follows a link on the release of a press it saw, so it sees the press of a
    // link only now, with nothing left to drag.
    const replayLinkPress = (event: MouseEvent) => {
      const press = linkPress
      linkPress = null
      const { target, clientX, clientY } = event
      if (!press || isInteractive() || !target) return
      if (Math.hypot(clientX - press.x, clientY - press.y) > LINK_PRESS_PX) return
      if (!studioLinkAt(doc, target, clientX, clientY)) return
      replaying = true
      try {
        target.dispatchEvent(
          new MouseEvent('mousedown', { bubbles: true, cancelable: true, clientX, clientY }),
        )
      } finally {
        replaying = false
      }
    }
    // the rulers drag indents with pointer events
    const blockPointer = (event: Event) => {
      if (isInteractive()) return
      if (doc.getElementById('scroll-container')?.contains(event.target as Node | null)) return
      event.stopImmediatePropagation()
    }

    // On the window: ahead of what the studio itself listens for on its document.
    const view = doc.defaultView ?? window
    doc.addEventListener('focusin', blockFocus, true)
    for (const name of inputEvents) view.addEventListener(name, blockInput, true)
    view.addEventListener('mousedown', blockPress, true)
    view.addEventListener('mouseup', replayLinkPress, true)
    view.addEventListener('pointerdown', blockPointer, true)

    let observer: MutationObserver | null = null
    if (typeof MutationObserver !== 'undefined' && doc.body) {
      observer = new MutationObserver(() => {
        if (!isInteractive()) syncStudioEditLock(editor, false)
      })
      observer.observe(doc.body, { childList: true, subtree: true })
    }

    syncStudioEditLock(editor, isInteractive())

    return () => {
      observer?.disconnect()
      doc.removeEventListener('focusin', blockFocus, true)
      for (const name of inputEvents) view.removeEventListener(name, blockInput, true)
      view.removeEventListener('mousedown', blockPress, true)
      view.removeEventListener('mouseup', replayLinkPress, true)
      view.removeEventListener('pointerdown', blockPointer, true)
    }
  } catch {
    return null
  }
}

function releaseStudioFrame(editor: RhwpEditor | null): void {
  const iframe = editor?.element
  if (!iframe) return
  try {
    const doc = iframe.contentDocument
    if (doc) {
      // Shrink Canvas2D backing stores before detaching so GPU/bitmap memory frees immediately.
      for (const canvas of doc.querySelectorAll('canvas')) {
        canvas.width = 0
        canvas.height = 0
      }
    }
  } catch {
    // Ignore cross-origin or already-detached frame access errors.
  }
  try {
    // Navigating to about:blank forces WebKit/Blink to tear down the WASM realm on remove.
    if (iframe.getAttribute('src') !== 'about:blank') {
      iframe.src = 'about:blank'
    }
  } catch {
    // Ignore navigation errors during rapid unmount.
  }
}

export const HwpMobileEditor = forwardRef<HwpMobileEditorHandle, HwpMobileEditorProps>(
  function HwpMobileEditor(
    {
      fileName,
      documentBytes,
      mode,
      canEdit = true,
      hidden = false,
      lang,
      theme,
      onDirty,
      onReady,
      onError,
    },
    ref,
  ) {
    const containerRef = useRef<HTMLDivElement | null>(null)
    const [inputGate] = useState(createInputGate)
    const editorRef = useRef<RhwpEditor | null>(null)
    const pluginLoadedRef = useRef<{ editor: RhwpEditor; ready: Promise<unknown> } | null>(null)
    const [loading, setLoading] = useState(true)
    const [selectionFrame, setSelectionFrame] = useState<HTMLIFrameElement | null>(null)

    const callPlugin = useCallback(
      async (method: string, ...args: unknown[]) => {
        const ed = editorRef.current
        if (!ed) throw new Error('HWP editor is not ready.')
        if (pluginLoadedRef.current?.editor !== ed) {
          const entry = { editor: ed, ready: ed.plugins.load(AGENT_PLUGIN_ID) }
          pluginLoadedRef.current = entry
          entry.ready.catch(() => {
            if (pluginLoadedRef.current === entry) pluginLoadedRef.current = null
          })
        }
        await pluginLoadedRef.current.ready
        // also when its input was closed meanwhile: what it changed would not be in the bytes
        if (inputGate.isClosed() && !PLUGIN_READS.test(method))
          throw new Error('HWP editor is not ready.')
        return ed.plugins.invoke(AGENT_PLUGIN_ID, method, args)
      },
      [inputGate],
    )
    const selectionCommand = useCallback(
      (request: PageSelectionRequest) => callPlugin('mobileTextSelection', request),
      [callPlugin],
    )

    // Keep callback props in refs so parent re-renders never tear down and reload rhwp-studio.
    const onDirtyRef = useRef(onDirty)
    onDirtyRef.current = onDirty
    const onReadyRef = useRef(onReady)
    onReadyRef.current = onReady
    const onErrorRef = useRef(onError)
    onErrorRef.current = onError
    // Loading anew would drop what was typed: another language is taken with the next document.
    const langRef = useRef(lang)
    langRef.current = lang
    const fileNameRef = useRef(fileName)
    fileNameRef.current = fileName
    /** A change was reported that no save has taken since. */
    const reportedRef = useRef(false)
    /** Counts the times the page editor was told to start afresh: older answers are void. */
    const cleanRef = useRef(0)
    /** The document is in the page editor: there can be changes. */
    const loadedRef = useRef(false)
    const reportDirty = useCallback(() => {
      if (reportedRef.current) return
      reportedRef.current = true
      onDirtyRef.current()
    }, [])
    /** Reports a change; false when the answer does not count any more (a save began meanwhile). */
    const askDirty = useCallback(async (): Promise<boolean> => {
      const ed = editorRef.current
      if (!ed || !loadedRef.current) return true
      const clean = cleanRef.current
      const ctx = (await ed.commands.context()) as Record<string, unknown>
      if (editorRef.current !== ed) return true
      if (cleanRef.current !== clean) return false
      if (ctx.isDirty === true || ctx.modified === true) reportDirty()
      return true
    }, [reportDirty])
    const checkDirty = useCallback(async () => {
      const ed = editorRef.current
      if (!ed || reportedRef.current) return
      let timer: ReturnType<typeof setTimeout> | undefined
      const asked = (async () => (await askDirty()) || (await askDirty()))()
      const known = await Promise.race([
        asked.catch(() => false),
        new Promise<boolean>((resolve) => {
          timer = setTimeout(() => resolve(false), DIRTY_ANSWER_MS)
        }),
      ])
      clearTimeout(timer)
      // not known is taken for changed: a save too many loses nothing
      if (!known && editorRef.current === ed) reportDirty()
    }, [askDirty, reportDirty])
    /** The page editor keeps no change as unsaved from now on; whether it did until now. */
    const startClean = useCallback(async (savedName?: string): Promise<boolean> => {
      const ed = editorRef.current
      if (!ed) throw new Error('HWP editor is not ready.')
      const answer = (await ed.notifySaved(savedName)) as { wasDirty?: boolean } | undefined
      cleanRef.current += 1
      reportedRef.current = false
      return answer?.wasDirty === true
    }, [])

    const interactiveEdit = mode === 'edit' && canEdit && !hidden
    const interactiveEditRef = useRef(interactiveEdit)
    interactiveEditRef.current = interactiveEdit

    /** The question asked when editing ended, until it is answered. */
    const leftDirtyRef = useRef<Promise<void> | null>(null)
    // At once, not after the paint: the next Back is not to come first.
    useLayoutEffect(() => {
      if (!interactiveEdit) return
      return () => {
        // it is not asked any more: what was typed last may not be known
        const asked = checkDirty()
        leftDirtyRef.current = asked
        void asked.then(() => {
          if (leftDirtyRef.current === asked) leftDirtyRef.current = null
        })
      }
    }, [interactiveEdit, checkDirty])
    const settleDirty = useCallback(
      () => (interactiveEditRef.current ? checkDirty() : leftDirtyRef.current),
      [checkDirty],
    )

    const nativeSystemDark = useNativeSystemDark()
    const effectiveTheme = resolveMobileTheme(theme, nativeSystemDark)
    const effectiveThemeRef = useRef(effectiveTheme)
    effectiveThemeRef.current = effectiveTheme

    useEffect(() => {
      if (typeof localStorage !== 'undefined') {
        const current = localStorage.getItem(MOBILE_STUDIO_SETTINGS_KEY)
        localStorage.setItem(
          MOBILE_STUDIO_SETTINGS_KEY,
          seedMobileHwpStudioSettings(current, effectiveTheme),
        )
      }
      const ed = editorRef.current
      if (ed) {
        void ed.commands.execute(`view:theme-${effectiveTheme}`).catch(() => {})
      }
    }, [effectiveTheme])

    useEffect(() => {
      if (editorRef.current) {
        syncStudioEditLock(editorRef.current, interactiveEdit)
      }
    }, [interactiveEdit])

    useEffect(() => {
      let cancelled = false
      let dirtyPoll: ReturnType<typeof setInterval> | null = null
      let frameWindow: Window | null = null
      let disposePinch: (() => void) | null = null
      let disposeReadOnlyGuard: (() => void) | null = null
      let detachGate: (() => void) | null = null
      inputGate.open()
      reportedRef.current = false
      loadedRef.current = false
      cleanRef.current += 1
      const container = containerRef.current
      if (!container) return
      setLoading(true)
      setSelectionFrame(null)

      const onFrameDirty = (event: Event) => {
        if (!interactiveEditRef.current) return
        if ((event as CustomEvent<unknown>).detail === true) reportDirty()
      }

      void (async () => {
        try {
          // Force Canvas2D renderer (no canvaskit-wasm) and disable studio draft autosave.
          if (typeof localStorage !== 'undefined') {
            const current = localStorage.getItem(MOBILE_STUDIO_SETTINGS_KEY)
            localStorage.setItem(
              MOBILE_STUDIO_SETTINGS_KEY,
              seedMobileHwpStudioSettings(current, effectiveThemeRef.current),
            )
          }
          await registerMobileKoreanFonts()
          if (cancelled) return

          const studioUrl = mobileHwpStudioUrl(langRef.current)
          const editor = await createStudio(container, {
            studioUrl,
            renderer: 'canvas2d',
            chrome: MOBILE_HIDDEN_CHROME,
          })
          if (cancelled) {
            editor.destroy()
            return
          }
          editorRef.current = editor

          // Hide desktop menu/toolbar/statusbar chrome and phone centimeter rulers.
          await editor.chrome.set(MOBILE_HIDDEN_CHROME).catch(() => {})
          applyMobileStudioCanvasStyle(editor)
          disposePinch = attachStudioPinchZoom(editor)
          const gated = editor.element?.contentWindow
          if (gated) detachGate = inputGate.attach(gated)
          disposeReadOnlyGuard = attachStudioReadOnlyGuard(editor, () => interactiveEditRef.current)
          if (cancelled) return

          if (documentBytes && documentBytes.byteLength > 0) {
            await editor.loadFile(documentBytes, fileNameRef.current, { skipUnsavedGuard: true })
          } else {
            const resp = await fetch(blankHwpUrl)
            const blankBytes = new Uint8Array(await resp.arrayBuffer())
            if (cancelled) return
            await editor.loadFile(blankBytes, fileNameRef.current || 'blank.hwp', {
              skipUnsavedGuard: true,
            })
          }
          if (cancelled) return

          // Fit the page cleanly to the narrow mobile viewport width after rulers hide.
          await editor.commands.execute('view:zoom-fit-width').catch(() => {})
          if (cancelled) return

          if (!interactiveEditRef.current) {
            syncStudioEditLock(editor, false)
            requestAnimationFrame(() => {
              if (!cancelled && !interactiveEditRef.current) syncStudioEditLock(editor, false)
            })
          }

          frameWindow = editor.element?.contentWindow ?? null
          frameWindow?.addEventListener(STUDIO_DIRTY_EVENT, onFrameDirty)
          frameWindow?.addEventListener(PLUGIN_DIRTY_EVENT, onFrameDirty)
          dirtyPoll = setInterval(() => {
            if (!interactiveEditRef.current) return
            void askDirty().catch(() => {})
          }, DIRTY_POLL_MS)

          loadedRef.current = true
          setLoading(false)
          setSelectionFrame(editor.element ?? null)
          onReadyRef.current?.()
        } catch (err) {
          if (!cancelled) {
            setLoading(false)
            onErrorRef.current?.(err instanceof Error ? err.message : String(err))
          }
        }
      })()

      return () => {
        cancelled = true
        detachGate?.()
        inputGate.open()
        disposeReadOnlyGuard?.()
        disposeReadOnlyGuard = null
        disposePinch?.()
        disposePinch = null
        if (dirtyPoll) clearInterval(dirtyPoll)
        frameWindow?.removeEventListener(STUDIO_DIRTY_EVENT, onFrameDirty)
        frameWindow?.removeEventListener(PLUGIN_DIRTY_EVENT, onFrameDirty)
        frameWindow = null
        pluginLoadedRef.current = null
        const current = editorRef.current
        editorRef.current = null
        try {
          releaseStudioFrame(current)
          current?.destroy()
        } catch {
          // Ignore teardown errors when switching documents quickly.
        }
      }
    }, [documentBytes, askDirty, inputGate, reportDirty])

    // Run frame teardown in a layout cleanup so iframe.contentDocument is still attached
    // when Canvas2D backing stores are shrunk and navigated to about:blank before React unmounts.
    useLayoutEffect(() => {
      return () => {
        releaseStudioFrame(editorRef.current)
      }
    }, [documentBytes])

    // Refit page width when rotating between portrait and landscape.
    useEffect(() => {
      if (typeof window === 'undefined') return
      const onOrientation = () => {
        void editorRef.current?.commands.execute('view:zoom-fit-width').catch(() => {})
      }
      window.addEventListener('orientationchange', onOrientation)
      return () => window.removeEventListener('orientationchange', onOrientation)
    }, [])

    useImperativeHandle(
      ref,
      () => ({
        getSavePort(): MobileHwpEditorPort {
          const requireEditor = (): RhwpEditor => {
            const ed = editorRef.current
            if (!ed) throw new Error('HWP editor is not ready.')
            return ed
          }
          return {
            async isPasswordProtected() {
              const ed = requireEditor()
              const ctx = (await ed.commands.context()) as Record<string, unknown>
              const flag = ctx[PASSWORD_FLAG]
              return typeof flag === 'boolean' ? flag : true
            },
            exportHwp: async () => requireEditor().exportHwp(),
            exportHwpx: async () => requireEditor().exportHwpx(),
            exportHwpVerify: async () => requireEditor().exportHwpVerify(),
            async measureTabs() {
              return []
            },
            async getPlainText() {
              const ed = requireEditor()
              const raw = ed as unknown as {
                getText?: () => Promise<string>
              }
              if (typeof raw.getText === 'function') {
                return raw.getText()
              }
              return ''
            },
            async replaceText(find, replace) {
              const ed = requireEditor()
              try {
                await ed.commands.execute('edit:find-replace', { find, replace })
                onDirtyRef.current()
                return true
              } catch {
                return false
              }
            },
            async notifySaved(savedName) {
              requireEditor()
              // changed since the bytes of the save were made
              if (await startClean(savedName)) reportDirty()
            },
          }
        },
        runAction(action) {
          const ed = editorRef.current
          if (!ed || inputGate.isClosed()) return
          void ed.commands
            .execute(HWP_ACTION_COMMANDS[action])
            .then(() => onDirtyRef.current())
            .catch(() => {})
        },
        fitToWidth() {
          void editorRef.current?.commands.execute('view:zoom-fit-width').catch(() => {})
        },
        async beginSave() {
          // a change nobody had been told of: it stays unsaved when this save does not succeed
          if (await startClean()) onDirtyRef.current()
        },
        settleDirty,
        closeInput: () => inputGate.close(),
        openInput: () => inputGate.open(),
        callPlugin,
        async loadBytes(bytes) {
          const ed = editorRef.current
          if (!ed) throw new Error('HWP editor is not ready.')
          await ed.loadFile(bytes, fileNameRef.current || 'document.hwp', {
            skipUnsavedGuard: true,
          })
          await ed.commands.execute('view:zoom-fit-width').catch(() => {})
        },
      }),
      [callPlugin, inputGate, settleDirty, reportDirty, startClean],
    )

    return (
      <div
        className="mobile-hwp-viewport"
        data-editor="hwp"
        data-renderer="canvas2d"
        data-mode={mode}
      >
        {loading && (
          <div className="mobile-hwp-loading" aria-live="polite">
            <div className="mobile-spinner" aria-hidden="true" />
          </div>
        )}
        <div
          ref={containerRef}
          className="mobile-hwp-frame-host"
          style={{ touchAction: 'pan-x pan-y' }}
          aria-label={fileName}
        />
        <HwpPageSelection
          frame={selectionFrame}
          enabled={!hidden}
          editable={interactiveEdit}
          lang={lang}
          invoke={selectionCommand}
        />
      </div>
    )
  },
)
