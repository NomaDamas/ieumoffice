// A data-validation rule of the "stop" kind on the phone's whole grid, by the desktop's rules.
import { DataValidationErrorStyle } from '@univerjs/core'
import { LANGS, type Lang } from '@genoffice/i18n'
import { afterEach, describe, expect, it } from 'vitest'
import { translateMobile } from '../src/renderer/i18n'
import { closeGrids, openGrid } from './helpers/sheetsPhoneGrid'

const TIMEOUT = 120_000
afterEach(closeGrids)

describe('a rule that stops', () => {
  async function withRule(errorStyle: DataValidationErrorStyle, error?: string, lang?: Lang) {
    const app = await openGrid({ protect: false, ...(lang ? { lang } : {}) })
    const rule = app.grid.runtime.univerAPI
      .newDataValidation()
      .requireNumberBetween(1, 10)
      .setOptions({ errorStyle, ...(error ? { error } : {}), showErrorMessage: true })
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
      const app = await withRule(DataValidationErrorStyle.STOP, 'From 1 to 10.')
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

  it.each(['ko', 'tr', 'he'] as const)(
    'says it in the language of the screen when the rule has no words of its own (%s)',
    async (lang) => {
      const app = await withRule(DataValidationErrorStyle.STOP, undefined, lang)
      // Univer's texts come in later than its grid
      const english = /Number|between/i
      await new Promise((resolve) => setTimeout(resolve, 3_000))
      expect(await app.type(0, 0, '999')).toBe(false)
      expect(app.notices).toHaveLength(1)
      expect(app.notices[0]).not.toMatch(english)
      if (lang !== 'ko')
        expect(app.notices[0]).toBe(translateMobile(lang, 'sheetsValidationRefused'))
      // the rule's own words go first
      const own = await withRule(DataValidationErrorStyle.STOP, 'From 1 to 10.', lang)
      await own.type(0, 0, '999')
      expect(own.notices).toEqual(['From 1 to 10.'])
    },
    TIMEOUT,
  )

  it('has its words in every language of the screen', () => {
    const words = LANGS.map((lang) => translateMobile(lang, 'sheetsValidationRefused'))
    expect(words).toHaveLength(22)
    expect(new Set(words).size).toBe(22)
  })

  it(
    'refuses an AI batch that writes a value it refuses, and tells the AI why',
    async () => {
      const app = await withRule(DataValidationErrorStyle.STOP, 'From 1 to 10.')
      app.sheet.getRange('A7').setValue('keep')
      app.state.editJournal.cells.clear()
      const answer = await app.ask({
        op: 'set_range',
        sheetId: 'sheet-1',
        start: 'A1',
        values: [[5], [999], ['x']],
      })
      expect(answer.isError).toBe(true)
      expect(answer.output).toContain('UNCHANGED')
      expect(answer.output).toContain('A2: From 1 to 10.')
      expect(answer.output).toContain('A3: From 1 to 10.')
      expect([app.value(0, 0), app.value(1, 0), app.value(6, 0)]).toEqual([
        undefined,
        undefined,
        'keep',
      ])
      expect(app.edits()).toEqual([])
      const allowed = await app.ask({
        op: 'set_range',
        sheetId: 'sheet-1',
        start: 'A1',
        values: [[5], [7]],
      })
      expect(allowed.mutated).toBe(true)
      expect([app.value(0, 0), app.value(1, 0)]).toEqual([5, 7])
    },
    TIMEOUT,
  )
})
