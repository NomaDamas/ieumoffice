/**
 * Excel's verdict on a value typed into a cell whose validation rule stops
 * invalid entries, where Univer's own validators would judge it differently.
 *
 * Univer's check runs right after the edit lands and rolls the edit back on
 * anything but VALID. Excel accepts several entries Univer rejects there:
 * - a formula (Univer has not computed it yet, so the cell reads as blank);
 * - a date Univer cannot read back from the cell's display text (a Korean
 *   date format, a bare serial number in a General cell);
 * - a list entry that differs only in case, or that matches a numeric item
 *   by value (`10%` against 0.1);
 * - a list whose source range is not resident yet (another sheet of a
 *   streamed workbook) — nothing can be judged, so nothing is refused.
 * Those entries are accepted here before Univer's check runs. Every other
 * entry goes on to Univer's check unchanged, so this never refuses more than
 * Univer did; it only lets through what Excel lets through.
 *
 * The phone's data-validation UI plugin has no reject step at all; there
 * `onReject` makes this the reject step (Univer's verdict, Excel's message).
 */
import {
  CellValueType,
  DataValidationErrorStyle,
  DataValidationStatus,
  getNumfmtParseValueFilter,
  type ICellData,
  type IDataValidationRule,
  type Nullable,
  type Workbook,
} from '@univerjs/core'
import {
  DataValidatorRegistryService,
  SheetDataValidationModel,
  SheetsDataValidationValidatorService,
} from '@univerjs/preset-sheets-data-validation'
import { SheetInterceptorService, VALIDATE_CELL } from '@univerjs/sheets'

import { absoluteListSource, isNumericLiteral, type ListSource } from './data-validation-defaults'
import { parseKoreanDateText } from './korean-date-input'
import type { LazyWorkbookState, UniverRuntime } from './univer-state'

/// Whole-column sources are scanned only this far; a longer one stays unjudged.
const MAX_SOURCE_CELLS = 100_000

function entryValue(cell: Nullable<ICellData>): string | number | boolean | null {
  if (!cell) return null
  if (cell.p) return cell.p.body?.dataStream.replace(/\r?\n$/, '').replace(/\r$/, '') ?? null
  if (cell.v === null || cell.v === undefined || cell.v === '') return null
  if (cell.t === CellValueType.BOOLEAN) return cell.v === 1 || cell.v === true || cell.v === 'TRUE'
  return cell.v as string | number
}

/// The number an item stands for when typed into a cell (`10%`, `1,000`,
/// `3-1`, `10월 29일`), or null when it stays text.
function itemNumber(item: string): number | null {
  const text = item.trim()
  if (text === '') return null
  if (Number.isFinite(Number(text))) return Number(text)
  const parsed = getNumfmtParseValueFilter(text)?.v
  if (typeof parsed === 'number' && Number.isFinite(parsed)) return parsed
  return parseKoreanDateText(text)
}

/// Excel's list match: text without regard to case, numbers by value.
function matchesItem(entry: string | number | boolean, item: unknown): boolean {
  if (item === null || item === undefined || item === '') return false
  if (typeof entry === 'boolean') {
    return typeof item === 'boolean'
      ? item === entry
      : String(item).toUpperCase() === String(entry).toUpperCase()
  }
  if (typeof entry === 'number') {
    const value = typeof item === 'number' ? item : itemNumber(String(item))
    if (value !== null && value === entry) return true
  }
  return String(entry).toLowerCase() === String(item).toLowerCase()
}

function sourceIsResident(
  state: LazyWorkbookState | null,
  sheetId: string,
  source: ListSource,
): boolean {
  if (!state || state.flags.preloadComplete) return true
  const loaded = state.loadedRanges.get(sheetId)
  return (
    loaded !== undefined &&
    source.startRow >= loaded.startRow &&
    source.endRow <= loaded.endRow &&
    source.startColumn >= loaded.startColumn &&
    source.endColumn <= loaded.endColumn
  )
}

/** true: Excel accepts the entry, whatever Univer's check would say. */
export function excelAcceptsEntry(
  rule: IDataValidationRule,
  cell: Nullable<ICellData>,
  context: {
    readonly workbook: Workbook
    readonly sheetId: string
    readonly state: LazyWorkbookState | null
  },
): boolean {
  // A formula is judged by its result, which Univer has not computed yet.
  if (cell?.f || cell?.si) return true
  const entry = entryValue(cell)
  if (entry === null) return false
  if (rule.type === 'date') {
    if (typeof entry !== 'number' || !isNumericLiteral(rule.formula1)) return false
    const first = Number(rule.formula1)
    const second = isNumericLiteral(rule.formula2) ? Number(rule.formula2) : Number.NaN
    switch (rule.operator) {
      case 'between':
        return entry >= Math.min(first, second) && entry <= Math.max(first, second)
      case 'notBetween':
        return entry < Math.min(first, second) || entry > Math.max(first, second)
      case 'equal':
        return entry === first
      case 'notEqual':
        return entry !== first
      case 'greaterThan':
        return entry > first
      case 'greaterThanOrEqual':
        return entry >= first
      case 'lessThan':
        return entry < first
      case 'lessThanOrEqual':
        return entry <= first
      default:
        return false
    }
  }
  if (rule.type !== 'list') return false
  const formula = rule.formula1?.trim() ?? ''
  if (!formula.startsWith('=')) {
    return formula.split(',').some((item) => matchesItem(entry, item.trim()))
  }
  const source = absoluteListSource(formula)
  if (!source) return false
  const sheet = source.sheetName
    ? context.workbook.getSheetBySheetName(source.sheetName)
    : context.workbook.getSheetBySheetId(context.sheetId)
  if (!sheet) return true
  const endRow = Math.min(source.endRow, sheet.getRowCount() - 1)
  if (
    (endRow - source.startRow + 1) * (source.endColumn - source.startColumn + 1) >
    MAX_SOURCE_CELLS
  ) {
    return true
  }
  if (!sourceIsResident(context.state, sheet.getSheetId(), { ...source, endRow })) return true
  let items = 0
  for (let row = source.startRow; row <= endRow; row += 1) {
    for (let column = source.startColumn; column <= source.endColumn; column += 1) {
      const item = sheet.getCellRaw(row, column)
      // A formula item without its result yet cannot be compared.
      if ((item?.f || item?.si) && (item.v === null || item.v === undefined)) return true
      const value = entryValue(item)
      if (value === null) continue
      items += 1
      if (matchesItem(entry, value)) return true
    }
  }
  // An empty source offers nothing to compare against.
  return items === 0
}

export function installDataValidationEntry(
  runtime: UniverRuntime,
  lazyWorkbookRef: { readonly current: LazyWorkbookState | null },
  options: { readonly onReject?: (message: string) => void } = {},
): { dispose(): void } {
  const injector = runtime.univer.__getInjector()
  const interceptors = injector.get(SheetInterceptorService)
  const model = injector.get(SheetDataValidationModel)
  const dispose = interceptors.writeCellInterceptor.intercept(VALIDATE_CELL, {
    // Ahead of Univer's reject step, which runs at the default priority. The
    // chain passes each handler's return value on and stops at a handler
    // that does not call next(): an accepted entry stops it here, so Univer
    // neither judges it nor opens its dialog.
    priority: 10,
    handler: (lastResult, context, next) => {
      const { unitId, subUnitId, row, col, workbook, worksheet } = context
      const rule = model.getRuleByLocation(unitId, subUnitId, row, col)
      if (!rule || rule.errorStyle !== DataValidationErrorStyle.STOP) return next(lastResult)
      const state = lazyWorkbookRef.current
      const cell = worksheet.getCellRaw(row, col)
      if (excelAcceptsEntry(rule, cell, { workbook, sheetId: subUnitId, state })) {
        return lastResult
      }
      const { onReject } = options
      if (!onReject) return next(lastResult)
      return (async () => {
        if ((await lastResult) === false) return false
        const status = await injector
          .get(SheetsDataValidationValidatorService)
          .validatorCell(unitId, subUnitId, row, col)
        if (status !== DataValidationStatus.INVALID) return true
        const validator = injector.get(DataValidatorRegistryService).getValidatorItem(rule.type)
        onReject(validator?.getRuleFinalError(rule, { unitId, subUnitId, row, col }) ?? '')
        return false
      })()
    },
  })
  return { dispose }
}
