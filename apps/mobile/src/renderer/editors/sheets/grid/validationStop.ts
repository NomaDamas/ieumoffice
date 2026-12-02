/**
 * A typed value that a data-validation rule of the "stop" kind refuses is taken back, as on the desktop.
 * Univer's mobile validation UI registers no such check; the desktop's (`DataValidationRejectInputController`,
 * not exported by Univer 0.25.1) is repeated here, with the rule's own message as the phone's notice
 * in place of the desktop's dialog.
 *
 * The rule answers after the value was written, and other edits may come in between. Univer rolls a
 * refused write back only while it is the last edit; here the write's own undo mutations are taken out of
 * its undo entry (alone, or merged into a batch) wherever that entry is by then, and run, so that Univer's
 * rollback finds nothing left to do. Until the answer no row or column moves (the mutations' cells would
 * be other cells) and a save waits (`settled`), with no time limit: a rule whose formula waits for the
 * formula engine answers when that has computed. A wait that the person stops ends the save unsaved;
 * a newer value in the cell ends the wait for the older one. A rule that fails is no refusal, as on
 * the desktop.
 */
import {
  DataValidationErrorStyle,
  ICommandService,
  IUndoRedoService,
  IUniverInstanceService,
  UniverInstanceType,
  sequenceExecute,
  Tools,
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
import { SheetDataValidationModel, getCellValueOrigin } from '@univerjs/sheets-data-validation'
import { t } from '../../../../../../sheets/src/renderer/i18n/locale'
import {
  journalSuppression,
  type UniverRuntime,
} from '../../../../../../sheets/src/renderer/univer-state'
import { pcAppConstants } from '../journal/pcJournalModules'
import { mergeUndoEntries, takeBackEdit } from '../journal/undoRestore'
import type { CellPlace } from './commitCell'
import { withRuleTakeBack } from './viewModeGuard'

export interface ValidationStop {
  /**
   * After the answers that are still out; false when one of them refused a value, or when `stop`
   * came first.
   */
  settled(stop?: Promise<unknown>): Promise<boolean>
  /** Whether an answer is still out. */
  waiting(): boolean
  dispose(): void
}

export interface ValidationStopOptions {
  readonly notify: (message: string) => void
  /** In place of Univer's sentence for a rule without its own, which it has no words for in `lang`. */
  readonly fallback?: () => string | null
  /** Why a row or column does not move now. */
  readonly stillJudged?: () => string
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
  /** The undo entry the write's mutations are in, alone or with a batch's; null when it has none. */
  readonly item: UndoItem | null
  readonly undo: readonly IMutationInfo[]
  readonly redo: readonly IMutationInfo[]
  /** The value written, as the rule is to judge it: the cell may have another by the time it does. */
  readonly value: { raw: ICellData | null; shown: ICellData | null }
}

/** Whether a mutation writes the cell (its value or its number format). */
function writesCell(mutation: IMutationInfo, place: CellPlace): boolean {
  const params = mutation.params as {
    subUnitId?: string
    cellValue?: Record<number, Record<number, unknown>>
    values?: Record<string, { ranges?: Range[] }>
    ranges?: Range[]
  }
  if (params?.subUnitId !== place.sheetId) return false
  if (mutation.id === SetRangeValuesMutation.id) {
    return params.cellValue?.[place.row]?.[place.column] !== undefined
  }
  const ranges = [
    ...(params.ranges ?? []),
    ...Object.values(params.values ?? {}).flatMap((value) => value.ranges ?? []),
  ]
  return ranges.some(
    (range) =>
      range.startRow <= place.row &&
      place.row <= range.endRow &&
      range.startColumn <= place.column &&
      place.column <= range.endColumn,
  )
}

interface Range {
  readonly startRow: number
  readonly endRow: number
  readonly startColumn: number
  readonly endColumn: number
}

const touches = (mutations: readonly IMutationInfo[], place: CellPlace) =>
  mutations.some(
    (mutation) => mutation.id === SetRangeValuesMutation.id && writesCell(mutation, place),
  )

/** Marks the questions this module asks (Univer asks the same validators for its own drawing). */
export const ASKED_ON_WRITE = 'askedOnWrite'

export function installValidationStop(
  runtime: UniverRuntime,
  options: ValidationStopOptions,
): ValidationStop {
  const C = pcAppConstants
  const injector = runtime.univer.__getInjector()
  const model = injector.get(SheetDataValidationModel)
  const validators = injector.get(DataValidatorRegistryService)
  const commands = injector.get(ICommandService)
  const instances = injector.get(IUniverInstanceService)
  const undoRedo = injector.get(IUndoRedoService) as unknown as UndoStacks
  /** Answers that are out, and their cells. */
  const pending = new Map<Promise<boolean>, CellPlace>()
  let takingBack = false
  let refusals = 0
  let disposed = false

  const sheetOf = ({ unitId, sheetId }: CellPlace) =>
    instances.getUnit<Workbook>(unitId, UniverInstanceType.UNIVER_SHEET)?.getSheetBySheetId(sheetId)

  const stackOf = (unitId: string) => undoRedo._undoStacks?.get(unitId)
  /** The cell editor's write, before it runs: Univer asks the rules in the same turn after it. */
  let writing: { id: string; item: UndoItem | undefined; undo: number; redo: number } | null = null
  const before = commands.beforeCommandExecuted((info) => {
    if (info.id !== SetRangeValuesCommand.id) return
    const params = info.params as { unitId?: string; redoUndoId?: string }
    writing = null
    if (!params.redoUndoId || !params.unitId) return
    const item = stackOf(params.unitId)?.at(-1)
    writing = {
      id: params.redoUndoId,
      item,
      undo: item?.undoMutations.length ?? 0,
      redo: item?.redoMutations.length ?? 0,
    }
  })

  function writeAt({ unitId, subUnitId, row, col, worksheet }: ISheetLocation): Write {
    const place = { unitId, sheetId: subUnitId, row, column: col }
    const value = {
      raw: Tools.deepClone(worksheet.getCellRaw(row, col) ?? null),
      shown: Tools.deepClone(worksheet.getCellValueOnly(row, col) ?? null),
    }
    const top = stackOf(unitId)?.at(-1)
    if (!top || !writing) return { place, item: null, undo: [], redo: [], value }
    // a batch (an AI run) takes the write's mutations into its own entry
    const merged = top === writing.item
    if (!merged && top.id !== writing.id) return { place, item: null, undo: [], redo: [], value }
    return {
      place,
      value,
      item: top,
      undo: top.undoMutations.slice(merged ? writing.undo : 0),
      redo: top.redoMutations.slice(merged ? writing.redo : 0),
    }
  }

  /** Undo mutations of refused writes that a newer write's entry carries now (they undo with it). */
  const carried = new WeakMap<UndoItem, IMutationInfo[]>()
  const without = (list: IMutationInfo[], gone: readonly IMutationInfo[]) => {
    for (const mutation of gone) {
      const at = list.indexOf(mutation)
      if (at >= 0) list.splice(at, 1)
    }
  }

  function takeBack({ place, item, undo: own, redo }: Write): void {
    let undo = own
    if (disposed || !item || !sheetOf(place)) return
    const extra = carried.get(item) ?? []
    const mine = extra.filter((mutation) => writesCell(mutation, place))
    carried.set(
      item,
      extra.filter((mutation) => !mine.includes(mutation)),
    )
    undo = [...undo, ...mine]
    const stack = stackOf(place.unitId)
    const at = stack ? stack.indexOf(item) : -1
    if (stack && at >= 0) {
      // A newer value in the cell, with a rule's answer of its own: its undo must not bring this one
      // again, so it undoes both. In the same entry, the batch's undo runs this one's last.
      const after = (other: UndoItem, index: number) =>
        index === at
          ? touches(other.redoMutations.slice(other.redoMutations.indexOf(redo.at(-1)!) + 1), place)
          : index > at && touches(other.redoMutations, place)
      const newer = stack.findIndex(after)
      without(item.redoMutations, redo)
      without(item.undoMutations, undo)
      if (newer >= 0) {
        stack[newer]!.undoMutations.push(...undo)
        carried.set(stack[newer]!, [...(carried.get(stack[newer]!) ?? []), ...undo])
        mergeUndoEntries(runtime, stack[newer]!, item, place)
      } else {
        takeBackEdit(runtime, item, place, () => {
          takingBack = true
          try {
            withRuleTakeBack(() => sequenceExecute([...undo], commands))
          } finally {
            takingBack = false
          }
        })
      }
      if (item.redoMutations.length === 0 && item.undoMutations.length === 0) {
        stack.splice(stack.indexOf(item), 1)
      }
      // what is left is a batch's: Univer's rollback of the write would take all of it
      ;(item as { id?: string }).id = undefined
      undoRedo._updateStatus?.()
      return
    }
    const redoStack = undoRedo._redoStacks?.get(place.unitId)
    const undone = redoStack ? redoStack.indexOf(item) : -1
    if (redoStack && undone >= 0) {
      // undone already: not in the sheet, and no redo brings it
      without(item.redoMutations, redo)
      without(item.undoMutations, undo)
      if (item.redoMutations.length === 0) redoStack.splice(undone, 1)
      undoRedo._updateStatus?.()
    }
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
    let valid: boolean
    try {
      // asked here, not through Univer's cache of answers, which keeps "being judged" for a rule that fails
      const workbook = instances.getUnit<Workbook>(unitId, UniverInstanceType.UNIVER_SHEET)
      const worksheet = workbook?.getSheetBySheetId(subUnitId)
      if (!workbook || !worksheet || disposed) return true
      const { raw, shown } = write.value
      valid = await validator.validator(
        {
          value: getCellValueOrigin(raw),
          unitId,
          subUnitId,
          row,
          column: col,
          worksheet,
          workbook,
          interceptValue: getCellValueOrigin(shown),
          t: raw?.t,
          [ASKED_ON_WRITE]: true,
        } as never,
        rule,
      )
    } catch (error) {
      console.warn('[sheets] data validation', error)
      return true
    }
    if (valid || disposed) return true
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
    options.notify(options.stillJudged?.() ?? t('appSheetStillIndexing'))
  })
  // a newer value in the cell: the older one's answer holds nothing up (it is still taken back if refused)
  const newer = api.addEvent(api.Event.CommandExecuted, (event) => {
    if (event.id !== SetRangeValuesMutation.id || takingBack || pending.size === 0) return
    const mutation = { id: event.id, params: event.params } as IMutationInfo
    for (const [answer, place] of pending) {
      if (writesCell(mutation, place)) pending.delete(answer)
    }
  })

  const removeInterceptor = injector
    .get(SheetInterceptorService)
    .writeCellInterceptor.intercept(VALIDATE_CELL, {
      handler: (earlier, location, next) => {
        const write = writeAt(location)
        const answer = accepts(earlier, location, write).finally(() => {
          pending.delete(answer)
        })
        pending.set(answer, write.place)
        return next(answer)
      },
    })

  return {
    async settled(stop) {
      const was = refusals
      let stopped = false
      void stop?.then(() => {
        stopped = true
      })
      while (pending.size > 0 && !stopped) {
        await Promise.race([Promise.allSettled([...pending.keys()]), stop])
      }
      return refusals === was && !stopped
    },
    waiting: () => pending.size > 0,
    dispose() {
      disposed = true
      before.dispose()
      still.dispose()
      newer.dispose()
      removeInterceptor()
    },
  }
}
