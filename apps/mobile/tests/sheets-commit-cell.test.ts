// The cell being typed in is committed before a save takes the workbook: by the way out of the cell
// editor when it is taken, and not at all when it is refused, which leaves the editor as it is.
import { SetRangeValuesCommand } from '@univerjs/sheets'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  commitOpenCell,
  writeTaken,
  type CellEditing,
} from '../src/renderer/editors/sheets/grid/commitCell'
import {
  COMPOSITION_END_WAIT_MS,
  createCompositionTracker,
} from '../src/renderer/editors/sheets/grid/composition'
import { boot } from './helpers/sheetsToolbarBoot'

const runtimes: Array<{ dispose(): void }> = []
afterEach(() => {
  for (const univer of runtimes.splice(0)) univer.dispose()
  document.body.innerHTML = ''
})

function fakeCell(options: { taken?: boolean; error?: boolean } = {}) {
  const log: string[] = []
  let open = true
  let text = 'TYPED'
  const cell: CellEditing = {
    open: () => open,
    async submit() {
      log.push(`submit ${text}`)
      if (options.error) throw new Error('no')
      return options.taken ?? true
    },
    async close() {
      log.push('close')
      open = false
    },
  }
  return {
    cell,
    log,
    isOpen: () => open,
    setText: (next: string) => {
      text = next
    },
    setOpen: (next: boolean) => {
      open = next
    },
  }
}
const noComposition = {
  composing: false,
  afterComposition: (run: (ended: boolean) => void) => run(true),
}

describe('the cell being typed in', () => {
  it('is taken and its editor closed', async () => {
    const { cell, log } = fakeCell()
    expect(await commitOpenCell(cell, noComposition)).toBe(true)
    expect(log).toEqual(['submit TYPED', 'close'])
  })

  it('is nothing when no cell is edited', async () => {
    const { cell, log, setOpen } = fakeCell()
    setOpen(false)
    expect(await commitOpenCell(cell, noComposition)).toBe(true)
    expect(log).toEqual([])
  })

  it.each([
    ['a rule or a protected sheet refuses it', { taken: false }],
    ['writing it fails', { error: true }],
  ])('stays in its editor when %s', async (_name, options) => {
    const { cell, log, isOpen } = fakeCell(options)
    expect(await commitOpenCell(cell, noComposition)).toBe(false)
    expect(log).toEqual(['submit TYPED'])
    expect(isOpen()).toBe(true)
  })

  it('is taken once more when another one was opened meanwhile, but not for ever', async () => {
    const one = fakeCell()
    let reopened = 0
    const close = one.cell.close
    const twice: CellEditing = {
      ...one.cell,
      async close() {
        await close()
        reopened += 1
        if (reopened === 1) one.setOpen(true)
      },
    }
    expect(await commitOpenCell(twice, noComposition)).toBe(true)
    expect(one.log).toEqual(['submit TYPED', 'close', 'submit TYPED', 'close'])
    const stuck: CellEditing = { ...fakeCell().cell, open: () => true }
    expect(await commitOpenCell(stuck, noComposition)).toBe(false)
  })
})

describe('a syllable being composed', () => {
  const setUp = () => {
    const input = document.createElement('input')
    document.body.appendChild(input)
    input.focus()
    const tracker = createCompositionTracker()
    input.dispatchEvent(new Event('compositionstart', { bubbles: true }))
    return { input, tracker }
  }

  it('is finished first', async () => {
    const { input, tracker } = setUp()
    const one = fakeCell()
    one.setText('ㄱ')
    input.addEventListener('blur', () => {
      one.setText('가')
      input.dispatchEvent(new Event('compositionend', { bubbles: true }))
    })
    expect(await commitOpenCell(one.cell, tracker)).toBe(true)
    expect(one.log).toEqual(['submit 가', 'close'])
    tracker.dispose()
  })

  it('that does not end leaves the cell in its editor', async () => {
    const { tracker } = setUp()
    const one = fakeCell()
    const started = Date.now()
    expect(await commitOpenCell(one.cell, tracker)).toBe(false)
    expect(Date.now() - started).toBeGreaterThanOrEqual(COMPOSITION_END_WAIT_MS - 50)
    expect(one.log).toEqual([])
    expect(one.isOpen()).toBe(true)
    tracker.dispose()
  })
})

describe('whether a cell was written', () => {
  const start = () => {
    const app = boot()
    runtimes.push(app.univer)
    const { runtime } = app
    const write = () => {
      runtime.univerAPI.syncExecuteCommand(SetRangeValuesCommand.id, {
        unitId: runtime.univerAPI.getActiveWorkbook()!.getId(),
        subUnitId: 'sheet-1',
        range: { startRow: 0, endRow: 0, startColumn: 0, endColumn: 0 },
        value: { v: 'TYPED' },
      })
      // as Univer's editor: it does not look at what the command gave back
      return Promise.resolve(true)
    }
    return { ...app, write }
  }
  /** Cancels a command, as the edit gates do. */
  const refuse = (app: ReturnType<typeof start>, id: string) => {
    const api = app.runtime.univerAPI
    api.addEvent(api.Event.BeforeCommandExecute, (event) => {
      if (event.id === id) event.cancel = true
    })
  }

  it('is told of one that was', async () => {
    const app = start()
    expect(await writeTaken(app.runtime, app.write)).toBe(true)
    expect(app.sheet.getRange(0, 0).getValue()).toBe('TYPED')
  })

  it.each(['sheet.command.set-range-values', 'sheet.mutation.set-range-values'])(
    'is told of one that a gate refused (%s)',
    async (id) => {
      const app = start()
      refuse(app, id)
      expect(await writeTaken(app.runtime, app.write)).toBe(false)
      expect(app.sheet.getRange(0, 0).getValue()).toBeFalsy()
    },
  )

  it('is told of one that validation took back', async () => {
    const app = start()
    const rejected = async () => {
      await app.write()
      return false
    }
    expect(await writeTaken(app.runtime, rejected)).toBe(false)
  })

  it('counts a cell that was not changed as written', async () => {
    const app = start()
    expect(await writeTaken(app.runtime, async () => true)).toBe(true)
  })

  it('leaves nothing listening when the write fails', async () => {
    const app = start()
    const add = vi.spyOn(app.runtime.univerAPI, 'addEvent')
    await expect(
      writeTaken(app.runtime, async () => {
        throw new Error('no')
      }),
    ).rejects.toThrow('no')
    expect(add).toHaveBeenCalled()
    expect(await writeTaken(app.runtime, app.write)).toBe(true)
  })
})
