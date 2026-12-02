import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { IconFitWidth, IconFileText, IconImage } from '../../components/MobileIcons'
import { Sheet } from '../../components/Sheet'
import {
  IconMindmapFoldAll,
  IconMindmapPresent,
  IconMindmapTheme,
  IconMindmapUnfoldAll,
} from '../../components/icons/mindmap'
import { Button, InlineNotice, StickyActions, iconPx } from '../../ds'
import { useMobileLocale } from '../../i18n'
import { EditorShell, type EditorQuickActionItem } from '../../shell/EditorShell'
import type { EditorWorkspaceProps } from '../editorKind'
import type { MindmapDocumentController } from './document'
import { MindmapCanvas } from './MindmapCanvas'
import { MindmapSheetSwitcher } from './SheetSwitcher'
import './mindmap.css'

export interface MindmapWorkspaceProps {
  readonly doc: MindmapDocumentController
  readonly workspaceProps: EditorWorkspaceProps
}

/**
 * Mobile v2 track V1 mind map workspace (M1 core shell: view/edit mode, sheets, notices, undo/redo,
 * fit/fold, hidden-element delete confirmation). M2 & M3 layers plug into this workspace.
 */
export function MindmapWorkspace({ doc, workspaceProps }: MindmapWorkspaceProps) {
  const { frame, mode, canEdit, lang } = workspaceProps
  const { t } = useMobileLocale()
  const state = useSyncExternalStore(doc.subscribe, doc.getState, doc.getState)
  const [noticeDismissed, setNoticeDismissed] = useState(false)

  const isEdit = mode === 'edit' && canEdit
  const tabs = doc.session.tabs()
  const activeKey = tabs.some((tab) => tab.key === state.activeSheetKey)
    ? state.activeSheetKey
    : (tabs[0]?.key ?? '')
  const activeController = doc.getController(activeKey)

  // Surface opening notices (preserved hidden elements or unknown theme) and re-translate on lang change.
  const openNoticeText = useMemo(() => {
    if (noticeDismissed) return null
    if (doc.notices.preserved > 0) {
      return t('mindmapNoticePreserved', { count: doc.notices.preserved })
    }
    if (doc.notices.unknownTheme) {
      return t('mindmapNoticeTheme')
    }
    return null
  }, [doc.notices.preserved, doc.notices.unknownTheme, noticeDismissed, t, lang])

  useEffect(() => {
    if (doc.recovered) doc.host.markDirty(true)
  }, [doc])

  const handleFit = () => {
    activeController?.zoomFit()
  }

  const handleAddSheet = () => {
    const nextNum = tabs.length + 1
    const created = doc.session.addSheet({
      sheetTitle: t('mindmapSheetDefaultName', { n: nextNum }),
      rootTitle: t('mindmapCentralTopic'),
    })
    doc.setActiveSheet(created.key)
  }

  const handleRenameSheet = (key: string, title: string) => {
    doc.session.renameSheet(key, title)
  }

  const handleDeleteSheet = (key: string) => {
    const idx = doc.session.indexOf(key)
    const res = doc.session.deleteSheet(key)
    if (!res.ok) return
    const nextTabs = doc.session.tabs()
    const nextTab = nextTabs[Math.min(idx, nextTabs.length - 1)]
    if (nextTab) doc.setActiveSheet(nextTab.key)
  }

  const quickActions: EditorQuickActionItem[] = [
    {
      id: 'undo',
      label: t('undo'),
      onPress: () => {
        activeController?.undo()
      },
    },
    {
      id: 'redo',
      label: t('redo'),
      onPress: () => {
        activeController?.redo()
      },
    },
  ]

  const viewTools: EditorQuickActionItem[] = [
    {
      id: 'fitWidth',
      label: t('mindmapZoomFit'),
      shortLabel: t('mindmapFitShort'),
      icon: <IconFitWidth size={iconPx('s')} />,
      showLabel: true,
      onPress: handleFit,
      testId: 'mindmap-view-fit',
    },
    {
      id: 'present',
      label: t('mindmapPresent'),
      shortLabel: t('mindmapPresent'),
      icon: <IconMindmapPresent size={iconPx('s')} />,
      showLabel: true,
      onPress: () => {},
      testId: 'mindmap-view-present',
    },
  ]

  const moreItems: EditorQuickActionItem[] = [
    {
      id: 'mindmap-theme-layout',
      label: t('mindmapThemeLayout'),
      icon: <IconMindmapTheme size={iconPx('m')} />,
      section: 'document',
      onPress: () => {},
    },
    {
      id: 'mindmap-fold-all',
      label: t('mindmapFoldAll'),
      icon: <IconMindmapFoldAll size={iconPx('m')} />,
      section: 'document',
      onPress: () => activeController?.setAllFolded(true),
    },
    {
      id: 'mindmap-unfold-all',
      label: t('mindmapUnfoldAll'),
      icon: <IconMindmapUnfoldAll size={iconPx('m')} />,
      section: 'document',
      onPress: () => activeController?.setAllFolded(false),
    },
    {
      id: 'mindmap-save-png',
      label: t('mindmapSavePng'),
      icon: <IconImage size={iconPx('m')} />,
      section: 'file',
      onPress: () => void doc.exportArtifact('png', 'save'),
    },
    {
      id: 'mindmap-save-svg',
      label: t('mindmapSaveSvg'),
      icon: <IconImage size={iconPx('m')} />,
      section: 'file',
      onPress: () => void doc.exportArtifact('svg', 'save'),
    },
    {
      id: 'mindmap-save-md',
      label: t('mindmapSaveMarkdown'),
      icon: <IconFileText size={iconPx('m')} />,
      section: 'file',
      onPress: () => void doc.exportArtifact('md', 'save'),
    },
  ]

  return (
    <EditorShell
      {...frame}
      aiEnabled={false}
      keyboardLockable={false}
      showDefaultEditToolbar={false}
      noticeBanner={frame.noticeBanner ?? openNoticeText}
      onDismissNotice={
        frame.noticeBanner ? frame.onDismissNotice : () => setNoticeDismissed(true)
      }
      quickActions={quickActions}
      viewTools={viewTools}
      moreItems={moreItems}
      onFitToWidth={handleFit}
    >
      <div className="mindmap-stage" data-editor="mindmap" data-testid="mindmap-workspace">
        {state.exporting && (
          <InlineNotice message={t('mindmapExportWorking')} testId="mindmap-export-notice" />
        )}
        <div className="mindmap-body-row">
          <div className="mindmap-canvas-column">
            <MindmapCanvas doc={doc} activeSheetKey={activeKey} editable={isEdit} />
            <MindmapSheetSwitcher
              tabs={tabs}
              activeKey={activeKey}
              editable={isEdit}
              onSelect={(key) => doc.setActiveSheet(key)}
              onAdd={handleAddSheet}
              onRename={handleRenameSheet}
              onDelete={handleDeleteSheet}
            />
          </div>
        </div>
      </div>

      <Sheet
        open={state.deleteConfirm !== null}
        title={t('mindmapDeleteHiddenTitle')}
        closeLabel={t('cancel')}
        onClose={() => state.deleteConfirm?.resolve(false)}
        detent="auto"
        testId="mindmap-delete-hidden-sheet"
      >
        {state.deleteConfirm && (
          <div className="mindmap-field-sheet">
            <p className="mindmap-field-hint">
              {t('mindmapDeleteHiddenBody', { count: state.deleteConfirm.count })}
            </p>
            <StickyActions>
              <Button variant="ghost" onClick={() => state.deleteConfirm?.resolve(false)}>
                {t('cancel')}
              </Button>
              <Button
                variant="danger"
                onClick={() => state.deleteConfirm?.resolve(true)}
                data-testid="mindmap-delete-hidden-ok"
              >
                {t('mindmapDelete')}
              </Button>
            </StickyActions>
          </div>
        )}
      </Sheet>
    </EditorShell>
  )
}
