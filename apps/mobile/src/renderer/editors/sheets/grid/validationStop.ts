/**
 * A typed value that a data-validation rule of the "stop" kind refuses is taken back, as on the desktop.
 * Univer's mobile validation UI registers no such check; the desktop's (`DataValidationRejectInputController`,
 * not exported by Univer 0.25.1) is repeated here, with the rule's own message as the phone's notice
 * in place of the desktop's dialog.
 *
 * The rule answers after the value was written, and other edits may come in between. Univer rolls a
 * refused write back only while it is the last edit; here it is taken back by its own undo entry, wherever
 * that is by then, so that Univer's rollback finds nothing left to do. Until the answer no row or column moves
 * (the entry's cells would be other cells), a save waits (`settled`), and so does view mode.
 */
import {
  DataValidationErrorStyle,
  DataValidationStatus,
  ICommandService,
  IUndoRedoService,
  IUniverInstanceService,
  Tools,
  UniverInstanceType,
  sequenceExecute,
  type ICellData,
  type IMutationInfo,
  type Workbook,
} from '@univerjs/core'
import { DataValidatorRegistryService } from '@univerjs/data-validation'
import {
  SetRangeValuesCommand,
  SetRangeValuesMutation,
  SheetInterceptorService,
  VALIDATE_CELL,
  type ISheetLocation,
} from '@univerjs/sheets'
import {
  SheetDataValidationModel,
  SheetsDataValidationValidatorService,
} from '@univerjs/sheets-data-validation'
import { t } from '../../../../../../sheets/src/renderer/i18n/locale'
import {
  journalSuppression,
  type UniverRuntime,
} from '../../../../../../sheets/src/renderer/univer-state'
import { pcAppConstants } from '../journal/pcJournalModules'
import { mergeUndoEntries, takeBackEdit } from '../journal/undoRestore'
import type { CellPlace } from './commitCell'

/** A rule that has not answered by then is not waited for (as on the desktop, where nothing waits). */
export const VALIDATION_WAIT_MS = 5_000
/** Between two questions while Univer is judging the same cell on its own. */
const ASK_AGAIN_MS = 20

export interface ValidationStop {
  /** After the answers that are still out; false when one of them refused a value. */
  settled(): Promise<boolean>
  dispose(): void
}

export interface ValidationStopOptions {
  readonly notify: (message: string) => void
  /** In place of Univer's sentence for a rule without its own, which it has no words for in `lang`. */
  readonly fallback?: () => string | null
  /** Takes the cell's value back (`take`) without the loss of what is typed in its open editor. */
  readonly keepTyped?: (place: CellPlace, take: () => void) => Promise<void>
}

interface UndoItem {
  readonly id?: string
  readonly undoMutations: IMutationInfo[]
  readonly redoMutations: IMutationInfo[]
}

/** The stacks themselves (the service gives no access to an entry that is not the last). */
interface UndoStacks {
  readonly _undoStacks?: ReadonlyMap<string, UndoItem[]>
  readonly _redoStacks?: ReadonlyMap<string, UndoItem[]>
  _updateStatus?(): void
}

interface Write {
  readonly place: CellPlace
  /** The undo entry of the write; null when it went into another one's (a batch). */
  readonly item: UndoItem | null
  readonly before: ICellData | null
  readonly written: string
}

function touches(item: UndoItem, place: CellPlace): boolean {
  return [...item.redoMutations, ...item.undoMutations].some((mutation) => {
    if (mutation.id !== SetRangeValuesMutation.id) return false
    const params = mutation.params as {
      subUnitId?: string
      cellValue?: Record<number, Record<number, unknown>>
    }
    return (
      params.subUnitId === place.sheetId &&
      params.cellValue?.[place.row]?.[place.column] !== undefined
    )
  })
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

export function installValidationStop(
  runtime: UniverRuntime,
  options: ValidationStopOptions,
): ValidationStop {
  const C = pcAppConstants
  const injector = runtime.univer.__getInjector()
  const model = injector.get(SheetDataValidationModel)
  const validators = injector.get(DataValidatorRegistryService)
  const cells = injector.get(SheetsDataValidationValidatorService)
  const commands = injector.get(ICommandService)
  const instances = injector.get(IUniverInstanceService)
  const undoRedo = injector.get(IUndoRedoService) as unknown as UndoStacks
  const pending = new Set<Promise<boolean>>()
  let refusals = 0
  let disposed = false

  const sheetOf = ({ unitId, sheetId }: CellPlace) =>
    instances.getUnit<Workbook>(unitId, UniverInstanceType.UNIVER_SHEET)?.getSheetBySheetId(sheetId)
  const rawOf = (place: CellPlace) => sheetOf(place)?.getCellRaw(place.row, place.column) ?? null

  /** The write that the cell editor is making: Univer asks the rules in the same turn. */
  let writing: { id: string; before: ICellData | null } | null = null
  const before = commands.beforeCommandExecuted((info) => {
    if (info.id !== SetRangeValuesCommand.id) return
    const params = info.params as {
      unitId?: string
      subUnitId?: string
      redoUndoId?: string
      range?: { startRow: number; startColumn: number }
    }
    writing = null
    if (!params.redoUndoId || !params.range || !params.unitId || !params.subUnitId) return
    const { startRow: row, startColumn: column } = params.range
    const place = { unitId: params.unitId, sheetId: params.subUnitId, row, column }
    const cell = Tools.deepClone(rawOf(place))
    const book = instances.getUnit<Workbook>(place.unitId, UniverInstanceType.UNIVER_SHEET)
    if (cell?.s) cell.s = Tools.deepClone(book?.getStyles().getStyleByCell(cell) ?? null)
    writing = { id: params.redoUndoId, before: cell }
  })

  function writeAt({ unitId, subUnitId, row, col }: ISheetLocation): Write {
    const place = { unitId, sheetId: subUnitId, row, column: col }
    const top = undoRedo._undoStacks?.get(unitId)?.at(-1)
    const item = top && writing && top.id === writing.id ? top : null
    return {
      place,
      item,
      before: writing?.before ?? null,
      written: JSON.stringify(rawOf(place)),
    }
  }

  function takeBack({ place, item, before: cell, written }: Write): void {
    if (disposed || !sheetOf(place)) return
    const stack = undoRedo._undoStacks?.get(place.unitId)
    const at = item && stack ? stack.indexOf(item) : -1
    if (item && stack && at >= 0) {
      const later = stack.findIndex((other, index) => index > at && touches(other, place))
      stack.splice(at, 1)
      if (later >= 0) {
        // The cell has a newer value, with a rule's answer of its own. Undoing that one must not bring
        // this one again: it undoes both.
        const newer = stack[later - 1]!
        newer.undoMutations.push(...item.undoMutations)
        mergeUndoEntries(runtime, newer, item)
      } else {
        takeBackEdit(runtime, item, () => {
          sequenceExecute(item.undoMutations, commands)
        })
      }
      undoRedo._updateStatus?.()
      return
    }
    const redo = undoRedo._redoStacks?.get(place.unitId)
    const undone = item && redo ? redo.indexOf(item) : -1
    if (redo && undone >= 0) {
      // not in the sheet any more; what was undone before it goes with it
      redo.splice(0, undone + 1)
      undoRedo._updateStatus?.()
      return
    }
    // A step of a batch, which is not undone for it. (A newer value is left as it is.)
    if (item || JSON.stringify(rawOf(place)) !== written) return
    commands.syncExecuteCommand(SetRangeValuesCommand.id, {
      unitId: place.unitId,
      subUnitId: place.sheetId,
      range: {
        startRow: place.row,
        endRow: place.row,
        startColumn: place.column,
        endColumn: place.column,
      },
      value: { v: null, t: null, f: null, si: null, p: null, s: null, ...cell },
    })
  }

  async function accepts(
    earlier: Promise<boolean> | null | undefined | void,
    { row, col, unitId, subUnitId }: ISheetLocation,
    write: Write,
  ): Promise<boolean> {
    if ((await earlier) === false) return false
    const ruleId = model.getRuleIdByLocation(unitId, subUnitId, row, col)
    const rule = ruleId ? model.getRuleById(unitId, subUnitId, ruleId) : undefined
    const validator = rule && validators.getValidatorItem(rule.type)
    if (!rule || !validator || rule.errorStyle !== DataValidationErrorStyle.STOP) return true
    let status = await cells.validatorCell(unitId, subUnitId, row, col)
    for (
      let waited = 0;
      status === DataValidationStatus.VALIDATING && waited < VALIDATION_WAIT_MS && !disposed;
      waited += ASK_AGAIN_MS
    ) {
      await wait(ASK_AGAIN_MS)
      status = await cells.validatorCell(unitId, subUnitId, row, col)
    }
    if (status !== DataValidationStatus.INVALID || disposed) return true
    refusals += 1
    const take = () => takeBack(write)
    if (options.keepTyped) await options.keepTyped(write.place, take)
    else take()
    const own = rule.showErrorMessage && rule.error
    const message = own ? null : (options.fallback?.() ?? null)
    options.notify(message ?? validator.getRuleFinalError(rule, { row, col, unitId, subUnitId }))
    return false
  }

  const api = runtime.univerAPI
  const still = api.addEvent(api.Event.BeforeCommandExecute, (event) => {
    if (pending.size === 0 || journalSuppression.active) return
    if (
      C.ROW_COLUMN_MUTATIONS[event.id] === undefined &&
      event.id !== C.MOVE_RANGE_MUTATION &&
      event.id !== C.MOVE_ROWS_MUTATION &&
      event.id !== C.REORDER_RANGE_MUTATION
    ) {
      return
    }
    event.cancel = true
    options.notify(t('appSheetStillIndexing'))
  })

  const removeInterceptor = injector
    .get(SheetInterceptorService)
    .writeCellInterceptor.intercept(VALIDATE_CELL, {
      handler: (earlier, location, next) => {
        const answer = accepts(earlier, location, writeAt(location))
        pending.add(answer)
        const done = () => pending.delete(answer)
        answer.then(done, done)
        return next(answer)
      },
    })

  return {
    async settled() {
      const was = refusals
      const until = Date.now() + VALIDATION_WAIT_MS
      while (pending.size > 0 && Date.now() < until) {
        await Promise.race([
          Promise.allSettled([...pending]),
          wait(Math.max(0, until - Date.now())),
        ])
      }
      return refusals === was
    },
    dispose() {
      disposed = true
      before.dispose()
      still.dispose()
      removeInterceptor()
    },
  }
}
