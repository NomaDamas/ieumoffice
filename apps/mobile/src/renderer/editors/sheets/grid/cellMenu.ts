/**
 * Cell long-press and right-click menu logic (V5): selection targeting
 * (keeping multi-cell selections when pressing inside, expanding to a merged
 * cell when pressing outside), A1 header formatting, PC Univer command
 * dispatch (clipboard, paste special, clear, row/column insert & delete,
 * 4-direction cell shifts, and filter by selected cell), and integration with
 * PR #734's busy/edit-hold guard and streamed-workbook full-load gate.
 */
import {
  ColorKit,
  ICommandService,
  IUniverInstanceService,
  RANGE_TYPE,
  extractPureTextFromCell,
  type IRange,
} from '@univerjs/core'
import {
  ClearSelectionAllCommand,
  ClearSelectionContentCommand,
  ClearSelectionFormatCommand,
  SheetsSelectionsService,
  getSheetCommandTarget,
} from '@univerjs/sheets'
import {
  ClearSheetsFilterCriteriaCommand,
  SetSheetsFilterCriteriaCommand,
  SheetsFilterService,
  SmartToggleSheetsFilterCommand,
  type IFilterColumn,
} from '@univerjs/sheets-filter'
import { CopyCommand, CutCommand, PasteCommand } from '@univerjs/ui'
import type { Lang } from '@genoffice/i18n'
import { columnLabel } from '@genoffice/xlsx-gateway/domain/cell-address'
import { getLang, t } from '../../../../../../sheets/src/renderer/i18n/locale'
import { translateMobile } from '../../../i18n'
import {
  DELETE_RANGE_LEFT_COMMAND,
  DELETE_RANGE_UP_COMMAND,
  INSERT_COLS_COMMAND,
  INSERT_RANGE_DOWN_COMMAND,
  INSERT_RANGE_RIGHT_COMMAND,
  INSERT_ROWS_COMMAND,
  REMOVE_COLS_COMMAND,
  REMOVE_ROWS_COMMAND,
  cellsCommandParams,
} from '../../../../../../sheets/src/renderer/insert-delete-cells'
import { filterCriteriaForText } from '../../../../../../sheets/src/renderer/pick-from-list'
import type { UniverRuntime } from '../../../../../../sheets/src/renderer/univer-state'
import { pcLoadBudget } from './pcGridModules'
import { pcReorderGate } from '../journal/pcJournalModules'
import type { MobileGrid } from './mobileGrid'
import type { FullLoadPrompt } from '../toolbar/runRibbon'

export type CellMenuCommandAction =
  | 'cut'
  | 'copy'
  | 'paste'
  | 'pasteValue'
  | 'pasteFormula'
  | 'pasteFormat'
  | 'pasteColWidth'
  | 'pasteBesidesBorder'
  | 'clearContent'
  | 'clearFormat'
  | 'clearAll'
  | 'insertRow'
  | 'insertCol'
  | 'insertShiftRight'
  | 'insertShiftDown'
  | 'deleteRow'
  | 'deleteCol'
  | 'deleteShiftLeft'
  | 'deleteShiftUp'

export type CellMenuFilterAction = 'filterByValue' | 'filterByFill' | 'filterByFont' | 'clearFilter'

export type CellMenuAction = CellMenuCommandAction | CellMenuFilterAction

/** Exact PC Univer command id for each direct cell-menu action. */
export const CELL_MENU_COMMANDS: Readonly<Record<CellMenuCommandAction, string>> = {
  cut: CutCommand.id,
  copy: CopyCommand.id,
  paste: PasteCommand.id,
  pasteValue: 'sheet.command.paste-value',
  pasteFormula: 'sheet.command.paste-formula',
  pasteFormat: 'sheet.command.paste-format',
  pasteColWidth: 'sheet.command.paste-col-width',
  pasteBesidesBorder: 'sheet.command.paste-besides-border',
  clearContent: ClearSelectionContentCommand.id,
  clearFormat: ClearSelectionFormatCommand.id,
  clearAll: ClearSelectionAllCommand.id,
  insertRow: INSERT_ROWS_COMMAND,
  insertCol: INSERT_COLS_COMMAND,
  insertShiftRight: INSERT_RANGE_RIGHT_COMMAND,
  insertShiftDown: INSERT_RANGE_DOWN_COMMAND,
  deleteRow: REMOVE_ROWS_COMMAND,
  deleteCol: REMOVE_COLS_COMMAND,
  deleteShiftLeft: DELETE_RANGE_LEFT_COMMAND,
  deleteShiftUp: DELETE_RANGE_UP_COMMAND,
}

export interface RunCellMenuOptions {
  /** UI language for mobile-specific notices (defaults to active module language). */
  readonly lang?: Lang
  /** Called when a filter action needs the streamed workbook loaded first. */
  readonly onFullLoadPrompt?: (prompt: FullLoadPrompt) => void
  /** Called for user-facing notices (such as "loading..." or filter unavailable). */
  readonly onMessage?: (message: string) => void
}

function selections(runtime: UniverRuntime) {
  return runtime.univer.__getInjector().get(SheetsSelectionsService)
}

/** Whether `(row, column)` lies inside any currently active selection range. */
export function isCellInSelection(runtime: UniverRuntime, row: number, column: number): boolean {
  return (selections(runtime).getCurrentSelections() ?? []).some(
    ({ range }) =>
      row >= range.startRow &&
      row <= range.endRow &&
      column >= range.startColumn &&
      column <= range.endColumn,
  )
}

/**
 * Selects the cell under the long press / right-click, unless `keepSelection`
 * is true and the cell is already inside the selection (preserving multi-cell
 * selections like Excel). Expands to the full merged range when hitting a
 * merged cell. Does not focus Univer's hidden editor input.
 */
export function selectCellForMenu(
  runtime: UniverRuntime,
  row: number,
  column: number,
  keepSelection = false,
): void {
  if (keepSelection && isCellInSelection(runtime, row, column)) return
  const injector = runtime.univer.__getInjector()
  const target = getSheetCommandTarget(injector.get(IUniverInstanceService))
  if (!target) return
  const { worksheet, unitId, subUnitId } = target
  const maxRow = worksheet.getRowCount() - 1
  const maxCol = worksheet.getColumnCount() - 1
  if (row < 0 || column < 0 || row > maxRow || column > maxCol) return

  const merge = worksheet
    .getMergeData()
    .find(
      (area) =>
        row >= area.startRow &&
        row <= area.endRow &&
        column >= area.startColumn &&
        column <= area.endColumn,
    )
  const range: IRange = merge
    ? {
        startRow: merge.startRow,
        endRow: merge.endRow,
        startColumn: merge.startColumn,
        endColumn: merge.endColumn,
        rangeType: RANGE_TYPE.NORMAL,
      }
    : {
        startRow: row,
        endRow: row,
        startColumn: column,
        endColumn: column,
        rangeType: RANGE_TYPE.NORMAL,
      }
  injector.get(SheetsSelectionsService).setSelections(unitId, subUnitId, [
    {
      range,
      primary: {
        actualRow: range.startRow,
        actualColumn: range.startColumn,
        startRow: range.startRow,
        endRow: range.endRow,
        startColumn: range.startColumn,
        endColumn: range.endColumn,
        isMerged: merge !== undefined,
        isMergedMainCell: merge !== undefined,
      },
      style: null,
    },
  ])
}

/** Formats one IRange in Excel A1 notation (`B4` or `B4:D10`). */
export function formatRangeA1(range: IRange): string {
  const start = `${columnLabel(range.startColumn)}${range.startRow + 1}`
  if (range.startRow === range.endRow && range.startColumn === range.endColumn) return start
  return `${start}:${columnLabel(range.endColumn)}${range.endRow + 1}`
}

/** A1 label of the current selection (for the CellMenuSheet header). */
export function selectionA1Label(runtime: UniverRuntime): string {
  const range = selections(runtime).getCurrentLastSelection()?.range
  if (!range) return ''
  return formatRangeA1(range)
}

function fullLoadFilterVerdict(grid: MobileGrid): FullLoadPrompt | 'loading' | null {
  const state = grid.lazyWorkbookRef.current
  const sheetId = grid.runtime.univerAPI.getActiveWorkbook()?.getActiveSheet()?.getSheetId()
  if (!state || state.flags.preloadComplete) return null
  if (sheetId !== undefined && state.editJournal.sheets.added.has(sheetId)) return null
  const verdict = pcReorderGate.fullLoadGate({
    formulaMode: state.formulaMode,
    preloadRunning: state.flags.preloadRunning,
    cellCounts: pcLoadBudget.workbookCellCounts(state.file.sheets),
  })
  if (verdict === 'loading') return 'loading'
  if (verdict === 'offerFullLoad') return 'ask'
  return 'tooLarge'
}

async function runFilterByCell(
  grid: MobileGrid,
  by: 'value' | 'fill' | 'font',
  onNoMatch: () => void,
): Promise<boolean> {
  const { runtime } = grid
  const injector = runtime.univer.__getInjector()
  const target = getSheetCommandTarget(injector.get(IUniverInstanceService))
  const selection = injector.get(SheetsSelectionsService).getCurrentLastSelection()
  if (!target || !selection) {
    onNoMatch()
    return false
  }
  const row = selection.primary?.actualRow ?? selection.range.startRow
  const col = selection.primary?.actualColumn ?? selection.range.startColumn
  const { unitId, subUnitId, worksheet } = target
  const filterService = injector.get(SheetsFilterService)
  const commandService = injector.get(ICommandService)
  let model = filterService.getFilterModel(unitId, subUnitId)
  if (!model) {
    // Clear any stale notice before toggling so a protection/view guard refusal
    // is not doubled by the "cannot filter by the selected cell" message.
    grid.takeNotice?.()
    await commandService.executeCommand(SmartToggleSheetsFilterCommand.id)
    model = filterService.getFilterModel(unitId, subUnitId)
    if (!model) {
      if (!grid.takeNotice?.()) onNoMatch()
      return false
    }
  }
  const range = model.getRange()
  if (col < range.startColumn || col > range.endColumn) {
    onNoMatch()
    return false
  }
  let criteria: IFilterColumn
  if (by === 'value') {
    criteria = {
      colId: col,
      filters: filterCriteriaForText(extractPureTextFromCell(worksheet.getCell(row, col))),
    }
  } else {
    const style = worksheet.getComposedCellStyle(row, col)
    const rgb = by === 'fill' ? style.bg?.rgb : style.cl?.rgb
    const color = rgb ? new ColorKit(rgb).toRgbString() : null
    // Matches PC cell-context-menu.ts: default font is black, default fill is "no fill".
    criteria =
      by === 'fill'
        ? { colId: col, colorFilters: { cellFillColors: [color] } }
        : { colId: col, colorFilters: { cellTextColors: [color ?? 'rgb(0,0,0)'] } }
  }
  return (
    (await commandService.executeCommand(SetSheetsFilterCriteriaCommand.id, {
      unitId,
      subUnitId,
      col,
      criteria,
    })) === true
  )
}

function isFilterAction(action: CellMenuAction): action is CellMenuFilterAction {
  return (
    action === 'filterByValue' ||
    action === 'filterByFill' ||
    action === 'filterByFont' ||
    action === 'clearFilter'
  )
}

/**
 * Runs one cell-menu action on the current selection.
 * Copy is allowed in view mode and while busy; every edit action honours
 * `grid.isBusy()` (PR #734 edit hold + validation waiting) and passes through
 * Univer's command pipeline so protectionGuard, viewModeGuard and editJournal
 * apply identically to the desktop.
 */
export async function runCellMenuAction(
  grid: MobileGrid,
  action: CellMenuAction,
  options: RunCellMenuOptions = {},
): Promise<boolean> {
  if (action !== 'copy' && grid.isBusy()) {
    grid.refuseBusy()
    return false
  }
  const { runtime } = grid
  if (isFilterAction(action)) {
    const verdict = fullLoadFilterVerdict(grid)
    if (verdict === 'loading') {
      options.onMessage?.(t('appFullLoadRunning'))
      return false
    }
    if (verdict) {
      options.onFullLoadPrompt?.(verdict)
      return false
    }
    try {
      if (action === 'clearFilter') {
        return (
          (await runtime.univerAPI.executeCommand(ClearSheetsFilterCriteriaCommand.id)) === true
        )
      }
      const by = action === 'filterByValue' ? 'value' : action === 'filterByFill' ? 'fill' : 'font'
      const lang = options.lang ?? getLang()
      return await runFilterByCell(grid, by, () =>
        options.onMessage?.(translateMobile(lang, 'sheetsCellMenuFilterNoMatch')),
      )
    } catch {
      return false
    }
  }

  const id = CELL_MENU_COMMANDS[action]
  let params: object | undefined
  const range = selections(runtime).getCurrentLastSelection()?.range
  if (range && action === 'insertRow') {
    params = cellsCommandParams('insert', 'entire-row', range)
  } else if (range && action === 'insertCol') {
    params = cellsCommandParams('insert', 'entire-column', range)
  }
  try {
    return (await runtime.univerAPI.executeCommand(id, params)) === true
  } catch {
    // A cancelled command (protection / view / journal gate) already reported its notice.
    return false
  }
}
