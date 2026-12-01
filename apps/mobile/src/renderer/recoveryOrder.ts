import type { MobileClient } from '@genoffice/mobile-bridge/transport'

/**
 * The client with the writes and deletions of one document's recovery copy in the order they were
 * asked for: a write under way cannot bring back a copy that was deleted after it.
 */
export function orderRecovery(client: MobileClient): MobileClient {
  const last = new Map<string, Promise<unknown>>()
  const inTurn = <T>(docKey: string, run: () => Promise<T>): Promise<T> => {
    const work = (last.get(docKey) ?? Promise.resolve()).then(run, run)
    last.set(docKey, work)
    const done = () => {
      if (last.get(docKey) === work) last.delete(docKey)
    }
    work.then(done, done)
    return work
  }
  return {
    ...client,
    recoveryWrite: (params) => inTurn(params.docKey, () => client.recoveryWrite(params)),
    recoveryDiscard: (docKey) => inTurn(docKey, () => client.recoveryDiscard(docKey)),
  }
}
