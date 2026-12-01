import type { MobileClient } from '@genoffice/mobile-bridge/transport'

/** What writes a recovery copy; the spreadsheet editor has a command of its own. */
const WRITES = new Set(['mobile_recovery_write', 'mobile_sheets_write_recovery'])
const DISCARD = 'mobile_recovery_discard'
/** What writes a document. These delete its recovery copy on the native side. */
const SAVES = new Set([
  'mobile_save_file_bytes',
  'mobile_save_as_file_bytes',
  'mobile_sheets_save_to_original',
  'mobile_sheets_save_as',
])

export interface OrderedRecovery {
  /** The client whose recovery copies and saves come in the order they were asked for. */
  readonly client: MobileClient
  /**
   * Makes the recovery copy of a document, one at a time for each `key`. A copy that was begun
   * before a save or a deletion is not written after it.
   */
  copy(key: unknown, docKey: string, make: () => Promise<void>): Promise<void>
}

/**
 * Every editor's recovery copies go through here: a copy that is on its way cannot bring back what
 * a save or the person deleted.
 */
export function orderRecovery(client: MobileClient): OrderedRecovery {
  const last = new Map<string, Promise<unknown>>()
  /** Counts the saves and deletions: what a copy being made does not know of. */
  let round = 0
  const begunIn = new Map<string, number>()
  const making = new Map<unknown, { again: boolean; done: Promise<void> }>()

  const inTurn = <T>(docKey: string, run: () => Promise<T>): Promise<T> => {
    const work = (last.get(docKey) ?? Promise.resolve()).then(run, run)
    last.set(docKey, work)
    const done = () => {
      if (last.get(docKey) === work) last.delete(docKey)
    }
    work.then(done, done)
    return work
  }
  const write = <T>(docKey: string, run: () => Promise<T>): Promise<T> => {
    const begun = begunIn.get(docKey)
    if (begun !== undefined && begun !== round) {
      return Promise.reject(new Error('the recovery copy is out of date'))
    }
    return inTurn(docKey, run)
  }
  const discard = <T>(docKey: string, run: () => Promise<T>): Promise<T> => {
    round += 1
    return inTurn(docKey, run)
  }
  const save = async <T>(run: () => Promise<T>): Promise<T> => {
    // a write that is on its way would end after the save deleted the copy
    if (last.size > 0) await Promise.allSettled([...last.values()])
    const result = await run()
    round += 1
    return result
  }

  const { transport } = client
  return {
    client: {
      ...client,
      ...(transport
        ? {
            transport: {
              listen: (event, handler) => transport.listen(event, handler),
              invoke: <T>(command: string, args?: Record<string, unknown>): Promise<T> => {
                const run = () => transport.invoke<T>(command, args)
                const docKey = typeof args?.docKey === 'string' ? args.docKey : null
                if (docKey !== null && WRITES.has(command)) return write(docKey, run)
                if (docKey !== null && command === DISCARD) return discard(docKey, run)
                return SAVES.has(command) ? save(run) : run()
              },
            },
          }
        : {}),
      recoveryWrite: (params) => write(params.docKey, () => client.recoveryWrite(params)),
      recoveryDiscard: (docKey) => discard(docKey, () => client.recoveryDiscard(docKey)),
      saveFileBytes: (...args) => save(() => client.saveFileBytes(...args)),
      saveAsFileBytes: (...args) => save(() => client.saveAsFileBytes(...args)),
    },
    copy(key, docKey, make) {
      const now = making.get(key)
      if (now) {
        now.again = true
        return now.done
      }
      const entry = { again: true, done: Promise.resolve() }
      making.set(key, entry)
      entry.done = (async () => {
        try {
          while (entry.again) {
            entry.again = false
            begunIn.set(docKey, round)
            // no copy this time when it fails
            await make().catch(() => {})
          }
        } finally {
          making.delete(key)
          begunIn.delete(docKey)
        }
      })()
      return entry.done
    },
  }
}
