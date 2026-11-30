import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import {
  IconBold,
  IconItalic,
  IconKeyboardHide,
  IconList,
  IconNumberedList,
  IconPlus,
  IconRedo,
  IconTable,
  IconTextFormat,
  IconUnderline,
  IconUndo,
} from '../../../components/MobileIcons'
import { Sheet } from '../../../components/Sheet'
import { useMobileLocale } from '../../../i18n'
import type { DocxSelectionState, DocxToolbarProps } from '../contract'
import { createDocxCompositionGuard } from './compositionGuard'
import { FormatPanel, InsertPanel, TablePanel } from './DocxToolbarPanels'
import './docxToolbar.css'

type Panel = 'format' | 'insert' | 'table'

function Tool({
  name,
  children,
  onClick,
  pressed,
  expanded,
  disabled,
}: {
  readonly name: string
  readonly children: ReactNode
  readonly onClick: () => void
  readonly pressed?: boolean
  readonly expanded?: boolean
  readonly disabled?: boolean
}) {
  return (
    <button
      type="button"
      className="mobile-quick-icon-btn"
      aria-label={name}
      title={name}
      aria-pressed={pressed ?? expanded}
      aria-expanded={expanded}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </button>
  )
}

export function DocxToolbar({ handle, pickImage }: DocxToolbarProps) {
  const { t } = useMobileLocale()
  const [selection, setSelection] = useState(() => handle.getSelectionState())
  const [panel, setPanel] = useState<Panel | null>(null)
  const [imageState, setImageState] = useState<'idle' | 'busy' | 'failed'>('idle')
  const [keyboardOpen, setKeyboardOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const composition = useRef<ReturnType<typeof createDocxCompositionGuard> | null>(null)
  const imageRequest = useRef<object | null>(null)
  const close = useCallback(() => setPanel(null), [])

  useLayoutEffect(() => {
    const node = rootRef.current
    if (!node) return
    const doc = node.ownerDocument
    const stage = node.closest<HTMLElement>('.mobile-editor-stage') ?? doc
    const guard = createDocxCompositionGuard(stage)
    composition.current = guard
    setPanel(null)
    setImageState('idle')
    const updateSelection = (next: DocxSelectionState) => {
      setSelection(next)
      if (!next.inTable) setPanel((old) => (old === 'table' ? null : old))
    }
    const unsubscribe = handle.onSelectionChange(updateSelection)
    updateSelection(handle.getSelectionState())
    return () => {
      unsubscribe()
      guard.dispose()
      composition.current = null
      imageRequest.current = null
    }
  }, [handle])

  useLayoutEffect(() => {
    const node = rootRef.current
    const doc = node?.ownerDocument
    const view = doc?.defaultView
    if (!node || !doc || !view) return
    const root = doc.documentElement
    const stage = node.closest('.mobile-editor-stage') ?? doc
    let width = view.innerWidth
    let fullHeight = view.innerHeight
    const read = () => {
      const active = doc.activeElement
      const editing =
        active instanceof HTMLElement && active.isContentEditable && stage.contains(active)
      if (width !== view.innerWidth || !editing) {
        width = view.innerWidth
        fullHeight = view.innerHeight
      }
      fullHeight = Math.max(fullHeight, view.innerHeight)
      // In an Android WebView with adjustResize the bar already moves with the layout.
      const resized = fullHeight - view.innerHeight >= 48
      const inset = Number.parseFloat(root.style.getPropertyValue('--m-kb'))
      setKeyboardOpen(editing && (resized || inset > 0))
    }
    read()
    const observer = new MutationObserver(read)
    observer.observe(root, { attributeFilter: ['style'] })
    view.addEventListener('resize', read)
    doc.addEventListener('focusin', read)
    doc.addEventListener('focusout', read)
    return () => {
      observer.disconnect()
      view.removeEventListener('resize', read)
      doc.removeEventListener('focusin', read)
      doc.removeEventListener('focusout', read)
    }
  }, [])

  const commands = handle.commands
  const run = (action: () => void, allowed?: (state: DocxSelectionState) => boolean) => {
    composition.current?.run(() => {
      if (!allowed || allowed(handle.getSelectionState())) action()
    })
  }
  const toggle = (next: Panel) => setPanel((old) => (old === next ? null : next))
  const insertImage = async () => {
    if (imageRequest.current) return
    const request = {}
    imageRequest.current = request
    setImageState('busy')
    let failed = false
    try {
      const image = await pickImage()
      if (!image || imageRequest.current !== request) return
      await commands.insertImage(image.bytes, image.mime, image.name)
      if (imageRequest.current === request) setPanel((old) => (old === 'insert' ? null : old))
    } catch {
      failed = true
    } finally {
      if (imageRequest.current === request) {
        setImageState(failed ? 'failed' : 'idle')
        imageRequest.current = null
      }
    }
  }
  const hideKeyboard = () => {
    const active = rootRef.current?.ownerDocument.activeElement
    if (active instanceof HTMLElement && active.isContentEditable) active.blur()
  }

  return (
    <div
      ref={rootRef}
      className="docx-toolbar"
      onPointerDownCapture={(event) => {
        if (event.target instanceof Element && event.target.closest('button'))
          event.preventDefault()
      }}
    >
      <div className="mobile-quick-toolbar" role="toolbar" aria-label={t('docxUiToolbar')}>
        <div className="mobile-quick-scroll">
          <Tool
            name={t('bold')}
            pressed={selection.bold}
            onClick={() => run(() => commands.toggleBold())}
          >
            <IconBold size={20} />
          </Tool>
          <Tool
            name={t('italic')}
            pressed={selection.italic}
            onClick={() => run(() => commands.toggleItalic())}
          >
            <IconItalic size={20} />
          </Tool>
          <Tool
            name={t('underline')}
            pressed={selection.underline}
            onClick={() => run(() => commands.toggleUnderline())}
          >
            <IconUnderline size={20} />
          </Tool>
          <Tool
            name={t('bulletList')}
            pressed={selection.list === 'bullet'}
            onClick={() => run(() => commands.toggleList('bullet'))}
          >
            <IconList size={20} />
          </Tool>
          <Tool
            name={t('numberedList')}
            pressed={selection.list === 'ordered'}
            onClick={() => run(() => commands.toggleList('ordered'))}
          >
            <IconNumberedList size={20} />
          </Tool>
          <Tool
            name={t('undo')}
            disabled={!selection.canUndo}
            onClick={() =>
              run(
                () => commands.undo(),
                (state) => state.canUndo,
              )
            }
          >
            <IconUndo size={20} />
          </Tool>
          <Tool
            name={t('redo')}
            disabled={!selection.canRedo}
            onClick={() =>
              run(
                () => commands.redo(),
                (state) => state.canRedo,
              )
            }
          >
            <IconRedo size={20} />
          </Tool>
          {selection.inTable && (
            <Tool
              name={t('docxUiTable')}
              expanded={panel === 'table'}
              onClick={() => toggle('table')}
            >
              <IconTable size={20} />
            </Tool>
          )}
        </div>
        <Tool
          name={t('insertPanel')}
          expanded={panel === 'insert'}
          onClick={() => toggle('insert')}
        >
          <IconPlus size={20} />
        </Tool>
        <Tool
          name={t('formatPanel')}
          expanded={panel === 'format'}
          onClick={() => toggle('format')}
        >
          <IconTextFormat size={20} />
        </Tool>
        {keyboardOpen && (
          <Tool name={t('hideKeyboard')} onClick={hideKeyboard}>
            <IconKeyboardHide size={20} />
          </Tool>
        )}
      </div>
      <Sheet
        open={panel !== null}
        title={t(
          panel === 'table' ? 'docxUiTable' : panel === 'insert' ? 'insertPanel' : 'formatPanel',
        )}
        onClose={close}
        closeLabel={t('docxUiClose')}
        modal={false}
        initialDetent={panel === 'format' ? 'medium' : 'auto'}
        testId="docx-toolbar-sheet"
      >
        {panel === 'format' && <FormatPanel commands={commands} selection={selection} run={run} />}
        {panel === 'insert' && (
          <InsertPanel
            onTable={(rows, columns) =>
              run(() => {
                commands.insertTable(rows, columns)
                close()
              })
            }
            onImage={() => run(() => void insertImage())}
            imageBusy={imageState === 'busy'}
            imageFailed={imageState === 'failed'}
          />
        )}
        {panel === 'table' && (
          <TablePanel commands={commands} run={(action) => run(action, (state) => state.inTable)} />
        )}
      </Sheet>
    </div>
  )
}
