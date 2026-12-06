// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { createMobileClient, type MobileTransport } from '@genoffice/mobile-bridge/transport'
import { PdfSearchQueue } from '../src/renderer/search/pdfSearchClient'

function makeClient(invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>) {
  const spy = vi.fn(invoke)
  const transport: MobileTransport = {
    invoke: spy as unknown as MobileTransport['invoke'],
    listen: async () => () => {},
  }
  return { client: createMobileClient(transport), spy }
}

describe('PdfSearchQueue', () => {
  it('cancels stale jobs cleanly without calling submit for cancelled tasks', async () => {
    const pending: Array<(buf: ArrayBuffer) => void> = []
    const { client, spy } = makeClient(async (cmd) => {
      if (cmd === 'mobile_doc_search_read_pdf') {
        return new Promise<ArrayBuffer>((resolve) => {
          pending.push(resolve)
        })
      }
      return undefined
    })

    const queue = new PdfSearchQueue(client)
    queue.enqueue({ jobId: 'job-1', docId: 'd1', name: 'a.pdf', sizeBytes: 1024 })
    queue.cancel('job-1')
    for (const resolve of pending) resolve(new Uint8Array([0x25, 0x50, 0x44, 0x46]).buffer)
    await new Promise((r) => setTimeout(r, 10))
    queue.dispose()

    expect(spy).not.toHaveBeenCalledWith(
      'mobile_doc_search_submit_pdf_pages',
      expect.anything(),
    )
  })
})
