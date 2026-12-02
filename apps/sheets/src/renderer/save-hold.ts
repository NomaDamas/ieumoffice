import type { AgentSkill } from '@genoffice/agent-core'

/**
 * While a save runs, the workbook is replaced by the file it wrote, and only
 * the cells edited meanwhile go along (save-actions.ts). Edits of several
 * steps (AI, MCP, ribbon batches) therefore do not overlap a save: a save
 * waits for the ones under way, and the ones that come during a save wait for
 * its end — whether it wrote the file, failed or was cancelled. Nothing here
 * is timed; a wait ends with the save.
 *
 * The user's own single edits are not queued: cell typing is accepted and the
 * rest refused (save-edit-gate.ts).
 */
export interface SaveHold {
  held(): boolean
  /** Runs edits after the save under way; rejects when the document is another one by then. */
  run<T>(edits: () => T | Promise<T>): Promise<T>
  /** Resolves once no save runs; rejects when the document is another one by then. */
  free(): Promise<void>
  /**
   * Holds the edits. The cell being typed in is committed first; null when that
   * failed. The answer lets the edits go again and must always be called.
   */
  hold(): Promise<(() => void) | null>
}

export function createSaveHold(deps: {
  commitOpenCell: () => Promise<boolean>
  /** Identity of the open document; the reopen after a save keeps it. */
  document: () => unknown
  replacedMessage: () => string
}): SaveHold {
  let held: Promise<void> | null = null
  const running = new Set<Promise<unknown>>()
  /** The edits that waited for a save go one after another, in the order they came. */
  let queue: Promise<void> = Promise.resolve()
  let queued = 0
  const free = async (): Promise<void> => {
    if (!held) return
    const document = deps.document()
    while (held) await held
    if (deps.document() !== document) throw new Error(deps.replacedMessage())
  }
  const start = <T>(edits: () => T | Promise<T>): Promise<T> => {
    let work: Promise<T>
    try {
      work = Promise.resolve(edits())
    } catch (error) {
      work = Promise.reject(error)
    }
    running.add(work)
    return work.finally(() => running.delete(work))
  }
  return {
    held: () => held !== null,
    free,
    async run(edits) {
      if (!held && queued === 0) return start(edits)
      const document = deps.document()
      const turn = queue
      let done = (): void => {}
      queue = new Promise<void>((resolve) => {
        done = resolve
      })
      queued += 1
      try {
        await turn
        // nothing may begin between this and the line that counts the edits in
        while (held) await held
        if (deps.document() !== document) throw new Error(deps.replacedMessage())
        return await start(edits)
      } finally {
        queued -= 1
        done()
      }
    },
    async hold() {
      do {
        while (held) await held
        while (running.size > 0) await Promise.allSettled([...running])
        if (!(await deps.commitOpenCell().catch(() => false))) return null
      } while (held || running.size > 0)
      let letGo = (): void => {}
      held = new Promise<void>((resolve) => {
        letGo = resolve
      })
      return () => {
        held = null
        letGo()
      }
    },
  }
}

/** The named tools of a skill edit the workbook in several steps: they run through the hold. */
export function editsWaitForSave(
  skill: AgentSkill,
  tools: ReadonlySet<string>,
  hold: SaveHold,
): AgentSkill {
  return {
    ...skill,
    executeTool: (call, signal) =>
      tools.has(call.name)
        ? hold.run(() => skill.executeTool(call, signal))
        : skill.executeTool(call, signal),
  }
}

/**
 * A save request that may wait behind another one: it runs only for the
 * document it was asked for. Saving later reads the open workbook, which may be
 * another one by then.
 */
export function forDocument<T>(
  document: () => unknown,
  refused: () => T,
  task: () => Promise<T>,
): () => Promise<T> {
  const asked = document()
  return () => (document() === asked ? task() : Promise.resolve(refused()))
}
