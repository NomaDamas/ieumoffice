/**
 * The values an AI plan writes into cells under a data-validation rule of the "stop" kind, judged before
 * the plan is applied: a refused value refuses the plan, which is told why, as a protected sheet does
 * (protectedPlan.ts). The cell editor's way, taking a value back after it was written, would have to pick
 * one write out of the run's undo entry.
 *
 * Judged as typing is: written values. Formulas are not (their result is not known yet), nor what a fill,
 * a copy or a move brings, which is pasting, and pasting is not judged on the desktop or in Excel either.
 */
import { CellValueType, IUniverInstanceService, UniverInstanceType } from '@univerjs/core'
import type { Workbook } from '@univerjs/core'
import { DataValidationErrorStyle } from '@univerjs/core'
import { DataValidatorRegistryService } from '@univerjs/data-validation'
import { parseAddress } from '@genoffice/xlsx-gateway/domain/cell-address'
import type { ChangePlan } from '@genoffice/xlsx-gateway/domain/workbook.types'
import { SheetDataValidationModel } from '@univerjs/sheets-data-validation'
import type { UniverRuntime } from '../../../../../../sheets/src/renderer/univer-state'

export async function validationPlanRefusal(
  plan: Pick<ChangePlan, 'cellChanges'>,
  runtime: UniverRuntime,
): Promise<string | null> {
  const injector = runtime.univer.__getInjector()
  // without the validation plugins (tests of other things) there are no rules
  if (!injector.has(SheetDataValidationModel)) return null
  const model = injector.get(SheetDataValidationModel)
  const validators = injector.get(DataValidatorRegistryService)
  const workbook = runtime.univerAPI.getActiveWorkbook()
  const unit = workbook
    ? injector
        .get(IUniverInstanceService)
        .getUnit<Workbook>(workbook.getId(), UniverInstanceType.UNIVER_SHEET)
    : null
  if (!unit) return null
  const unitId = unit.getUnitId()
  const refused: string[] = []
  for (const { sheetId, address, after } of plan.cellChanges) {
    const { value, formula } = after
    if (formula || value === null || value === undefined || value === '') continue
    const { row, column } = parseAddress(address)
    const rule = model.getRuleByLocation(unitId, sheetId, row, column)
    if (!rule || rule.errorStyle !== DataValidationErrorStyle.STOP) continue
    const validator = validators.getValidatorItem(rule.type)
    const worksheet = unit.getSheetBySheetId(sheetId)
    if (!validator || !worksheet) continue
    const valid = await validator
      .validator(
        {
          value,
          interceptValue: value,
          unitId,
          subUnitId: sheetId,
          row,
          column,
          worksheet,
          workbook: unit,
          t: typeof value === 'number' ? CellValueType.NUMBER : CellValueType.STRING,
        } as never,
        rule,
      )
      // a rule that fails is no refusal, as for typing
      .catch(() => true)
    if (!valid) {
      refused.push(
        `${worksheet.getName()}!${address}: ${validator.getRuleFinalError(rule, {
          row,
          col: column,
          unitId,
          subUnitId: sheetId,
        })}`,
      )
    }
  }
  return refused.length === 0
    ? null
    : `Refused by the data validation of these cells (the workbook is unchanged): ${refused.join('; ')}`
}
