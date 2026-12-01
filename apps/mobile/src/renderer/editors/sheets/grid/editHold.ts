/**
 * While a save runs, the workbook is not edited. The desktop's save takes the edits, writes the file
 * and opens it in place of the edited workbook; of what was edited in between it carries over only
 * cells (save-actions.ts `reopenCarryingLateEdits`), so rows, merges, filters and the rest would be
 * gone, from the screen and from the next save.
 */
export interface EditHold {
  held(): boolean
  /** Edits of several steps (an AI tool): after a save under way, and not cut by the next one. */
  run<T>(edits: () => Promise<T>): Promise<T>
  /** Holds the edits, once the cell being typed in is committed. Returns what lets them go. */
  hold(): Promise<() => void>
}

export function createEditHold(commitOpenCell: () => Promise<unknown>): EditHold {
  let held: Promise<void> | null = null
  const running = new Set<Promise<unknown>>()
  return {
    held: () => held !== null,
    async run(edits) {
      while (held) await held
      const work = edits()
      running.add(work)
      try {
        return await work
      } finally {
        running.delete(work)
      }
    },
    async hold() {
      do {
        while (held) await held
        while (running.size > 0) await Promise.allSettled([...running])
        await commitOpenCell().catch(() => undefined)
      } while (held || running.size > 0)
      let letGo = () => {}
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
