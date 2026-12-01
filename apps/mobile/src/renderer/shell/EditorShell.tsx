import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentType,
  type PointerEvent,
  type ReactNode,
} from 'react'
import { AiMark } from '@genoffice/ui'
import type { DocumentMode } from '@genoffice/mobile-bridge/view-edit-gate'
import {
  createTauriMobileTransport,
  type MobileDocFormat,
} from '@genoffice/mobile-bridge/transport'
import { mobileAiRunState, subscribeMobileAiRunState } from '../ai/runState'
import { useMobileLocale } from '../i18n'
import { Sheet } from '../components/Sheet'
import { HomePrintIcon, HomeSharePdfIcon } from '../components/icons/home'
import {
  ChoiceGroup,
  EditBar,
  EditBarButton,
  FloatingRow,
  FloatingTools,
  FloatingVisibilityProvider,
  Icon,
  IconButton,
  iconPx,
  InlineNotice,
  type EditBarButtonItem,
  type FloatingToolItem,
  type IconSize,
} from '../ds'
import {
  DocTypeIcon,
  IconBack,
  IconBold,
  IconCheck,
  IconClose,
  IconEdit,
  IconFileText,
  IconFitWidth,
  IconFlowView,
  IconHeading,
  IconHistory,
  IconImage,
  IconItalic,
  IconKeyboardHide,
  IconList,
  IconLock,
  IconMemo,
  IconNumberedList,
  IconTable,
  IconMore,
  IconPageView,
  IconPlus,
  IconRedo,
  IconSave,
  IconShare,
  IconTextBigger,
  IconTextFormat,
  IconTextSmaller,
  IconUnderline,
  IconUndo,
  IconUnlock,
  type IconProps,
} from '../components/MobileIcons'
import { useBackLayer } from './backStack'
import { HeaderTitle } from './HeaderTitle'
import { useInputAccess } from './useInputAccess'
import { useViewportLayout } from './useViewportLayout'

/** One client for every editor: useInputAccess reads again whenever it changes. */
const inputAccessClient = { transport: createTauriMobileTransport() }

export interface EditorQuickActionItem {
  readonly id: string
  readonly label: string
  readonly onPress: () => void
  /** Drawn instead of the built-in icon for `id` (lets a kind bring its own icons). */
  readonly icon?: ReactNode
  /** Renders the view tool as a labeled pill so key mode switches stay easy to spot. */
  readonly showLabel?: boolean
  /** Text of the floating pill when it is shorter than `label`, which stays the spoken name. */
  readonly shortLabel?: string
  /** false: a floating view tool that is away for now but keeps its place in the row's sizes. */
  readonly visible?: boolean
  /** A view tool or [⋯] row for windows from 840px ('wide') or below ('narrow') only. */
  readonly only?: 'wide' | 'narrow'
  /** Section placement inside the [⋯] More sheet (defaults to 'document'). */
  readonly section?: 'file' | 'document'
}

/** One quick action inside a paired row in the [⋯] More sheet. */
export interface EditorMorePairAction {
  readonly id: string
  readonly label: string
  readonly active?: boolean
  readonly icon?: ReactNode
  readonly onPress: () => void
}

/** A compact row in [⋯] with a label on the left and paired quick buttons on the right. */
export interface EditorMorePair {
  readonly id: string
  readonly label: string
  readonly section?: 'file' | 'document'
  readonly actions: readonly EditorMorePairAction[]
}

/** One titled group in the format panel ([Aa]). */
export interface EditorFormatGroup {
  readonly id: string
  readonly title: string
  readonly items: readonly EditorQuickActionItem[]
}

/** Hides the on-screen keyboard, including when the focus sits inside the HWP editor frame. */
function hideKeyboard(): void {
  if (typeof document === 'undefined') return
  const active = document.activeElement
  if (active instanceof HTMLIFrameElement) {
    const inner = active.contentDocument?.activeElement
    if (inner && typeof (inner as HTMLElement).blur === 'function') {
      ;(inner as HTMLElement).blur()
    }
  }
  if (active instanceof HTMLElement) active.blur()
}

function isEditableElement(el: unknown): el is HTMLElement {
  if (!el || typeof el !== 'object') return false
  const node = el as {
    tagName?: string
    isContentEditable?: boolean
    getAttribute?: (name: string) => string | null
    blur?: () => void
  }
  if (typeof node.blur !== 'function') return false
  const tag = node.tagName?.toUpperCase()
  if (tag === 'TEXTAREA' || tag === 'INPUT') return true
  if (node.isContentEditable) return true
  const ce = node.getAttribute?.('contenteditable')
  return ce === '' || ce === 'true'
}

/** What the app bar says about saving (design system 5.2). */
export type EditorSaveState = 'saved' | 'dirty' | 'saving' | 'error'

/** Quick action ids that live in the app bar instead of the toolbars. */
const APP_BAR_ACTION_IDS = new Set(['undo', 'redo'])

export interface EditorShellProps {
  readonly docTitle: string
  readonly docFormat: MobileDocFormat
  readonly saveState: EditorSaveState
  readonly mode: DocumentMode
  readonly canEdit: boolean
  readonly aiEnabled: boolean
  readonly noticeBanner?: string | null
  /** In place of the button that dismisses the notice. */
  readonly noticeAction?: ReactNode
  readonly onDismissNotice?: () => void
  readonly quickActions: readonly EditorQuickActionItem[]
  /** An editor with its own toolbar can opt out of the shell's edit toolbars. */
  readonly showDefaultEditToolbar?: boolean
  /** Groups for the format panel ([Aa]); a group with id 'insert' moves into the [+] insert sheet. */
  readonly formatGroups?: readonly EditorFormatGroup[]
  /** Explicit items for the [+] insert sheet; defaults to any 'insert' group from `formatGroups`. */
  readonly insertItems?: readonly EditorQuickActionItem[]
  /** Format-specific rows for the More sheet (e.g. Markdown to HWP, Find/Replace). */
  readonly moreItems?: readonly EditorQuickActionItem[]
  /** Inline paired action rows for the More sheet (e.g. Reading view / Page view toggle). */
  readonly morePairs?: readonly EditorMorePair[]
  /** View-mode tools of the document area (page/flow switch, text size, fit width). */
  readonly viewTools?: readonly EditorQuickActionItem[]
  /** Enables the edit-mode keyboard lock toggle; defaults to true for text-centric formats. */
  readonly keyboardLockable?: boolean
  readonly aiPanelContent: ReactNode
  readonly onBack: () => void
  /** [편집]: view -> edit. */
  readonly onEnterEdit: () => void
  /** [완료]: save if needed, then leave edit mode. */
  readonly onDone: () => void
  /** Back in edit mode: leave edit mode without saving (changes stay marked unsaved). */
  readonly onExitEdit: () => void
  readonly onSave: () => void
  /** Absent for read-only kinds without a save function: hides Save As in [⋯]. */
  readonly onSaveAs?: () => void
  readonly onShare: () => void
  /** Absent for formats without PDF sharing (or PDF documents, where Share already sends PDF). */
  readonly onSharePdf?: () => void
  /** Absent when the editor does not expose PDF printing. */
  readonly onPrint?: () => void
  /** Scoped print/PDF labels (EPUB prints the current chapter; Sheets prints the active sheet). */
  readonly printScope?: 'document' | 'chapter' | 'sheet'
  readonly onFitToWidth: () => void
  readonly onOpenBackups: () => void
  readonly children: ReactNode
}

const ACTION_ICONS: Readonly<Record<string, ComponentType<IconProps>>> = {
  undo: IconUndo,
  redo: IconRedo,
  bold: IconBold,
  italic: IconItalic,
  underline: IconUnderline,
  heading: IconHeading,
  list: IconList,
  bulletList: IconList,
  numberedList: IconNumberedList,
  insertTable: IconTable,
  memos: IconMemo,
  image: IconImage,
  fontSmaller: IconTextSmaller,
  fontBigger: IconTextBigger,
  flowView: IconFlowView,
  pageView: IconPageView,
  fitWidth: IconFitWidth,
}

/** The shell's own icon for a known action id, or null (the caller then shows the text). */
function actionIcon(id: string, size: IconSize = 'm'): ReactNode {
  const Drawn = ACTION_ICONS[id]
  return Drawn ? <Drawn size={iconPx(size)} /> : null
}

/** Plain marks for the [⋯] rows that come without an icon (file rows never get a logo). */
function plainRowIcon(id: string): ReactNode {
  switch (id) {
    case 'docCheck':
      return <IconCheck size={iconPx('m')} />
    case 'markdownToHwp':
    case 'webExportHwp':
    case 'webExportDocx':
    case 'webExportOdt':
      return <IconFileText size={iconPx('m')} />
    case 'docx-find':
      return (
        <Icon size="m">
          <circle cx="11" cy="11" r="6.5" />
          <line x1="16" y1="16" x2="20.5" y2="20.5" />
        </Icon>
      )
    default:
      return (
        <Icon size="m">
          <circle cx="12" cy="12" r="8.5" />
          <line x1="8.5" y1="12" x2="15.5" y2="12" />
        </Icon>
      )
  }
}

/** Every [⋯] row has an icon: the item's own, the shell's for its id, else a neutral mark. */
function rowIcon(item: EditorQuickActionItem): ReactNode {
  return item.icon ?? actionIcon(item.id) ?? plainRowIcon(item.id)
}

/** One [⋯] row: the ActionList look with the test ids the shell has always had. */
function MoreRow({
  icon,
  label,
  testId,
  onSelect,
}: {
  readonly icon: ReactNode
  readonly label: string
  readonly testId: string
  readonly onSelect: () => void
}) {
  return (
    <button type="button" className="mobile-menu-row-btn" data-testid={testId} onClick={onSelect}>
      <span className="ds-action-icon" aria-hidden="true">
        {icon}
      </span>
      <span>{label}</span>
    </button>
  )
}

/** A press on a toolbar button must not take the focus (and composing text) out of the document. */
function keepTextFocus(event: PointerEvent<HTMLElement>): void {
  if (event.target instanceof Element && event.target.closest('button')) event.preventDefault()
}

export function EditorShell({
  docTitle,
  docFormat,
  saveState,
  mode,
  canEdit,
  aiEnabled,
  noticeBanner,
  noticeAction,
  onDismissNotice,
  quickActions,
  showDefaultEditToolbar = true,
  formatGroups = [],
  insertItems,
  moreItems = [],
  morePairs = [],
  viewTools = [],
  keyboardLockable,
  aiPanelContent,
  onBack,
  onEnterEdit,
  onDone,
  onExitEdit,
  onSave,
  onSaveAs,
  onShare,
  onSharePdf,
  onPrint,
  printScope = 'document',
  onFitToWidth,
  onOpenBackups,
  children,
}: EditorShellProps) {
  const { t } = useMobileLocale()
  const { isTablet, keyboardInsetPx } = useViewportLayout()
  const inputAccess = useInputAccess(inputAccessClient)
  const aiRun = useSyncExternalStore(subscribeMobileAiRunState, mobileAiRunState, mobileAiRunState)
  const aiBusy = aiEnabled && aiRun.running
  const stageRef = useRef<HTMLElement | null>(null)
  const [aiOpen, setAiOpen] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)
  const [formatOpen, setFormatOpen] = useState(false)
  const [insertOpen, setInsertOpen] = useState(false)
  const [keyboardLocked, setKeyboardLocked] = useState(false)
  const keyboardOpen = keyboardInsetPx > 0
  const isHwpFamily = docFormat === 'hwp' || docFormat === 'hwpx'
  const isEdit = mode === 'edit'
  const canLockKeyboard =
    canEdit &&
    (keyboardLockable ??
      (isHwpFamily || docFormat === 'md' || docFormat === 'txt' || docFormat === 'html'))

  // Reset edit-only panels and keyboard lock when returning to view mode.
  useEffect(() => {
    if (!isEdit) {
      setFormatOpen(false)
      setInsertOpen(false)
      setKeyboardLocked(false)
    }
  }, [isEdit])

  // Prevent the soft keyboard from popping up while scrolling/reviewing in edit mode.
  useEffect(() => {
    if (!isEdit || !keyboardLocked) return
    hideKeyboard()
    const stage = stageRef.current
    if (!stage) return

    const savedInputModes = new Map<HTMLElement, string | null>()
    const cleanups: Array<() => void> = []

    const lockRoot = (root: ParentNode, eventTarget: EventTarget) => {
      const editables = root.querySelectorAll<HTMLElement>(
        'textarea, input, [contenteditable=""], [contenteditable="true"]',
      )
      for (const el of editables) {
        if (!savedInputModes.has(el)) {
          savedInputModes.set(el, el.getAttribute('inputmode'))
        }
        el.setAttribute('inputmode', 'none')
      }
      const onFocusIn = (event: Event) => {
        if (isEditableElement(event.target)) {
          event.target.blur()
        }
      }
      eventTarget.addEventListener('focusin', onFocusIn, true)
      cleanups.push(() => eventTarget.removeEventListener('focusin', onFocusIn, true))
    }

    lockRoot(stage, stage)

    const frames = stage.querySelectorAll('iframe')
    for (const frame of frames) {
      const lockFrame = () => {
        try {
          const doc = frame.contentDocument
          if (doc) lockRoot(doc, doc)
        } catch {
          // Cross-origin frame: ignore.
        }
      }
      lockFrame()
      frame.addEventListener('load', lockFrame)
      cleanups.push(() => frame.removeEventListener('load', lockFrame))
    }

    return () => {
      for (const cleanup of cleanups) cleanup()
      for (const [el, prev] of savedInputModes) {
        if (prev === null) el.removeAttribute('inputmode')
        else el.setAttribute('inputmode', prev)
      }
    }
  }, [isEdit, keyboardLocked])

  // Back order (design system 5.11): sheets close first (they register later),
  // then edit mode ends, then the editor screen closes.
  useBackLayer(true, onBack)
  useBackLayer(isEdit, onExitEdit)

  const barActions = quickActions.filter((item) => APP_BAR_ACTION_IDS.has(item.id))
  const toolActions = quickActions.filter((item) => !APP_BAR_ACTION_IDS.has(item.id))

  // Separate insert actions into their own [+] sheet while keeping [Aa] focused on formatting.
  const styleFormatGroups = formatGroups.filter((group) => group.id !== 'insert')
  const effectiveInsertItems =
    insertItems ??
    formatGroups.filter((group) => group.id === 'insert').flatMap((group) => group.items)

  const toggleInsertSheet = () => {
    setInsertOpen((prev) => {
      if (!prev) setFormatOpen(false)
      return !prev
    })
  }

  const toggleFormatSheet = () => {
    setFormatOpen((prev) => {
      if (!prev) setInsertOpen(false)
      return !prev
    })
  }

  const otherWidth = isTablet ? 'narrow' : 'wide'
  const shownViewTools = viewTools.filter((item) => item.only !== otherWidth)

  // Split [⋯] More sheet into Document tools and File actions.
  const shownMoreItems = moreItems.filter((item) => item.only !== otherWidth)
  const docMoreItems = shownMoreItems.filter((item) => item.section !== 'file')
  const fileMoreItems = shownMoreItems.filter((item) => item.section === 'file')
  const docMorePairs = morePairs.filter((pair) => pair.section !== 'file')
  const fileMorePairs = morePairs.filter((pair) => pair.section === 'file')
  const hasDocSection = docMorePairs.length > 0 || docMoreItems.length > 0 || isHwpFamily

  const saveLabel =
    saveState === 'saving'
      ? t('saveStateSaving')
      : saveState === 'error'
        ? t('saveStateFailed')
        : saveState === 'dirty'
          ? t('saveStateDirty')
          : t('saveStateSaved')
  const saveActionable = saveState === 'dirty' || saveState === 'error'

  const fromMore = (run: () => void) => () => {
    setMoreOpen(false)
    run()
  }

  const renderMorePair = (pair: EditorMorePair) => (
    <div key={pair.id} className="mobile-menu-pair-row" data-testid={`more-pair-${pair.id}`}>
      <span className="mobile-menu-pair-label" aria-hidden="true">
        {pair.label}
      </span>
      <ChoiceGroup
        label={pair.label}
        layout="pair"
        value={pair.actions.find((action) => action.active)?.id ?? null}
        onChange={(id) => {
          setMoreOpen(false)
          pair.actions.find((action) => action.id === id)?.onPress()
        }}
        options={pair.actions.map((action) => ({
          value: action.id,
          label: action.label,
          icon: action.icon ?? actionIcon(action.id, 's'),
          testId: `more-pair-${pair.id}-${action.id}`,
        }))}
      />
    </div>
  )

  const renderMoreItem = (item: EditorQuickActionItem) => (
    <MoreRow
      key={item.id}
      icon={rowIcon(item)}
      label={item.label}
      testId={`editor-more-${item.id}`}
      onSelect={fromMore(item.onPress)}
    />
  )

  // Edit bar: the quick actions, then the sheets, the keyboard and AI at the end.
  const toolItems: EditBarButtonItem[] = toolActions.map((item) => ({
    id: item.id,
    label: item.label,
    icon: item.icon ?? actionIcon(item.id),
    onPress: item.onPress,
  }))
  const sheetItems: EditBarButtonItem[] = []
  if (effectiveInsertItems.length > 0) {
    sheetItems.push({
      id: 'insertPanel',
      kind: 'disclosure',
      label: t('insertPanel'),
      icon: <IconPlus size={iconPx('m')} />,
      expanded: insertOpen,
      onPress: toggleInsertSheet,
      testId: isTablet ? 'tablet-insert-panel-btn' : 'insert-panel-btn',
    })
  }
  if (styleFormatGroups.length > 0) {
    sheetItems.push({
      id: 'formatPanel',
      kind: 'disclosure',
      label: t('formatPanel'),
      icon: <IconTextFormat size={iconPx('m')} />,
      expanded: formatOpen,
      onPress: toggleFormatSheet,
      testId: isTablet ? 'tablet-format-panel-btn' : 'format-panel-btn',
    })
  }
  const trailingItems: EditBarButtonItem[] = [...sheetItems]
  if (canLockKeyboard) {
    const LockIcon = keyboardLocked ? IconLock : IconUnlock
    trailingItems.push({
      id: 'keyboardLock',
      kind: 'toggle',
      label: keyboardLocked ? t('keyboardUnlock') : t('keyboardLock'),
      icon: <LockIcon size={iconPx('m')} />,
      pressed: keyboardLocked,
      onPress: () => setKeyboardLocked((prev) => !prev),
      testId: 'keyboard-lock-btn',
    })
  }
  if (keyboardOpen && !keyboardLocked) {
    trailingItems.push({
      id: 'hideKeyboard',
      label: t('hideKeyboard'),
      icon: <IconKeyboardHide size={iconPx('m')} />,
      onPress: hideKeyboard,
      testId: 'hide-keyboard-btn',
    })
  }
  if (aiEnabled) {
    trailingItems.push({
      id: 'ai',
      label: t('aiTitle'),
      icon: <AiMark size={iconPx('m')} />,
      tone: 'ai',
      onPress: () => setAiOpen(true),
      testId: 'phone-ai-open-btn',
    })
  }

  // Floating view tools, AI last. The row is judged by this whole set, so a tool that is
  // left out of `items` for a while does not move the page pill.
  const floatingTools: FloatingToolItem[] = shownViewTools.map((item) => ({
    id: item.id,
    label: item.label,
    shortLabel: item.shortLabel,
    icon: item.icon ?? actionIcon(item.id, 'l'),
    showLabel: item.showLabel,
    onPress: item.onPress,
    testId: `view-tool-${item.id}`,
  }))
  if (aiEnabled) {
    floatingTools.push({
      id: 'ai',
      label: t('aiTitle'),
      icon: <AiMark size={iconPx('l')} />,
      tone: 'ai',
      busy: aiBusy,
      busyLabel: t('aiStopOffTitle'),
      onPress: () => setAiOpen(true),
      testId: 'phone-view-ai-btn',
    })
  }
  const away = new Set(shownViewTools.filter((item) => item.visible === false).map(({ id }) => id))

  return (
    <div
      className={isTablet ? 'mobile-shell mobile-shell-tablet' : 'mobile-shell mobile-shell-phone'}
      data-layout={isTablet ? 'tablet' : 'phone'}
      data-mode={mode}
    >
      <header className="mobile-editor-header" data-testid="editor-header">
        <IconButton
          label={t('back')}
          icon={<IconBack size={iconPx('m')} />}
          onClick={onBack}
          data-testid="editor-back-btn"
        />

        <div className="mobile-header-title-wrap">
          {!isEdit && <DocTypeIcon format={docFormat} size={20} />}
          <div className="mobile-header-title-stack">
            <HeaderTitle title={docTitle} format={docFormat} />
            {(isEdit || saveActionable || saveState === 'saving') && (
              <button
                type="button"
                className="mobile-save-state"
                data-state={saveState}
                onClick={saveActionable ? onSave : undefined}
                disabled={!saveActionable}
                aria-live="polite"
                data-testid="editor-save-btn"
              >
                <span className="mobile-save-dot" aria-hidden="true" />
                <span className="mobile-save-text">{saveLabel}</span>
              </button>
            )}
          </div>
        </div>

        <div className="mobile-header-actions">
          {isEdit &&
            barActions.map((item) => (
              <IconButton
                key={item.id}
                label={item.label}
                icon={item.icon ?? actionIcon(item.id)}
                onClick={item.onPress}
              />
            ))}
          {isTablet &&
            !isEdit &&
            shownViewTools.map((item) =>
              item.showLabel ? (
                <button
                  key={item.id}
                  type="button"
                  className="mobile-header-view-pill"
                  onClick={item.onPress}
                  aria-label={item.label}
                  title={item.label}
                  data-testid={`view-tool-${item.id}`}
                >
                  {item.icon ?? actionIcon(item.id)}
                  <span>{item.label}</span>
                </button>
              ) : (
                <IconButton
                  key={item.id}
                  label={item.label}
                  icon={item.icon ?? actionIcon(item.id)}
                  onClick={item.onPress}
                  data-testid={`view-tool-${item.id}`}
                />
              ),
            )}
          {!isEdit && (
            <IconButton
              label={t('share')}
              icon={<IconShare size={iconPx('m')} />}
              onClick={onShare}
              data-testid="editor-share-btn"
            />
          )}
          {isTablet && aiEnabled && (
            <IconButton
              className="mobile-btn-ai-icon"
              label={t('aiTitle')}
              icon={<AiMark size={iconPx('m')} />}
              pressed={aiOpen}
              onClick={() => setAiOpen((prev) => !prev)}
              data-testid="tablet-ai-toggle"
            />
          )}
          {(isEdit || canEdit) && (
            <button
              type="button"
              className="mobile-text-btn"
              onClick={isEdit ? onDone : onEnterEdit}
              data-testid="editor-mode-toggle"
            >
              {isEdit ? <IconCheck size={iconPx('s')} /> : <IconEdit size={iconPx('s')} />}
              <span>{isEdit ? t('switchToView') : t('switchToEdit')}</span>
            </button>
          )}
          <IconButton
            label={t('more')}
            icon={<IconMore size={iconPx('m')} />}
            onClick={() => setMoreOpen(true)}
            data-testid="editor-more-btn"
          />
        </div>
      </header>

      {showDefaultEditToolbar &&
        isTablet &&
        isEdit &&
        (toolItems.length > 0 || sheetItems.length > 0) && (
          <div
            className="mobile-tablet-toolbar"
            role="toolbar"
            aria-label={t('editToolsGroup')}
            onPointerDownCapture={keepTextFocus}
            data-testid="tablet-toolbar"
          >
            {[...toolItems, ...sheetItems].map((item) => (
              <EditBarButton key={item.id} item={{ ...item, showLabel: true }} />
            ))}
          </div>
        )}

      {noticeBanner && (
        <InlineNotice
          message={noticeBanner}
          action={
            noticeAction ??
            (onDismissNotice && (
              <IconButton
                label={t('cancel')}
                icon={<IconClose size={iconPx('m')} />}
                onClick={onDismissNotice}
              />
            ))
          }
          testId="editor-notice-banner"
        />
      )}

      <div className="mobile-workspace-row">
        <section
          ref={stageRef}
          className="mobile-editor-stage"
          data-keyboard-locked={isEdit && keyboardLocked ? 'true' : undefined}
        >
          <FloatingVisibilityProvider
            wide={isTablet}
            editing={isEdit}
            screenReader={inputAccess.screenReader}
            hardwareKeyboard={inputAccess.hardwareKeyboard}
            aiBusy={aiBusy}
          >
            {(visibility) => (
              <FloatingRow wide={isTablet} visibility={visibility}>
                {children}
                {!isTablet && !isEdit && (
                  <FloatingTools
                    label={t('viewToolsGroup')}
                    items={floatingTools.filter((item) => !away.has(item.id))}
                    sizingItems={floatingTools}
                  />
                )}
              </FloatingRow>
            )}
          </FloatingVisibilityProvider>
        </section>

        {isTablet && aiEnabled && aiOpen && (
          <aside className="mobile-tablet-ai-dock" data-testid="tablet-ai-dock">
            <header className="mobile-sheet-header">
              <div className="mobile-sheet-title-wrap">
                <AiMark size={iconPx('m')} />
                <h2 className="mobile-sheet-title">{t('aiTitle')}</h2>
              </div>
              <IconButton
                label={t('cancel')}
                icon={<IconClose size={iconPx('m')} />}
                onClick={() => setAiOpen(false)}
              />
            </header>
            {aiPanelContent}
          </aside>
        )}
      </div>

      {showDefaultEditToolbar && !isTablet && isEdit && (
        <EditBar
          label={t('editToolsGroup')}
          items={toolItems}
          trailing={trailingItems}
          aboveKeyboard
          testId="phone-quick-toolbar"
        />
      )}

      {!isTablet && aiEnabled && (
        <Sheet
          open={aiOpen}
          title={t('aiTitle')}
          closeLabel={t('cancel')}
          onClose={() => setAiOpen(false)}
          testId="editor-ai-sheet"
        >
          {aiPanelContent}
        </Sheet>
      )}

      <Sheet
        open={isEdit && insertOpen && effectiveInsertItems.length > 0}
        title={t('insertPanel')}
        closeLabel={t('cancel')}
        onClose={() => setInsertOpen(false)}
        modal={false}
        testId="editor-insert-sheet"
      >
        <div className="mobile-format-panel">
          <div className="mobile-format-grid">
            {effectiveInsertItems.map((item) => (
              <button
                key={item.id}
                type="button"
                className="mobile-format-btn"
                data-testid={`editor-insert-${item.id}`}
                onPointerDown={(e) => e.preventDefault()}
                onClick={() => {
                  setInsertOpen(false)
                  item.onPress()
                }}
              >
                {item.icon ?? actionIcon(item.id)}
                <span>{item.label}</span>
              </button>
            ))}
          </div>
        </div>
      </Sheet>

      <Sheet
        open={isEdit && formatOpen && styleFormatGroups.length > 0}
        title={t('formatPanel')}
        closeLabel={t('cancel')}
        onClose={() => setFormatOpen(false)}
        modal={false}
        testId="editor-format-sheet"
      >
        <div className="mobile-format-panel">
          {styleFormatGroups.map((group) => (
            <section key={group.id} className="mobile-format-group" aria-label={group.title}>
              <h3 className="mobile-format-group-title">{group.title}</h3>
              <div className="mobile-format-grid">
                {group.items.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className="mobile-format-btn"
                    onPointerDown={(e) => e.preventDefault()}
                    onClick={item.onPress}
                  >
                    {item.icon ?? actionIcon(item.id)}
                    <span>{item.label}</span>
                  </button>
                ))}
              </div>
            </section>
          ))}
        </div>
      </Sheet>

      <Sheet
        open={moreOpen}
        title={t('more')}
        closeLabel={t('cancel')}
        onClose={() => setMoreOpen(false)}
        testId="editor-more-sheet"
      >
        <div className="mobile-menu-stack">
          {hasDocSection && (
            <section
              className="mobile-menu-section"
              aria-label={t('moreSectionDocument')}
              data-testid="more-section-document"
            >
              <h3 className="mobile-menu-section-title">{t('moreSectionDocument')}</h3>
              {docMorePairs.map(renderMorePair)}
              {docMoreItems.map(renderMoreItem)}
              {isHwpFamily && (
                <MoreRow
                  icon={<IconFitWidth size={iconPx('m')} />}
                  label={t('fitToWidth')}
                  testId="editor-fit-width-btn"
                  onSelect={fromMore(onFitToWidth)}
                />
              )}
            </section>
          )}
          {hasDocSection && <hr className="mobile-menu-divider" />}
          <section
            className="mobile-menu-section"
            aria-label={t('moreSectionFile')}
            data-testid="more-section-file"
          >
            <h3 className="mobile-menu-section-title">{t('moreSectionFile')}</h3>
            {onSaveAs && (
              <MoreRow
                icon={<IconSave size={iconPx('m')} />}
                label={t('saveAs')}
                testId="editor-save-as-btn"
                onSelect={fromMore(onSaveAs)}
              />
            )}
            <MoreRow
              icon={<IconShare size={iconPx('m')} />}
              label={t('share')}
              testId="editor-sheet-share-btn"
              onSelect={fromMore(onShare)}
            />
            {onSharePdf && (
              <MoreRow
                icon={<HomeSharePdfIcon size={iconPx('m')} />}
                label={t(
                  printScope === 'chapter'
                    ? 'homeShareChapterPdf'
                    : printScope === 'sheet'
                      ? 'homeShareSheetPdf'
                      : 'homeShareAsPdf',
                )}
                testId="editor-share-pdf-btn"
                onSelect={fromMore(onSharePdf)}
              />
            )}
            {onPrint && (
              <MoreRow
                icon={<HomePrintIcon size={iconPx('m')} />}
                label={t(
                  printScope === 'chapter'
                    ? 'homePrintChapter'
                    : printScope === 'sheet'
                      ? 'homePrintSheet'
                      : 'homePrint',
                )}
                testId="editor-print-btn"
                onSelect={fromMore(onPrint)}
              />
            )}
            {fileMorePairs.map(renderMorePair)}
            {fileMoreItems.map(renderMoreItem)}
            {isHwpFamily && (
              <MoreRow
                icon={<IconHistory size={iconPx('m')} />}
                label={t('settingsBackupsSection')}
                testId="editor-backups-btn"
                onSelect={fromMore(onOpenBackups)}
              />
            )}
          </section>
        </div>
      </Sheet>
    </div>
  )
}
