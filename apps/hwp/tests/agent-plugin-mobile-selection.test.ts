import { describe, expect, it, vi } from 'vitest'
import {
  createMobileTextSelection,
  mobileClientRect,
} from '../studio-plugin/mobile-text-selection.mjs'

const pos = (charOffset: number) => ({ sectionIndex: 0, paragraphIndex: 0, charOffset })
const text = 'hello world'

function studio() {
  let focus = pos(0)
  let anchor: ReturnType<typeof pos> | null = null
  const dataset = { ieumMobileTextSelection: 'view' }
  const hitTest = vi.fn((_page: number, x: number) => pos(Math.round(x / 10)))
  const updateCaret = vi.fn()
  const performDelete = vi.fn()
  const input = {
    container: {
      ownerDocument: { documentElement: { dataset } },
      querySelector: () => ({
        clientWidth: 420,
        getBoundingClientRect: () => ({ left: -20, top: -15 }),
      }),
    },
    virtualScroll: {
      getPageOffset: () => 20,
      getPageLeftResolved: () => 30,
    },
    viewportManager: { getZoom: () => 2 },
    pagePointFromClientPoint: (x: number, y: number) => ({ pageIdx: 0, pageX: x, pageY: y }),
    wasm: {
      documentGeneration: 1,
      hitTest,
      getParagraphLength: () => text.length,
      getTextRange: (_sec: number, _para: number, from: number, count: number) =>
        text.slice(from, from + count),
      getSelectionRects: (
        _sec: number,
        _first: number,
        from: number,
        _last: number,
        to: number,
      ) => [{ pageIndex: 0, x: from * 10, y: 10, width: (to - from) * 10, height: 14 }],
    },
    cursor: {
      getSelectionOrdered: () => {
        if (!anchor) return null
        return anchor.charOffset <= focus.charOffset
          ? { start: anchor, end: focus }
          : { start: focus, end: anchor }
      },
      moveTo: (next: typeof focus) => {
        focus = next
      },
      clearSelection: () => {
        anchor = null
      },
      setAnchor: () => {
        anchor = focus
      },
      resetPreferredX: vi.fn(),
      isInHeaderFooter: () => false,
      isInCellSelectionMode: () => false,
      isInPictureObjectSelection: () => false,
      isInTableObjectSelection: () => false,
    },
    exitFootnoteModeForBodyNavigation: vi.fn(),
    isFormMode: () => false,
    updateCaret,
    performDelete,
  }
  const run = createMobileTextSelection((_text: string, offset: number) =>
    offset < 6 ? { start: 0, end: 5 } : { start: 6, end: 11 },
  )
  const invoke = (request: object) => run({ getInputHandler: () => input }, request)
  return { dataset, input, invoke, hitTest, performDelete, updateCaret }
}

describe('mobile Studio text selection', () => {
  it('accounts for page offsets, zoom and a scrolled content origin', () => {
    const { input } = studio()
    expect(mobileClientRect(input, { pageIndex: 0, x: 12, y: 14, width: 8, height: 10 })).toEqual({
      x: 34,
      y: 33,
      width: 16,
      height: 20,
    })
  })

  it('paints a real word range, drags each end, and clears without scrolling', () => {
    const { input, invoke, updateCaret } = studio()
    const initial = invoke({ action: 'begin', x: 22, y: 18 })
    expect(input.cursor.getSelectionOrdered()).toEqual({ start: pos(0), end: pos(5) })
    expect(initial).toMatchObject({
      adjustable: true,
      start: { x: 10, top: 25, bottom: 53 },
      end: { x: 110, top: 25, bottom: 53 },
    })
    invoke({ action: 'move', edge: 'end', x: 108, y: 16 })
    const last = invoke({ action: 'move', edge: 'start', x: 31, y: 16 }) as { version: number }
    expect(input.cursor.getSelectionOrdered()).toEqual({ start: pos(3), end: pos(11) })
    expect(invoke({ action: 'text', version: last.version })).toBe('lo world')
    invoke({ action: 'clear' })
    expect(input.cursor.getSelectionOrdered()).toBeNull()
    expect(updateCaret.mock.calls).toEqual([[true], [true], [true], [true]])
  })

  it('ignores a margin, a table cell and a desktop host', () => {
    const { dataset, invoke, hitTest } = studio()
    expect(invoke({ action: 'begin', x: 22, y: 120 })).toBeNull()
    hitTest.mockReturnValue({ ...pos(2), cellIndex: 0 } as ReturnType<typeof pos>)
    expect(invoke({ action: 'begin', x: 22, y: 17 })).toBeNull()
    dataset.ieumMobileTextSelection = ''
    expect(invoke({ action: 'begin', x: 22, y: 17 })).toBeNull()
  })

  it('requires the current editable range when deleting after a clipboard write', () => {
    const { dataset, invoke, performDelete } = studio()
    const initial = invoke({ action: 'begin', x: 22, y: 18 }) as { version: number }
    invoke({ action: 'cut', version: initial.version })
    dataset.ieumMobileTextSelection = 'edit'
    invoke({ action: 'cut', version: initial.version - 1 })
    expect(performDelete).not.toHaveBeenCalled()
    expect(invoke({ action: 'cut', version: initial.version })).toBe(true)
    expect(performDelete).toHaveBeenCalledOnce()
  })
})
