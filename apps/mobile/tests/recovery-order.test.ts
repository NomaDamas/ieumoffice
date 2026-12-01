import { describe, expect, it } from 'vitest'
import { createMobileClient, invokeMobileCommand } from '@genoffice/mobile-bridge/transport'
import { orderRecovery } from '../src/renderer/recoveryOrder'

const settle = () => new Promise((r) => setTimeout(r, 0))
const bytes = { format: 'hwp', title: '', bytesBase64: '' } as const

function setUp() {
  const log: string[] = []
  const open: Array<(fail?: boolean) => void> = []
  const { client, copy } = orderRecovery(
    createMobileClient({
      invoke: <T>(command: string, args: Record<string, unknown> = {}) =>
        new Promise<T>((resolve, reject) => {
          const name = `${command.replace('mobile_', '')} ${String(args.docKey ?? args.sessionId)}`
          log.push(`${name} begins`)
          open.push((fail) => {
            log.push(`${name} ends`)
            if (fail) reject(new Error(name))
            else resolve({ ok: true } as T)
          })
        }),
      listen: async () => () => {},
    }),
  )
  return {
    log,
    open,
    client,
    copy,
    write: (docKey: string) => client.recoveryWrite({ docKey, ...bytes }),
    /** The spreadsheet editor's. */
    writeSheets: (docKey: string) =>
      invokeMobileCommand(client.transport, 'mobile_sheets_write_recovery', { docKey }),
  }
}

describe('the recovery copy of one document', () => {
  it.each(['write', 'writeSheets'] as const)(
    'is deleted after the write under way, whether that fails or not (%s)',
    async (how) => {
      for (const fail of [false, true]) {
        const app = setUp()
        const writing = app[how]('a').catch(() => {})
        const deleting = app.client.recoveryDiscard('a')
        await settle()
        expect(app.log).toHaveLength(1)
        app.open[0](fail)
        await writing
        await settle()
        app.open[1]()
        await deleting
        expect(app.log.map((line) => line.split(' ').slice(1).join(' '))).toEqual([
          'a begins',
          'a ends',
          'a begins',
          'a ends',
        ])
      }
    },
  )

  it('does not wait for another document', async () => {
    const { log, client, write } = setUp()
    void write('a')
    void client.recoveryDiscard('b')
    await settle()
    expect(log).toEqual(['recovery_write a begins', 'recovery_discard b begins'])
  })

  it.each([
    ['a save', 'save_file_bytes s'],
    ['Save As', 'save_as_file_bytes s'],
    ['a spreadsheet save', 'sheets_save_to_original s'],
    ['a spreadsheet Save As', 'sheets_save_as s'],
  ])('is not brought back by a write that was on its way when there is %s', async (_n, name) => {
    const app = setUp()
    const writing = app.writeSheets('a')
    const saving = invokeSave(app, name.split(' ')[0])
    await settle()
    expect(app.log).toEqual(['sheets_write_recovery a begins'])
    app.open[0]()
    await writing
    await settle()
    expect(app.log.at(-1)).toBe(`${name} begins`)
    app.open[1]()
    await saving
  })

  it.each(['save', 'deletion'])('begun before a %s is not written after it', async (what) => {
    const app = setUp()
    let make = () => {}
    const made = new Promise<void>((resolve) => {
      make = resolve
    })
    const copying = app.copy('one', 'a', async () => {
      await made
      await app.write('a')
    })
    const other =
      what === 'save' ? invokeSave(app, 'save_file_bytes') : app.client.recoveryDiscard('a')
    await settle()
    app.open[0]()
    await other
    make()
    await copying
    expect(app.log.filter((line) => line.startsWith('recovery_write'))).toEqual([])
    // the next one is
    void app.copy('one', 'a', async () => void (await app.write('a')))
    await settle()
    expect(app.log.at(-1)).toBe('recovery_write a begins')
  })

  it('is written when the save it was begun before failed', async () => {
    const app = setUp()
    let make = () => {}
    const made = new Promise<void>((resolve) => {
      make = resolve
    })
    void app.copy('one', 'a', async () => {
      await made
      await app.write('a')
    })
    const saving = invokeSave(app, 'save_file_bytes').catch(() => {})
    await settle()
    app.open[0](true)
    await saving
    make()
    await settle()
    expect(app.log.at(-1)).toBe('recovery_write a begins')
  })

  it('is made one at a time, and once more for what was asked meanwhile', async () => {
    const app = setUp()
    const runs: Array<() => void> = []
    const make = () => new Promise<void>((resolve) => runs.push(resolve))
    const first = app.copy('one', 'a', make)
    void app.copy('one', 'a', make)
    void app.copy('one', 'a', make)
    await settle()
    expect(runs).toHaveLength(1)
    runs[0]()
    await settle()
    expect(runs).toHaveLength(2)
    runs[1]()
    await first
    await settle()
    expect(runs).toHaveLength(2)
  })
})

function invokeSave(app: ReturnType<typeof setUp>, command: string): Promise<unknown> {
  if (command === 'save_file_bytes') return app.client.saveFileBytes('s', '')
  if (command === 'save_as_file_bytes') {
    return app.client.saveAsFileBytes({
      sessionId: 's',
      suggestedName: '',
      format: 'md',
      bytesBase64: '',
    })
  }
  return invokeMobileCommand(app.client.transport, `mobile_${command}`, { sessionId: 's' })
}
