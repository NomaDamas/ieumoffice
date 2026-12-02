// @vitest-environment jsdom
/**
 * A picture dropped on the grid is read and measured before it is inserted: the
 * whole drop is one edit a save waits for, and a drop during a save is refused.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { createEditJournal } from '../src/renderer/edit-journal'
import { createSaveHold } from '../src/renderer/save-hold'
import { handleInsertPictureFile, type VisualActionContext } from '../src/renderer/visual-actions'

const RealImage = globalThis.Image
beforeEach(() => {
  // jsdom loads no images: decode on the next turn, like a browser
  class DecodingImage {
    naturalWidth = 64
    naturalHeight = 32
    onload: (() => void) | null = null
    onerror: (() => void) | null = null
    set src(_value: string) {
      setTimeout(() => this.onload?.(), 5)
    }
  }
  ;(globalThis as unknown as { Image: unknown }).Image = DecodingImage
})
afterEach(() => {
  ;(globalThis as unknown as { Image: unknown }).Image = RealImage
})

function setup() {
  const state = { editJournal: createEditJournal(), file: { visuals: [] } }
  const worksheet = { getSheetId: () => 'sheet-1' }
  const workbook = {
    getId: () => 'file-a',
    getActiveSheet: () => worksheet,
    getActiveRange: () => ({ getRow: () => 0, getColumn: () => 0 }),
  }
  const runtime = { univerAPI: { getActiveWorkbook: () => workbook } }
  const hold = createSaveHold({
    commitOpenCell: async () => true,
    document: () => state,
    replacedMessage: () => 'another workbook',
  })
  const refused: string[] = []
  const ctx = {
    univerRef: { current: runtime },
    lazyWorkbookRef: { current: state },
    setMessage: () => {},
    setPendingEdits: () => {},
    refreshLazyVisuals: () => {},
    visualDisposablesRef: { current: [] },
    visualInstallTimerRef: { current: null },
    runEdit: (edit: () => Promise<void>) => {
      if (hold.held()) {
        refused.push('refused')
        return Promise.resolve()
      }
      return hold.run(edit)
    },
  } as unknown as VisualActionContext
  const file = new File([new Uint8Array([137, 80, 78, 71])], 'dot.png', { type: 'image/png' })
  return { state, hold, ctx, file, refused }
}

describe('a picture dropped around a save', () => {
  it('a save started during the drop waits until the picture is in', async () => {
    const { state, hold, ctx, file } = setup()
    handleInsertPictureFile(ctx, file, { row: 2, column: 1 })
    const release = await hold.hold()
    expect(state.editJournal.visualAdds).toHaveLength(1)
    expect(state.editJournal.visualAdds[0]?.anchor.fromRow).toBe(2)
    release!()
  })

  it('a drop during a save is refused and nothing lands in the journal', async () => {
    const { state, hold, ctx, file, refused } = setup()
    const release = (await hold.hold())!
    handleInsertPictureFile(ctx, file)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(refused).toEqual(['refused'])
    expect(state.editJournal.visualAdds).toHaveLength(0)
    release()
  })

  it('a picture is not inserted into a workbook opened during the drop', async () => {
    const { state, ctx, file } = setup()
    handleInsertPictureFile(ctx, file)
    const other = { ...state, editJournal: createEditJournal() }
    ctx.lazyWorkbookRef.current = other as never
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(state.editJournal.visualAdds).toHaveLength(0)
    expect(other.editJournal.visualAdds).toHaveLength(0)
  })
})
