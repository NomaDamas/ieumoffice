/**
 * A typed value that a data-validation rule of the "stop" kind refuses is taken back, as on the desktop.
 * Univer's mobile validation UI registers no such check; the desktop's (`DataValidationRejectInputController`,
 * not exported by Univer 0.25.1) is repeated here, with the rule's own message as the phone's notice
 * in place of the desktop's dialog. Univer asks after it wrote the cell and rolls the write back.
 */
import { DataValidationErrorStyle, DataValidationStatus, toDisposable } from '@univerjs/core'
import { DataValidatorRegistryService } from '@univerjs/data-validation'
import { SheetInterceptorService, VALIDATE_CELL, type ISheetLocation } from '@univerjs/sheets'
import {
  SheetDataValidationModel,
  SheetsDataValidationValidatorService,
} from '@univerjs/sheets-data-validation'
import { editTakenBack } from '../journal/undoRestore'
import type { UniverRuntime } from '../../../../../../sheets/src/renderer/univer-state'

export function installValidationStop(
  runtime: UniverRuntime,
  notify: (message: string) => void,
  /** In place of Univer's sentence for a rule without its own, which it has no words for in `lang`. */
  fallback: () => string | null = () => null,
): { dispose(): void } {
  const injector = runtime.univer.__getInjector()
  const model = injector.get(SheetDataValidationModel)
  const validators = injector.get(DataValidatorRegistryService)
  const cells = injector.get(SheetsDataValidationValidatorService)
  const accepts = async (
    before: Promise<boolean> | null | undefined | void,
    { row, col, unitId, subUnitId }: ISheetLocation,
  ): Promise<boolean> => {
    if ((await before) === false) return false
    const ruleId = model.getRuleIdByLocation(unitId, subUnitId, row, col)
    const rule = ruleId ? model.getRuleById(unitId, subUnitId, ruleId) : undefined
    const validator = rule && validators.getValidatorItem(rule.type)
    if (!rule || !validator || rule.errorStyle !== DataValidationErrorStyle.STOP) return true
    const status = await cells.validatorCell(unitId, subUnitId, row, col)
    if (status === DataValidationStatus.VALID) return true
    editTakenBack(runtime)
    const own = rule.showErrorMessage && rule.error
    const message = own ? null : fallback()
    notify(message ?? validator.getRuleFinalError(rule, { row, col, unitId, subUnitId }))
    return false
  }
  return toDisposable(
    injector.get(SheetInterceptorService).writeCellInterceptor.intercept(VALIDATE_CELL, {
      handler: (before, location, next) => next(accepts(before, location)),
    }),
  )
}
