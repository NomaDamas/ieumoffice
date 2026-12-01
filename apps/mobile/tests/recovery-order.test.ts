import { describe, expect, it } from 'vitest'
import type { MobileClient } from '@genoffice/mobile-bridge/transport'
import { orderRecovery } from '../src/renderer/recoveryOrder'

function setUp() {
  const log: string[] = []
  const open: Array<{ name: string; end: (fail?: boolean) => void }> = []
  const slow = (name: string) =>
    new Promise<{ ok: boolean }>((resolve, reject) => {
      log.push(`${name} begins`)
      open.push({
        name,
        end: (fail) => {
          log.push(`${name} ends`)
          if (fail) reject(new Error(name))
          else resolve({ ok: true })
        },
      })
    })
  const client = orderRecovery({
    recoveryWrite: (params: { docKey: string }) => slow(`write ${params.docKey}`),
    recoveryDiscard: (docKey: string) => slow(`delete ${docKey}`),
  } as unknown as MobileClient)
  const write = (docKey: string) =>
    client.recoveryWrite({ docKey, format: 'hwp', title: '', bytesBase64: '' })
  return { log, open, client, write }
}
const settle = () => new Promise((r) => setTimeout(r, 0))

describe('the recovery copy of one document', () => {
  it('is deleted after the write under way, whether that fails or not', async () => {
    for (const fail of [false, true]) {
      const { log, open, client, write } = setUp()
      const writing = write('a').catch(() => {})
      const deleting = client.recoveryDiscard('a')
      await settle()
      expect(log).toEqual(['write a begins'])
      open[0].end(fail)
      await writing
      await settle()
      open[1].end()
      await deleting
      expect(log).toEqual(['write a begins', 'write a ends', 'delete a begins', 'delete a ends'])
    }
  })

  it('does not wait for another document', async () => {
    const { log, client, write } = setUp()
    void write('a')
    void client.recoveryDiscard('b')
    await settle()
    expect(log).toEqual(['write a begins', 'delete b begins'])
  })
})
