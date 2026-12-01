// A data-validation rule of the "stop" kind on the phone's whole grid, by the desktop's rules.
import { DataValidationErrorStyle } from '@univerjs/core'
import { afterEach, describe, expect, it } from 'vitest'
import { closeGrids, openGrid } from './helpers/sheetsPhoneGrid'

const TIMEOUT = 120_000
afterEach(closeGrids)

describe('a rule that stops', () => {
  async function withRule(errorStyle: DataValidationErrorStyle) {
    const app = await openGrid({ protect: false })
    const rule = app.grid.runtime.univerAPI
      .newDataValidation()
      .requireNumberBetween(1, 10)
      .setOptions({ errorStyle, error: 'From 1 to 10.', showErrorMessage: true })
      .build()
    app.state.appliedDvSheets.add('sheet-1')
    app.sheet.getRange('A1:A5').setDataValidation(rule)
    app.notices.length = 0
    app.state.editJournal.cells.clear()
    return app
  }

  it(
    'takes back a typed value it refuses, with its message',
    async () => {
      const app = await withRule(DataValidationErrorStyle.STOP)
      await app.type(0, 0, '5')
      expect(await app.type(0, 0, '999')).toBe(false)
      expect(app.notices).toEqual(['From 1 to 10.'])
      expect(app.value(0, 0)).toBe(5)
      expect(app.edits().map(({ value }) => value)).toEqual([5])
      expect(await app.type(0, 0, '7')).toBe(true)
      expect(await app.type(0, 1, '999')).toBe(true)
      expect(app.edits().map(({ value }) => value)).toEqual([7, 999])
      expect(app.notices).toHaveLength(1)
    },
    TIMEOUT,
  )

  it(
    'takes a typed value that a rule only warns of',
    async () => {
      const app = await withRule(DataValidationErrorStyle.WARNING)
      expect(await app.type(0, 0, '999')).toBe(true)
      expect(app.value(0, 0)).toBe(999)
      expect(app.notices).toEqual([])
    },
    TIMEOUT,
  )
})
