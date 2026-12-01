/**
 * Committing the cell that is being typed in before a save takes the workbook (editHold.ts).
 *
 * `endEditingAsync(true)` closes the cell editor whatever becomes of the text and always answers
 * true: a text that a rule, a gate or a protected sheet refuses is gone, and data validation may take
 * it back after the answer. So the text is written first, by the method the editor itself uses, with
 * the editor open; only when it was taken is the editor closed.
 */
import {
  DOCS_NORMAL_EDITOR_UNIT_ID_KEY,
  ICommandService,
  IUniverInstanceService,
} from '@univerjs/core'
import type { DocumentDataModel } from '@univerjs/core'
import { IRenderManagerService } from '@univerjs/engine-render'
import {
  SetRangeValuesCommand,
  SetRangeValuesMutation,
  SetWorksheetActivateCommand,
} from '@univerjs/sheets'
import { EditingRenderController, IEditorBridgeService } from '@univerjs/sheets-ui'
import type { UniverRuntime } from '../../../../../../sheets/src/renderer/univer-state'
import type { CompositionTracker } from './composition'

/** The cell editor, as far as committing its text needs it. */
export interface CellEditing {
  open(): boolean
  /** Writes the text, with the editor open. False: it was refused. */
  submit(): Promise<boolean>
  close(): Promise<unknown>
}

/** Another cell may be opened while the one before it closes. */
const MAX_CELLS = 3

/** False: a text is still in the cell editor, which stays open with it. */
export async function commitOpenCell(
  cell: CellEditing,
  composition: Pick<CompositionTracker, 'composing' | 'afterComposition'>,
): Promise<boolean> {
  for (let i = 0; i < MAX_CELLS; i += 1) {
    if (!cell.open()) return true
    // a syllable that is being composed is not in the editor's text yet
    const ended = await new Promise<boolean>((resolve) => composition.afterComposition(resolve))
    if (!ended) return false
    if (!cell.open()) return true
    try {
      if (!(await cell.submit())) return false
      await cell.close()
    } catch {
      return false
    }
  }
  return !cell.open()
}

/**
 * Whether what `write` writes got into the sheet. The editor's own answer tells of data validation
 * only: a write that a gate cancelled is a success to it.
 */
export async function writeTaken(
  runtime: UniverRuntime,
  write: () => Promise<boolean>,
): Promise<boolean> {
  const api = runtime.univerAPI
  let asked = false
  let done = false
  const before = api.addEvent(api.Event.BeforeCommandExecute, (event) => {
    if (event.id === SetRangeValuesCommand.id) asked = true
  })
  const after = api.addEvent(api.Event.CommandExecuted, (event) => {
    if (event.id === SetRangeValuesMutation.id) done = true
  })
  try {
    return (await write()) && (done || !asked)
  } finally {
    before.dispose()
    after.dispose()
  }
}

export function univerCellEditing(runtime: UniverRuntime): CellEditing {
  const workbook = () => runtime.univerAPI.getActiveWorkbook()
  return {
    open: () => workbook()?.isCellEditing() === true,
    async submit() {
      const injector = runtime.univer.__getInjector()
      const state = injector.get(IEditorBridgeService).getEditCellState()
      const text = injector
        .get(IUniverInstanceService)
        .getUnit<DocumentDataModel>(DOCS_NORMAL_EDITOR_UNIT_ID_KEY)
      if (!state || !text) return false
      const { unitId, sheetId } = state
      const controller = injector
        .get(IRenderManagerService)
        .getRenderById(unitId)
        ?.with(EditingRenderController)
      if (!controller) return false
      // As the editor does on its way out: the sheet of the cell first (a formula may be typed
      // while another sheet is shown), and no empty text over a picture in the cell.
      if (workbook()?.getActiveSheet()?.getSheetId() !== sheetId) {
        await injector
          .get(ICommandService)
          .executeCommand(SetWorksheetActivateCommand.id, { unitId, subUnitId: sheetId })
      }
      const picture = state.documentLayoutObject.documentModel?.getSnapshot().drawingsOrder
      const empty = text.getSnapshot().body?.dataStream.length === 2
      if (empty && picture && picture.length > 0) return true
      return writeTaken(runtime, () => controller.submitCellData(text))
    },
    close: async () => workbook()?.endEditingAsync(false),
  }
}
