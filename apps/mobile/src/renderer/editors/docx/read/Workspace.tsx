import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentType,
  type CSSProperties,
} from 'react'
import { Sheet } from '../../../components/Sheet'
import { useMobileLocale } from '../../../i18n'
import type { MobileStringKey } from '../../../i18n/strings'
import { EditorShell } from '../../../shell/EditorShell'
import type { EditorWorkspaceProps } from '../../editorKind'
import { clearFindHighlights, findInRenderedText, paintFindHighlights } from '../../markdownFind'
import type {
  DocxEditability,
  DocxEditBlock,
  DocxEditorHandle,
  DocxPickedImage,
  DocxToolbarProps,
  MountDocxEditor,
} from '../contract'
import { renderDocxFlow } from './flow'
import type { DocxReadResult } from './parseOffThread'
import './flow.css'

interface Props extends EditorWorkspaceProps {
  result: Promise<DocxReadResult | null>
  original: Uint8Array | null
  editorContainer?: HTMLElement | undefined
  getEditor: (options: Parameters<MountDocxEditor>[0]) => Promise<DocxEditorHandle | null>
  Toolbar: ComponentType<DocxToolbarProps> | null
  pickImage(): Promise<DocxPickedImage | null>
  editability: Promise<DocxEditability | null>
}

const BLOCK_REASONS: Record<DocxEditBlock, MobileStringKey> = {
  encrypted: 'docxReadEncrypted',
  protected: 'docxReadProtected',
  trackedChanges: 'docxReadTracked',
  tooLarge: 'docxReadTooLarge',
  unsupported: 'docxReadUnsupported',
}

export default function Workspace({
  frame,
  mode,
  lang,
  theme,
  result,
  original,
  editorContainer,
  getEditor,
  Toolbar,
  pickImage,
  editability,
}: Props) {
  const { t } = useMobileLocale()
  const [loaded, setLoaded] = useState<DocxReadResult | null>(null)
  const [decision, setDecision] = useState<DocxEditability | null>(null)
  const [editor, setEditor] = useState<DocxEditorHandle | null>(null)
  const [editorFailed, setEditorFailed] = useState(false)
  const [flowReady, setFlowReady] = useState(false)
  const [zoom, setZoom] = useState(1.2)
  const [find, setFind] = useState(false)
  const [query, setQuery] = useState('')
  const [matches, setMatches] = useState<Range[]>([])
  const [current, setCurrent] = useState(0)
  const editorElement = useRef<HTMLElement | undefined>(editorContainer)
  const flow = useRef<HTMLDivElement>(null)
  const editorHost = useRef<HTMLDivElement>(null)
  const parsed = loaded && 'parsed' in loaded ? loaded.parsed : null
  const canEdit = frame.canEdit && decision?.editable === true
  const editing = canEdit && mode === 'edit'
  const readOnlyReason = decision?.reason ? BLOCK_REASONS[decision.reason] : undefined
  const closeFind = useCallback(() => setFind(false), [])

  useEffect(() => {
    let live = true
    void result.then((data) => {
      if (live) setLoaded(data)
    })
    return () => {
      live = false
    }
  }, [result])

  useEffect(() => {
    let live = true
    void editability.then((data) => {
      if (live) setDecision(data)
    })
    return () => {
      live = false
    }
  }, [editability])

  useEffect(() => {
    if (!flow.current || !parsed || editor) return
    setFlowReady(false)
    return renderDocxFlow(flow.current, parsed, () => setFlowReady(true))
  }, [parsed, editor])

  useEffect(() => {
    if (
      !parsed ||
      !original ||
      editor ||
      !Toolbar ||
      !canEdit ||
      (!editing && !editorElement.current)
    )
      return
    let live = true
    const container = editorElement.current ?? document.createElement('div')
    editorElement.current = container
    setEditorFailed(false)
    void getEditor({
      container,
      parsed,
      originalBytes: original,
      editable: false,
      theme:
        theme === 'system'
          ? document.documentElement.dataset.theme === 'dark'
            ? 'dark'
            : 'light'
          : theme,
      lang,
    }).then(
      (handle) => {
        if (live) setEditor(handle)
      },
      () => {
        if (live) setEditorFailed(true)
      },
    )
    return () => {
      live = false
    }
  }, [parsed, original, editor, Toolbar, editing, canEdit, getEditor, theme, lang])

  useEffect(() => {
    const element = editorElement.current
    const host = editorHost.current
    if (!editor || !element || !host) return
    host.append(element)
    return () => element.remove()
  }, [editor])

  useEffect(() => {
    editor?.setEditable(editing)
  }, [editor, editing])

  useEffect(() => {
    const ranges =
      find && flowReady && flow.current && !editor
        ? findInRenderedText(flow.current, query.trim())
        : []
    setMatches(ranges)
    setCurrent(0)
  }, [query, find, flowReady, editor])

  useEffect(() => {
    if (!find || !matches.length) return
    paintFindHighlights(window, matches, current)
    matches[current]?.startContainer.parentElement?.scrollIntoView({ block: 'center' })
    return () => clearFindHighlights(window)
  }, [matches, current, find])

  return (
    <EditorShell
      {...frame}
      showDefaultEditToolbar={false}
      mode={editing ? 'edit' : 'view'}
      canEdit={canEdit}
      onSaveAs={canEdit ? frame.onSaveAs : undefined}
      quickActions={[]}
      viewTools={
        editor
          ? []
          : [
              {
                id: 'fontSmaller',
                label: t('fontSmaller'),
                onPress: () => setZoom((v) => Math.max(0.8, v - 0.15)),
              },
              {
                id: 'fontBigger',
                label: t('fontBigger'),
                onPress: () => setZoom((v) => Math.min(2.4, v + 0.15)),
              },
            ]
      }
      moreItems={
        flowReady && !editor
          ? [{ id: 'docx-find', label: t('webFindQuery'), onPress: () => setFind(true) }]
          : []
      }
      onFitToWidth={() => setZoom(1.2)}
    >
      <div className="m-docx-workspace" data-testid="docx-workspace">
        {readOnlyReason && (
          <p className="m-docx-message" role="status">
            {t(readOnlyReason)}
          </p>
        )}
        {editorFailed && (
          <p className="m-docx-message" role="alert">
            {t('docxReadUnsupported')}
          </p>
        )}
        {!loaded && (
          <p className="m-docx-message" role="status">
            {t('checkRunning')}
          </p>
        )}
        {loaded && 'error' in loaded && (
          <p className="m-docx-message" role="alert">
            {t(loaded.error)}
          </p>
        )}
        {editor ? (
          <div className="m-docx-editor" ref={editorHost} />
        ) : (
          <div
            className="m-docx-view"
            data-testid="docx-read-view"
            ref={flow}
            style={{ '--docx-text-size': `${zoom}rem` } as CSSProperties}
          />
        )}
        {Toolbar && editor && editing && <Toolbar handle={editor} pickImage={pickImage} />}
      </div>
      <Sheet
        open={find && !editor}
        title={t('webFindQuery')}
        closeLabel={t('webFindClose')}
        onClose={closeFind}
        modal={false}
        initialDetent="auto"
        testId="docx-find-sheet"
      >
        <div className="m-docx-find">
          <input
            type="search"
            className="mobile-input"
            aria-label={t('webFindQuery')}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <output>
            {matches.length
              ? `${current + 1} / ${matches.length}`
              : query
                ? t('webFindNoMatch')
                : ''}
          </output>
          <button
            type="button"
            className="mobile-touch-btn mobile-btn-secondary"
            disabled={!matches.length}
            onClick={() => setCurrent((value) => (value + matches.length - 1) % matches.length)}
          >
            {t('webFindPrev')}
          </button>
          <button
            type="button"
            className="mobile-touch-btn mobile-btn-secondary"
            disabled={!matches.length}
            onClick={() => setCurrent((value) => (value + 1) % matches.length)}
          >
            {t('webFindNext')}
          </button>
        </div>
      </Sheet>
    </EditorShell>
  )
}
