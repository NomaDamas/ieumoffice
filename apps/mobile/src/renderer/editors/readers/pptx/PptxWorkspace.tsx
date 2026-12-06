/**
 * The PowerPoint reading and speaker-notes editing screen: one slide at a time inside the
 * shared EditorShell, the collapsible/editable notes panel, the slide list and search sheets,
 * and the full-screen show. All deck and draft state lives in the controller (the EditorDocument
 * closure); this component only draws it.
 */
import { isRtlLang } from '@genoffice/i18n'
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { IconChevronDown, IconKeyboardHide } from '../../../components/MobileIcons'
import {
  IconReaderGrid,
  IconReaderNotes,
  IconReaderPresent,
  IconReaderSearch,
} from '../../../components/icons/readers'
import {
  Button,
  EmptyState,
  IconButton,
  iconPx,
  PageIndicator,
  useFloatingReporter,
} from '../../../ds'
import { translateMobile } from '../../../i18n'
import { useEditorKeys } from '../../../shell/EditorLayer'
import { EditorShell, type EditorQuickActionItem } from '../../../shell/EditorShell'
import { useViewportLayout } from '../../../shell/useViewportLayout'
import type { EditorHost, EditorWorkspaceProps } from '../../editorKind'
import { useReaderKeepScreenOn } from '../shared/keepScreenOn'
import type { PptxController } from './pptxDocument'
import { PptxOpening } from './PptxOpening'
import { PptxSearchSheet } from './PptxSearchSheet'
import { PptxShow, showStartStep, visibleSlides } from './PptxShow'
import { fittedSlideWidth, PptxSlide, useElementSize } from './PptxSlide'
import { PptxSlideListSheet } from './PptxSlideListSheet'
import type { PptxTranslate } from './pptxTypes'
import { arrowKeyStep, useSlideGestures } from './slideGestures'
import './pptxReader.css'

/** Max wait for OS IME compositionend after blur before reading textarea.value directly. */
const IME_FLUSH_TIMEOUT_MS = 150

export interface PptxWorkspaceProps extends EditorWorkspaceProps {
  readonly controller: PptxController
  readonly host: EditorHost
  readonly openingDelayMs: number
}

/** The slide on screen with swipe, edge taps and pinch zoom. */
function SlideStage({
  controller,
  current,
  rtl,
  t,
}: {
  readonly controller: PptxController
  readonly current: number
  readonly rtl: boolean
  readonly t: PptxTranslate
}) {
  const boxRef = useRef<HTMLDivElement | null>(null)
  const box = useElementSize(boxRef)
  const aspect = controller.aspect()
  const width = fittedSlideWidth(box, aspect)
  const total = controller.slideCount()
  // slides do not scroll: the pill and the view tools are away only while two fingers zoom
  const floating = useFloatingReporter()
  const gestures = useSlideGestures({
    zoomable: true,
    tapZones: 'edges',
    rtl,
    onNext: () => controller.goTo(controller.current() + 1),
    onPrev: () => controller.goTo(controller.current() - 1),
    onZooming: floating.zooming,
    slideWidth: width,
    slideHeight: width * aspect,
    resetKey: current,
  })
  const { zoom, x, y } = gestures.view
  return (
    <div
      ref={gestures.stageRef}
      className="mobile-pptx-stage"
      {...gestures.handlers}
      data-zoomed={zoom > 1 ? 'true' : undefined}
      data-testid="pptx-stage"
    >
      <div className="mobile-pptx-fit" ref={boxRef}>
        <div
          className="mobile-pptx-zoom"
          style={zoom > 1 ? { transform: `translate(${x}px, ${y}px) scale(${zoom})` } : undefined}
        >
          <PptxSlide
            entry={controller.entry(current)}
            width={width}
            aspect={aspect}
            label={t('readersPptxSlideA11y', { current: current + 1, total })}
            text={controller.slideText(current)}
            failedText={t('readersPptxSlideFailed')}
          />
        </div>
      </div>
    </div>
  )
}

/**
 * Speaker notes of the current slide: collapsible in view mode, plain-text editor in edit mode.
 * Notes that hid words from the AI on the PC are shown but not editable (the engine's notes
 * writer would drop the marks).
 */
function NotesPanel({
  controller,
  current,
  isEdit: deckEdit,
  canEdit: deckCanEdit,
  onEnterEdit,
  keyboardOpen,
  t,
}: {
  readonly controller: PptxController
  readonly current: number
  readonly isEdit: boolean
  readonly canEdit: boolean
  readonly onEnterEdit: () => void
  readonly keyboardOpen: boolean
  readonly t: PptxTranslate
}) {
  const bodyId = useId()
  const locked = controller.notesLocked(current)
  const isEdit = deckEdit && !locked
  const canEdit = deckCanEdit && !locked
  const open = deckEdit || controller.notesOpen()
  const notes = controller.slideNotes(current)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const composingRef = useRef(false)
  const waitersRef = useRef<Array<() => void>>([])
  const [localValue, setLocalValue] = useState(notes)

  const resolveWaiters = useCallback(() => {
    if (waitersRef.current.length === 0) return
    const pending = waitersRef.current.splice(0, waitersRef.current.length)
    for (const finish of pending) finish()
  }, [])

  // Keep textarea value synced with controller state (slide changes, undo/redo) except mid-IME
  useEffect(() => {
    if (!composingRef.current) {
      setLocalValue(notes)
    }
  }, [current, isEdit, notes])

  // Register IME-safe draft flusher while editing so slide switches, undo/redo, and save never drop Hangul
  useEffect(() => {
    if (!isEdit) {
      composingRef.current = false
      resolveWaiters()
      return
    }
    const flushSync = () => {
      const el = textareaRef.current
      if (!el) return
      if (composingRef.current) {
        el.blur()
        composingRef.current = false
        resolveWaiters()
      }
      const value = el.value
      setLocalValue(value)
      controller.editNotes(value, { composing: false, commitUndo: true })
    }
    const flushAsync = async () => {
      const el = textareaRef.current
      if (!el) return
      if (composingRef.current) {
        await new Promise<void>((resolve) => {
          let settled = false
          const finish = () => {
            if (settled) return
            settled = true
            clearTimeout(timer)
            resolve()
          }
          const timer = setTimeout(finish, IME_FLUSH_TIMEOUT_MS)
          waitersRef.current.push(finish)
          el.blur()
        })
        composingRef.current = false
      }
      const value = el.value
      setLocalValue(value)
      controller.editNotes(value, { composing: false, commitUndo: true })
    }
    const unregister = controller.registerDraftFlusher({ flushAsync, flushSync })
    return () => {
      unregister()
      composingRef.current = false
      resolveWaiters()
    }
  }, [controller, isEdit, resolveWaiters])

  return (
    <section
      className="mobile-pptx-notes"
      data-open={open ? 'true' : undefined}
      data-editing={isEdit ? 'true' : undefined}
    >
      {deckEdit ? (
        <div className="mobile-pptx-notes-head">
          <div className="mobile-pptx-notes-head-info">
            <IconReaderNotes size={iconPx('m')} />
            <span className="mobile-pptx-notes-title">{t('readersPptxNotes')}</span>
            <span className="mobile-pptx-notes-hint" data-testid="pptx-notes-only-hint">
              {t('readersPptxNotesOnlyHint')}
            </span>
          </div>
          {isEdit && keyboardOpen && (
            <IconButton
              label={t('hideKeyboard')}
              icon={<IconKeyboardHide size={iconPx('m')} />}
              onClick={() => textareaRef.current?.blur()}
              data-testid="pptx-notes-hide-kb"
            />
          )}
        </div>
      ) : (
        <div className="mobile-pptx-notes-head">
          <button
            type="button"
            className="mobile-pptx-notes-toggle"
            aria-expanded={open}
            aria-controls={bodyId}
            aria-label={t('readersA11yNotes')}
            onClick={() => controller.setNotesOpen(!open)}
            data-testid="pptx-notes-toggle"
          >
            <IconReaderNotes size={iconPx('m')} />
            <span className="mobile-pptx-notes-title">{t('readersPptxNotes')}</span>
            <span className="mobile-pptx-notes-chevron" aria-hidden="true">
              <IconChevronDown size={iconPx('m')} />
            </span>
          </button>
          {open && canEdit && (
            <Button
              variant="ghost"
              className="mobile-pptx-notes-edit-btn"
              onClick={onEnterEdit}
              data-testid="pptx-notes-edit-btn"
            >
              {t('readersPptxNotesEdit')}
            </Button>
          )}
        </div>
      )}
      {open && (
        <div id={bodyId} className="mobile-pptx-notes-body" data-testid="pptx-notes-body">
          {locked && (
            <p className="mobile-pptx-notes-locked" data-testid="pptx-notes-locked">
              {t('readersPptxNotesLocked')}
            </p>
          )}
          {isEdit ? (
            <textarea
              ref={textareaRef}
              className="mobile-pptx-notes-input"
              value={localValue}
              placeholder={t('readersPptxNotesPlaceholder')}
              aria-label={t('readersA11yNotes')}
              onCompositionStart={() => {
                composingRef.current = true
              }}
              onCompositionEnd={(e) => {
                composingRef.current = false
                const finalValue = e.currentTarget.value
                setLocalValue(finalValue)
                controller.editNotes(finalValue, { composing: false, commitUndo: true })
                resolveWaiters()
              }}
              onChange={(e) => {
                const next = e.target.value
                setLocalValue(next)
                controller.editNotes(next, { composing: composingRef.current })
              }}
              onBlur={(e) => {
                if (!composingRef.current) {
                  const finalValue = e.currentTarget.value
                  controller.editNotes(finalValue, { composing: false, commitUndo: true })
                }
              }}
              data-testid="pptx-notes-input"
            />
          ) : notes ? (
            <p className="mobile-pptx-notes-text">{notes}</p>
          ) : canEdit ? (
            <button
              type="button"
              className="mobile-pptx-notes-empty-btn"
              onClick={onEnterEdit}
              data-testid="pptx-notes-empty-edit"
            >
              {t('readersPptxNotesEmpty')}
            </button>
          ) : (
            <p className="mobile-pptx-notes-empty">{t('readersPptxNotesEmpty')}</p>
          )}
        </div>
      )}
    </section>
  )
}

export function PptxWorkspace({
  frame,
  mode,
  canEdit,
  lang,
  controller,
  host,
  openingDelayMs,
}: PptxWorkspaceProps) {
  const version = useSyncExternalStore(controller.subscribe, controller.version)
  const t = useCallback<PptxTranslate>((key, params) => translateMobile(lang, key, params), [lang])
  const rtl = isRtlLang(lang)
  const { isTablet, keyboardInsetPx } = useViewportLayout()
  const status = controller.status()
  const count = controller.slideCount()
  const current = controller.current()
  const canEditDeck = frame.canEdit && canEdit && status === 'ready' && count > 0
  const isEdit = mode === 'edit' && canEditDeck
  const [listOpen, setListOpen] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [show, setShow] = useState<{ sequence: number[]; start: number } | null>(null)

  // Auto-open the notes panel on entering edit mode; commit pending draft when leaving edit mode
  const prevEditRef = useRef(isEdit)
  useEffect(() => {
    if (isEdit && !prevEditRef.current) {
      controller.setNotesOpen(true)
    } else if (!isEdit && prevEditRef.current) {
      controller.commitDraft(true)
    }
    prevEditRef.current = isEdit
  }, [controller, isEdit])

  // The engine refused the file: say so and leave the screen (spec 3.1)
  const onBackRef = useRef(frame.onBack)
  onBackRef.current = frame.onBack
  useEffect(() => {
    if (status !== 'failed' || !controller.takeFailure()) return
    host.showToast(host.translate('readersErrPptxOpen'))
    onBackRef.current()
  }, [controller, host, status])

  // The current slide and its neighbours stay built; farther ones are released.
  useEffect(() => {
    if (status !== 'ready') return
    controller.hold('view', [current - 1, current, current + 1])
  }, [controller, current, status])
  useEffect(() => () => controller.hold('view', []), [controller])

  const showing = show !== null
  useReaderKeepScreenOn(host.client, status === 'ready' && (count > 0 || showing))

  const openShow = useCallback(() => {
    const sequence = visibleSlides(controller)
    if (sequence.length === 0) {
      host.showToast(host.translate('readersPptxNoVisibleSlides'))
      return
    }
    setShow({ sequence, start: showStartStep(sequence, controller.current()) })
  }, [controller, host])

  const closeShow = useCallback(
    (lastIndex: number | null) => {
      setShow(null)
      if (lastIndex !== null) controller.goTo(lastIndex)
    },
    [controller],
  )

  // Arrow keys turn slides when a keyboard is attached (tablets, DeX); not under a sheet or the show
  const keysAreMine = useEditorKeys()
  const overlayOpen = listOpen || searchOpen || showing
  useEffect(() => {
    if (status !== 'ready' || overlayOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (!keysAreMine()) return
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return
      const step = e.key === 'PageDown' ? 1 : e.key === 'PageUp' ? -1 : arrowKeyStep(e.key, rtl)
      if (step !== 0) controller.goTo(controller.current() + step)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [controller, keysAreMine, overlayOpen, rtl, status])

  const goFromSheet = useCallback(
    (index: number) => {
      setListOpen(false)
      setSearchOpen(false)
      controller.goTo(index)
    },
    [controller],
  )

  const quickActions = useMemo((): EditorQuickActionItem[] => {
    if (!isEdit) return []
    return [
      {
        id: 'undo',
        label: t('undo'),
        disabled: !controller.canUndo(),
        onPress: () => controller.undo(),
      },
      {
        id: 'redo',
        label: t('redo'),
        disabled: !controller.canRedo(),
        onPress: () => controller.redo(),
      },
    ]
    // version refreshes disabled state as drafts/undo stacks change
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [controller, isEdit, t, version])

  const viewTools = useMemo((): EditorQuickActionItem[] => {
    if (status !== 'ready') return []
    const size = iconPx(isTablet ? 'm' : 'l')
    const search: EditorQuickActionItem = {
      id: 'pptxSearch',
      label: t('readersA11ySearch'),
      icon: <IconReaderSearch size={size} />,
      onPress: () => setSearchOpen(true),
    }
    // A deck without slides has nothing to list or show
    if (count === 0) return [search]
    return [
      {
        id: 'pptxSlideList',
        label: t('readersA11ySlideList'),
        icon: <IconReaderGrid size={size} />,
        onPress: () => setListOpen(true),
        // on phones the pill opens it, and a row in [⋯]
        only: 'wide',
      },
      search,
      {
        id: 'pptxPresent',
        label: t('readersA11yPresent'),
        icon: <IconReaderPresent size={size} />,
        onPress: openShow,
      },
    ]
  }, [count, isTablet, openShow, status, t])

  const moreItems = useMemo((): EditorQuickActionItem[] => {
    if (status !== 'ready' || count === 0) return []
    return [
      {
        id: 'pptxSlideList',
        label: t('readersPptxSlideList'),
        icon: <IconReaderGrid size={iconPx('m')} />,
        onPress: () => setListOpen(true),
        only: 'narrow',
      },
    ]
  }, [count, status, t])

  let body
  if (status !== 'ready') {
    body = <PptxOpening lang={lang} since={controller.startedAt} delayMs={openingDelayMs} />
  } else if (count === 0) {
    body = (
      <EmptyState
        icon={<IconReaderGrid size={iconPx('xl')} />}
        title={t('readersPptxNoSlides')}
        testId="pptx-no-slides"
      />
    )
  } else {
    // In view mode the slide pill shares the floating row with the view tools, under the notes
    // (apps/mobile/DESIGN.md: one floating row, the pill at its start). While the notes are
    // edited the tools are away and the pill keeps a row of its own above the notes.
    const slidePill = (row: 'shared' | 'own') => (
      <PageIndicator
        row={row}
        icon={<IconReaderGrid size={iconPx('s')} />}
        text={t('readersPosition', { current: current + 1, total: count })}
        label={t('readersPptxSlideA11y', { current: current + 1, total: count })}
        onPress={() => setListOpen(true)}
        previous={{
          label: t('readersA11yPrevSlide'),
          onPress: () => controller.goTo(current - 1),
          disabled: current === 0,
          testId: 'pptx-prev',
        }}
        next={{
          label: t('readersA11yNextSlide'),
          onPress: () => controller.goTo(current + 1),
          disabled: current >= count - 1,
          testId: 'pptx-next',
        }}
        live
        testId="pptx-position"
      />
    )
    body = (
      <div
        className="mobile-pptx"
        data-notes={isTablet ? 'side' : 'below'}
        data-editing={isEdit ? 'true' : undefined}
      >
        <div className="mobile-pptx-main">
          <SlideStage controller={controller} current={current} rtl={rtl} t={t} />
          {isEdit && <nav className="mobile-pptx-nav">{slidePill('own')}</nav>}
        </div>
        <NotesPanel
          controller={controller}
          current={current}
          isEdit={isEdit}
          canEdit={canEditDeck}
          onEnterEdit={frame.onEnterEdit}
          keyboardOpen={keyboardInsetPx > 0}
          t={t}
        />
        {!isEdit && slidePill('shared')}
      </div>
    )
  }

  return (
    <>
      <EditorShell
        {...frame}
        canEdit={canEditDeck}
        quickActions={quickActions}
        showDefaultEditToolbar={false}
        viewTools={viewTools}
        moreItems={moreItems}
        onFitToWidth={() => {}}
      >
        {body}
      </EditorShell>
      {status === 'ready' && count > 0 && (
        <>
          <PptxSlideListSheet
            open={listOpen}
            controller={controller}
            current={current}
            t={t}
            onClose={() => setListOpen(false)}
            onPick={goFromSheet}
          />
          {show && (
            <PptxShow
              controller={controller}
              sequence={show.sequence}
              startStep={show.start}
              rtl={rtl}
              t={t}
              onClose={closeShow}
            />
          )}
        </>
      )}
      {status === 'ready' && (
        <PptxSearchSheet
          open={searchOpen}
          controller={controller}
          t={t}
          onClose={() => setSearchOpen(false)}
          onPick={goFromSheet}
        />
      )}
    </>
  )
}
