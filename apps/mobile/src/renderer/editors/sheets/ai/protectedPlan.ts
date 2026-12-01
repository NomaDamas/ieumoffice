/**
 * What a protected sheet refuses of an AI plan, found before the plan is applied. The guard
 * (grid/protectionGuard.ts) stops the commands of an apply too, but the desktop's executor does not see
 * that (it would tell the model the change was made), and a large fill of one value sends none.
 */
import type { IRange } from '@univerjs/core'
import { parseAddress, parseRange } from '@genoffice/xlsx-gateway/domain/cell-address'
import type { ChangePlan } from '@genoffice/xlsx-gateway/domain/workbook.types'
import { joinCells } from '../../../../../../sheets/src/renderer/ai-change-marks'
import type { ProtectionGuard } from '../grid/protectionGuard'

/** A command of the guard's list that stands for a kind of edit. */
const EDIT = 'sheet.command.auto-fill'
const FORMAT = 'sheet.command.set-style'
export const OP_COMMANDS: Readonly<Record<string, string>> = {
  clear_range: EDIT,
  convert_to_values: EDIT,
  fill_range: EDIT,
  find_replace: EDIT,
  copy_range: EDIT,
  move_range: EDIT,
  merge_cells: FORMAT,
  unmerge_cells: FORMAT,
  set_row_height: 'sheet.command.set-row-height',
  set_rows_hidden: 'sheet.command.set-rows-hidden',
  set_col_width: 'sheet.command.set-worksheet-col-width',
  set_cols_hidden: 'sheet.command.set-col-hidden',
  insert_rows: 'sheet.command.insert-row',
  insert_cols: 'sheet.command.insert-col',
  delete_rows: 'sheet.command.remove-row',
  delete_cols: 'sheet.command.remove-col',
  set_hyperlink: 'sheet.command.add-hyper-link',
  sort_range: 'sheet.command.sort-range',
  set_filter: 'sheet.command.set-filter-range',
  clear_filter: 'sheet.command.remove-sheet-filter',
  set_filter_criteria: 'sheet.command.set-filter-criteria',
}

interface RangeOp {
  readonly op: string
  readonly sheetId?: string
  readonly sourceSheetId?: string
  readonly range?: string
  readonly source?: string
  readonly target?: string
}

/** The cells a copy or move lands on: its target may be just the top-left cell. */
function landing(source: string, target: string): IRange {
  const from = parseRange(source)
  const to = parseRange(target)
  return {
    ...to,
    endRow: Math.max(to.endRow, to.startRow + from.endRow - from.startRow),
    endColumn: Math.max(to.endColumn, to.startColumn + from.endColumn - from.startColumn),
  }
}

/** The places an op writes, by sheet. */
function written(op: RangeOp): Array<readonly [sheetId: string, range: IRange]> {
  const { sheetId, source, target, range } = op
  if (!sheetId) return []
  if (op.op === 'fill_range') return target ? [[sheetId, parseRange(target)]] : []
  if ((op.op === 'copy_range' || op.op === 'move_range') && source && target) {
    const to = [sheetId, landing(source, target)] as const
    return op.op === 'copy_range' ? [to] : [to, [op.sourceSheetId ?? sheetId, parseRange(source)]]
  }
  return range ? [[sheetId, parseRange(range)]] : []
}

export function protectedPlanRefusal(
  plan: Pick<ChangePlan, 'cellChanges' | 'formatChanges' | 'structuralChanges'>,
  protection: Pick<ProtectionGuard, 'refusal'>,
): string | null {
  const refusal = (command: string, sheetId: string, ranges: readonly IRange[] = []) =>
    protection.refusal(command, { subUnitId: sheetId, ranges })
  const cells = new Map<string, { row: number; column: number }[]>()
  for (const { sheetId, address } of plan.cellChanges) {
    const list = cells.get(sheetId) ?? []
    list.push(parseAddress(address))
    cells.set(sheetId, list)
  }
  for (const [sheetId, list] of cells) {
    const refused = refusal(EDIT, sheetId, joinCells(list))
    if (refused !== null) return refused
  }
  for (const { sheetId } of plan.formatChanges) {
    const refused = refusal(FORMAT, sheetId)
    if (refused !== null) return refused
  }
  for (const { op } of plan.structuralChanges as readonly { op: RangeOp }[]) {
    const command = OP_COMMANDS[op.op]
    if (command === undefined || !op.sheetId) continue
    const places = command === EDIT ? written(op) : ([[op.sheetId, null]] as const)
    for (const [sheetId, range] of places) {
      const refused = refusal(command, sheetId, range ? [range] : [])
      if (refused !== null) return refused
    }
  }
  return null
}
