import { MobileCommandError, type MobileClient } from '@genoffice/mobile-bridge/transport'

/** Save As: the native side takes the new file for the open document when it ends. */
const SAVE_AS = new Set(['mobile_save_as_file_bytes', 'mobile_sheets_save_as'])

/** One opened document's say over Save As. */
export interface DocumentLease {
  /** The document was closed or replaced. */
  ended: boolean
}

/**
 * The client of one opened document. A Save As under way is in `running` until it ends: another
 * document that opened meanwhile would lose its place on the native side. One asked for after the
 * document was left does not begin.
 */
export function documentClient(
  client: MobileClient,
  lease: DocumentLease,
  running: Set<Promise<unknown>>,
): MobileClient {
  const saveAs = <T>(run: () => Promise<T>): Promise<T> => {
    if (lease.ended) {
      return Promise.reject(
        new MobileCommandError({
          code: 'USER_CANCELLED',
          messageKey: 'mobile.save.closed',
          detail: 'the document was closed',
        }),
      )
    }
    const work = run()
    running.add(work)
    const done = () => void running.delete(work)
    work.then(done, done)
    return work
  }
  const { transport } = client
  return {
    ...client,
    ...(transport
      ? {
          transport: {
            listen: (event, handler) => transport.listen(event, handler),
            invoke: <T>(command: string, args?: Record<string, unknown>): Promise<T> => {
              const run = () => transport.invoke<T>(command, args)
              return SAVE_AS.has(command) ? saveAs(run) : run()
            },
          },
        }
      : {}),
    saveAsFileBytes: (...args) => saveAs(() => client.saveAsFileBytes(...args)),
  }
}
