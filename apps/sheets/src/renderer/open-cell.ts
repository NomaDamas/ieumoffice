/**
 * The cell being typed in when a save's reopen replaces the workbook. The
 * editor is committed into the journal that is carried over; when that fails,
 * its text is written into the journal as typed, so it is carried all the same
 * instead of going with the old workbook.
 */
import { DOCS_NORMAL_EDITOR_UNIT_ID_KEY, IUniverInstanceService } from '@univerjs/core'
import { IEditorBridgeService } from '@univerjs/sheets-ui'

import { recordSetRangeValues, type EditJournal } from './edit-journal'
import type { UniverRuntime } from './univer-state'

export interface OpenCell {
  readonly sheetId: string
  readonly row: number
  readonly column: number
  readonly text: string
}

export interface OpenCellEditor {
  commit(): Promise<boolean>
  /** The open editor's cell and text; null when no editor is open or it cannot be read. */
  read(): OpenCell | null
  /** Closes the editor without writing its text. */
  discard(): Promise<void>
}

/** True when nothing typed is left behind in the editor. */
export async function commitOrKeepOpenCell(
  editor: OpenCellEditor,
  journal: EditJournal | undefined,
): Promise<boolean> {
  const open = editor.read()
  if (await editor.commit().catch(() => false)) return true
  if (!open || !journal) return false
  const text = open.text
  const number = text.trim() === '' ? NaN : Number(text)
  const cell = text.startsWith('=')
    ? { f: text }
    : { v: text === '' ? null : Number.isFinite(number) ? number : text }
  recordSetRangeValues(journal, open.sheetId, { [open.row]: { [open.column]: cell } })
  await editor.discard().catch(() => undefined)
  return true
}

export function readOpenCell(runtime: UniverRuntime | null): OpenCell | null {
  try {
    const injector = runtime?.univer.__getInjector()
    const bridge = injector?.get(IEditorBridgeService)
    const location = bridge?.isVisible().visible ? bridge.getEditLocation() : null
    if (!injector || !location) return null
    const body = (
      injector.get(IUniverInstanceService).getUnit(DOCS_NORMAL_EDITOR_UNIT_ID_KEY) as
        { getBody?(): { dataStream?: string } | undefined } | null | undefined
    )?.getBody?.()
    if (typeof body?.dataStream !== 'string') return null
    return {
      sheetId: location.sheetId,
      row: location.row,
      column: location.column,
      text: body.dataStream.replace(/\r\n$/, ''),
    }
  } catch {
    return null
  }
}
