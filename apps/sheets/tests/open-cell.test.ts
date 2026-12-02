/**
 * The cell being typed in when a save's reopen replaces the workbook goes into
 * the journal that is carried over, also when committing it fails.
 */
import { describe, expect, it, vi } from 'vitest'

import { createEditJournal } from '../src/renderer/edit-journal'
import { commitOrKeepOpenCell, type OpenCellEditor } from '../src/renderer/open-cell'

function editor(commit: () => Promise<boolean>, text: string | null) {
  const discard = vi.fn(async () => {})
  const fake: OpenCellEditor = {
    commit,
    read: () => (text === null ? null : { sheetId: 'sheet-1', row: 1, column: 0, text }),
    discard,
  }
  return { fake, discard }
}

describe('commitOrKeepOpenCell', () => {
  it('leaves a committed cell to the commit', async () => {
    const journal = createEditJournal()
    const { fake, discard } = editor(async () => true, 'typed')
    expect(await commitOrKeepOpenCell(fake, journal)).toBe(true)
    expect(journal.cells.size).toBe(0)
    expect(discard).not.toHaveBeenCalled()
  })

  it.each([
    ['is refused', async (): Promise<boolean> => false],
    ['throws', async (): Promise<boolean> => Promise.reject(new Error('no'))],
  ])('keeps the typed text when committing %s', async (_how, commit) => {
    const journal = createEditJournal()
    const { fake, discard } = editor(commit, 'typed')
    expect(await commitOrKeepOpenCell(fake, journal)).toBe(true)
    expect(journal.cells.get('sheet-1')?.get('1:0')?.value).toBe('typed')
    expect(discard).toHaveBeenCalled()
  })

  it.each([
    ['42', 42, undefined],
    ['=A1*2', undefined, '=A1*2'],
    ['', null, undefined],
  ])('writes %j as Excel would read it', async (text, value, formula) => {
    const journal = createEditJournal()
    await commitOrKeepOpenCell(editor(async () => false, text).fake, journal)
    const entry = journal.cells.get('sheet-1')?.get('1:0')
    if (formula) expect(entry?.formula).toBe(formula)
    else expect(entry?.value).toBe(value)
  })

  it('says so when nothing could be read', async () => {
    const journal = createEditJournal()
    expect(await commitOrKeepOpenCell(editor(async () => false, null).fake, journal)).toBe(false)
    expect(journal.cells.size).toBe(0)
  })
})
