/**
 * Our cell context menu sheet (V5), replacing Univer's built-in context menu.
 * - View mode (Q1): one-row read-only [Copy] menu.
 * - Edit mode: 3 quick tiles (Cut, Copy, Paste) + action rows + sub-screens
 *   for Paste Special, Clear, Insert & Delete (rows, columns & 4-direction
 *   cell shifts, Q4), and Filter, plus shortcuts to Cell format and
 *   Conditional formatting.
 */
import { useEffect, useState } from 'react'
import type { Lang } from '@genoffice/i18n'
import type { DocumentMode } from '@genoffice/mobile-bridge/view-edit-gate'
import { Sheet } from '../../../components/Sheet'
import {
  IconCellFormat,
  IconChevronNext,
  IconChevronPrevious,
  IconClearCells,
  IconConditionalFormat,
  IconCopyCell,
  IconCutCell,
  IconPasteCell,
  IconPasteSpecial,
  IconRowsColumns,
  IconShiftCells,
  IconSortFilter,
} from '../../../components/icons/sheets'
import { ActionList, ActionTiles, Button, ListRow, iconPx } from '../../../ds'
import { translateMobile, type MobileStringKey } from '../../../i18n'
import { tFor, type StringKey } from '../../../../../../sheets/src/renderer/i18n/locale'
import { HeaderActionIcon } from './HeaderMenuIcons'
import type { MobileGrid } from './mobileGrid'
import type { FullLoadPrompt } from '../toolbar/runRibbon'
import type { ToolbarPanel } from '../toolbar/panels'
import { runCellMenuAction, selectionA1Label, type CellMenuAction } from './cellMenu'

type SubPage = 'main' | 'pasteSpecial' | 'clear' | 'insertDelete' | 'filter'

export interface CellMenuSheetProps {
  readonly open: boolean
  readonly grid: MobileGrid
  readonly mode: DocumentMode
  readonly lang: Lang
  readonly onClose: () => void
  readonly onOpenPanel?: (panel: ToolbarPanel) => void
  readonly onFullLoadPrompt?: (prompt: FullLoadPrompt) => void
  readonly onMessage?: (message: string) => void
}

export function CellMenuSheet({
  open,
  grid,
  mode,
  lang,
  onClose,
  onOpenPanel,
  onFullLoadPrompt,
  onMessage,
}: CellMenuSheetProps) {
  const [page, setPage] = useState<SubPage>('main')
  const [label, setLabel] = useState('')

  useEffect(() => {
    if (!open) return
    setPage('main')
    setLabel(selectionA1Label(grid.runtime))
  }, [open, grid])

  if (!open) return null

  const t = (key: MobileStringKey) => translateMobile(lang, key)
  const pcT = (key: StringKey) => tFor(lang, key)
  const title = label || t('sheetsCellMenuFormat')

  const execute = (action: CellMenuAction) => {
    if (action !== 'copy' && grid.isBusy()) {
      grid.refuseBusy()
      return
    }
    onClose()
    void runCellMenuAction(grid, action, {
      lang,
      ...(onFullLoadPrompt ? { onFullLoadPrompt } : {}),
      ...(onMessage ? { onMessage } : {}),
    })
  }

  const openPanel = (panel: ToolbarPanel) => {
    if (grid.isBusy()) {
      grid.refuseBusy()
      return
    }
    onClose()
    onOpenPanel?.(panel)
  }

  // Q1: View mode shows a read-only Copy-only menu.
  if (mode === 'view') {
    return (
      <Sheet
        open
        title={title}
        closeLabel={t('cancel')}
        onClose={onClose}
        initialDetent="auto"
        testId="sheets-cell-menu"
      >
        <ActionList
          testId="sheets-cell-view-actions"
          items={[
            {
              id: 'copy',
              label: t('sheetsCellMenuCopy'),
              icon: <IconCopyCell size={iconPx('m')} />,
              testId: 'sheets-cell-copy',
              onSelect: () => execute('copy'),
            },
          ]}
        />
      </Sheet>
    )
  }

  const subHeader = (subTitle: string) => (
    <div className="m-sheets-cell-subhead">
      <Button
        variant="ghost"
        icon={<IconChevronPrevious size={iconPx('m')} className="m-sheets-cell-chevron" />}
        onClick={() => setPage('main')}
        data-testid="sheets-cell-back"
      >
        {t('back')}
      </Button>
      <span className="m-sheets-cell-subtitle">{subTitle}</span>
    </div>
  )

  return (
    <Sheet
      open
      title={title}
      closeLabel={t('cancel')}
      onClose={onClose}
      initialDetent="auto"
      testId="sheets-cell-menu"
    >
      {page === 'main' && (
        <div className="m-sheets-cell-menu">
          <div className="m-sheets-cell-tiles">
            <ActionTiles
              items={[
                {
                  id: 'cut',
                  label: t('sheetsCellMenuCut'),
                  icon: <IconCutCell size={iconPx('m')} />,
                  testId: 'sheets-cell-cut',
                  onPress: () => execute('cut'),
                },
                {
                  id: 'copy',
                  label: t('sheetsCellMenuCopy'),
                  icon: <IconCopyCell size={iconPx('m')} />,
                  testId: 'sheets-cell-copy',
                  onPress: () => execute('copy'),
                },
                {
                  id: 'paste',
                  label: pcT('appPaste'),
                  icon: <IconPasteCell size={iconPx('m')} />,
                  testId: 'sheets-cell-paste',
                  onPress: () => execute('paste'),
                },
              ]}
            />
          </div>
          <div className="m-sheets-cell-rows">
            <ListRow
              title={pcT('appPasteSpecial')}
              leading={<IconPasteSpecial size={iconPx('m')} />}
              trailing={<IconChevronNext size={iconPx('m')} className="m-sheets-cell-chevron" />}
              onPress={() => setPage('pasteSpecial')}
              testId="sheets-cell-sub-pasteSpecial"
            />
            <ListRow
              title={pcT('appClear')}
              leading={<IconClearCells size={iconPx('m')} />}
              trailing={<IconChevronNext size={iconPx('m')} className="m-sheets-cell-chevron" />}
              onPress={() => setPage('clear')}
              testId="sheets-cell-sub-clear"
            />
            <ListRow
              title={t('sheetsCellMenuInsertDelete')}
              leading={<IconRowsColumns size={iconPx('m')} />}
              trailing={<IconChevronNext size={iconPx('m')} className="m-sheets-cell-chevron" />}
              onPress={() => setPage('insertDelete')}
              testId="sheets-cell-sub-insertDelete"
            />
            <hr className="m-sheets-cell-divider" />
            <ListRow
              title={t('sheetsCellMenuFormat')}
              leading={<IconCellFormat size={iconPx('m')} />}
              onPress={() => openPanel('format')}
              testId="sheets-cell-open-format"
            />
            <ListRow
              title={pcT('appConditionalFormatting')}
              leading={<IconConditionalFormat size={iconPx('m')} />}
              onPress={() => openPanel('conditionalFormat')}
              testId="sheets-cell-open-cf"
            />
            <ListRow
              title={pcT('appCtxFilter')}
              leading={<IconSortFilter size={iconPx('m')} />}
              trailing={<IconChevronNext size={iconPx('m')} className="m-sheets-cell-chevron" />}
              onPress={() => setPage('filter')}
              testId="sheets-cell-sub-filter"
            />
          </div>
        </div>
      )}

      {page === 'pasteSpecial' && (
        <div className="m-sheets-cell-menu" data-testid="sheets-cell-page-pasteSpecial">
          {subHeader(pcT('appPasteSpecial'))}
          <ActionList
            items={[
              {
                id: 'pasteValue',
                label: pcT('appPasteValuesOnly'),
                icon: <IconPasteSpecial size={iconPx('m')} />,
                testId: 'sheets-cell-pasteValue',
                onSelect: () => execute('pasteValue'),
              },
              {
                id: 'pasteFormula',
                label: pcT('appPasteFormulasOnly'),
                icon: <IconPasteSpecial size={iconPx('m')} />,
                testId: 'sheets-cell-pasteFormula',
                onSelect: () => execute('pasteFormula'),
              },
              {
                id: 'pasteFormat',
                label: pcT('appPasteFormattingOnly'),
                icon: <IconPasteSpecial size={iconPx('m')} />,
                testId: 'sheets-cell-pasteFormat',
                onSelect: () => execute('pasteFormat'),
              },
              {
                id: 'pasteColWidth',
                label: pcT('appPasteColWidths'),
                icon: <IconPasteSpecial size={iconPx('m')} />,
                testId: 'sheets-cell-pasteColWidth',
                onSelect: () => execute('pasteColWidth'),
              },
              {
                id: 'pasteBesidesBorder',
                label: pcT('appPasteExceptBorders'),
                icon: <IconPasteSpecial size={iconPx('m')} />,
                testId: 'sheets-cell-pasteBesidesBorder',
                onSelect: () => execute('pasteBesidesBorder'),
              },
            ]}
          />
        </div>
      )}

      {page === 'clear' && (
        <div className="m-sheets-cell-menu" data-testid="sheets-cell-page-clear">
          {subHeader(pcT('appClear'))}
          <ActionList
            items={[
              {
                id: 'clearContent',
                label: pcT('appClearContents'),
                icon: <IconClearCells size={iconPx('m')} />,
                testId: 'sheets-cell-clearContent',
                onSelect: () => execute('clearContent'),
              },
              {
                id: 'clearFormat',
                label: pcT('appClearFormats'),
                icon: <IconClearCells size={iconPx('m')} />,
                testId: 'sheets-cell-clearFormat',
                onSelect: () => execute('clearFormat'),
              },
              {
                id: 'clearAll',
                label: pcT('appClearAll'),
                icon: <IconClearCells size={iconPx('m')} />,
                danger: true,
                testId: 'sheets-cell-clearAll',
                onSelect: () => execute('clearAll'),
              },
            ]}
          />
        </div>
      )}

      {page === 'insertDelete' && (
        <div className="m-sheets-cell-menu" data-testid="sheets-cell-page-insertDelete">
          {subHeader(t('sheetsCellMenuInsertDelete'))}
          <ActionList
            items={[
              {
                id: 'insertRow',
                label: t('sheetsInsertRowsAbove'),
                icon: <HeaderActionIcon axis="row" action="insertBefore" />,
                testId: 'sheets-cell-insertRow',
                onSelect: () => execute('insertRow'),
              },
              {
                id: 'insertCol',
                label: t('sheetsInsertColumnsLeft'),
                icon: <HeaderActionIcon axis="column" action="insertBefore" />,
                testId: 'sheets-cell-insertCol',
                onSelect: () => execute('insertCol'),
              },
              {
                id: 'insertShiftRight',
                label: pcT('dlgCellsShiftRight'),
                icon: <IconShiftCells direction="right" size={iconPx('m')} />,
                testId: 'sheets-cell-insertShiftRight',
                onSelect: () => execute('insertShiftRight'),
              },
              {
                id: 'insertShiftDown',
                label: pcT('dlgCellsShiftDown'),
                icon: <IconShiftCells direction="down" size={iconPx('m')} />,
                testId: 'sheets-cell-insertShiftDown',
                onSelect: () => execute('insertShiftDown'),
              },
              {
                id: 'deleteRow',
                label: t('sheetsDeleteRows'),
                icon: <HeaderActionIcon axis="row" action="remove" />,
                danger: true,
                testId: 'sheets-cell-deleteRow',
                onSelect: () => execute('deleteRow'),
              },
              {
                id: 'deleteCol',
                label: t('sheetsDeleteColumns'),
                icon: <HeaderActionIcon axis="column" action="remove" />,
                danger: true,
                testId: 'sheets-cell-deleteCol',
                onSelect: () => execute('deleteCol'),
              },
              {
                id: 'deleteShiftLeft',
                label: pcT('dlgCellsShiftLeft'),
                icon: <IconShiftCells direction="left" size={iconPx('m')} />,
                danger: true,
                testId: 'sheets-cell-deleteShiftLeft',
                onSelect: () => execute('deleteShiftLeft'),
              },
              {
                id: 'deleteShiftUp',
                label: pcT('dlgCellsShiftUp'),
                icon: <IconShiftCells direction="up" size={iconPx('m')} />,
                danger: true,
                testId: 'sheets-cell-deleteShiftUp',
                onSelect: () => execute('deleteShiftUp'),
              },
            ]}
          />
        </div>
      )}

      {page === 'filter' && (
        <div className="m-sheets-cell-menu" data-testid="sheets-cell-page-filter">
          {subHeader(pcT('appCtxFilter'))}
          <ActionList
            items={[
              {
                id: 'filterByValue',
                label: pcT('appCtxFilterByValue'),
                icon: <IconSortFilter size={iconPx('m')} />,
                testId: 'sheets-cell-filterByValue',
                onSelect: () => execute('filterByValue'),
              },
              {
                id: 'filterByFill',
                label: pcT('appCtxFilterByFill'),
                icon: <IconSortFilter size={iconPx('m')} />,
                testId: 'sheets-cell-filterByFill',
                onSelect: () => execute('filterByFill'),
              },
              {
                id: 'filterByFont',
                label: pcT('appCtxFilterByFont'),
                icon: <IconSortFilter size={iconPx('m')} />,
                testId: 'sheets-cell-filterByFont',
                onSelect: () => execute('filterByFont'),
              },
              {
                id: 'clearFilter',
                label: pcT('appCtxClearFilter'),
                icon: <IconClearCells size={iconPx('m')} />,
                testId: 'sheets-cell-clearFilter',
                onSelect: () => execute('clearFilter'),
              },
            ]}
          />
        </div>
      )}
    </Sheet>
  )
}
