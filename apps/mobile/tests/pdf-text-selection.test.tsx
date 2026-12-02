import { act, createRef } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PdfTextSelection } from '../src/renderer/editors/pdf/view/PdfTextSelection'
import { computePageLayout } from '../src/renderer/editors/pdf/view/layout'
import type { PdfOpenedDocument } from '../src/renderer/editors/pdf/view/model'
import { textRunsOf } from '../src/renderer/editors/pdf/features/annot/textRuns'
import { wordAt, rangeText } from '../src/renderer/editors/pdf/view/textSelectionModel'

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn().mockResolvedValue('') }))
vi.mock('@genoffice/mobile-bridge/transport', () => ({
  createTauriMobileTransport: () => ({ invoke }),
}))

const size = { width: 400, height: 500 }
const geom = { ...size, userUnit: 1, rotate: 0, origin: [0, 0] }
const layout = computePageLayout([size, size], 1, size.width)
const item = (str: string, y = 400, hasEOL = false) => ({
  str,
  width: str.length * 10,
  height: 20,
  transform: [20, 0, 0, 20, 40, y],
  hasEOL,
})

function fixture(scanned = false) {
  const contents = [
    scanned ? [] : [item('Hello world', 400, true), item('Next line', 370)],
    [item('Page two')],
  ]
  return {
    pages: [geom, geom],
    failedPages: new Set(),
    proxy: {
      getPage: async (page: number) => ({
        getTextContent: async () => ({ items: contents[page - 1], styles: {} }),
      }),
    },
  } as unknown as PdfOpenedDocument
}

let host: HTMLElement
let root: Root
beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  invoke.mockClear()
  vi.useFakeTimers()
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.useRealTimers()
})

const find = (id: string) => host.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`)
function mount(model: PdfOpenedDocument, run?: () => void, enabled = true) {
  const scroll = createRef<HTMLDivElement>()
  act(() =>
    root.render(
      <>
        <div ref={scroll}>
          <div className="m-pdf-page" data-page="0" data-rendered="true" />
          <div className="m-pdf-page" data-page="1" data-rendered="true" />
        </div>
        <PdfTextSelection
          scrollRef={scroll}
          model={model}
          layout={layout}
          options={{
            lang: 'en',
            enabled,
            modeKey: run ? 'edit' : 'view',
            actions: run ? [{ id: 'edit', label: 'Edit', run }] : undefined,
          }}
        />
      </>,
    ),
  )
  scroll.current!.getBoundingClientRect = () => new DOMRect(0, 0, 400, 450)
  const pages = scroll.current!.querySelectorAll<HTMLElement>('.m-pdf-page')
  pages[0]!.getBoundingClientRect = () => new DOMRect(0, 0, 400, 500)
  pages[1]!.getBoundingClientRect = () => new DOMRect(0, 508, 400, 500)
  return pages[0]!
}

function finger(
  target: Element,
  type: string,
  x: number,
  y: number,
  primary = true,
  timeStamp = performance.now(),
  samples: Pick<PointerEvent, 'timeStamp' | 'clientX' | 'clientY'>[] = [],
) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y })
  Object.defineProperties(event, {
    timeStamp: { value: timeStamp },
    getCoalescedEvents: { value: () => samples },
    pointerType: { value: 'touch' },
    pointerId: { value: primary ? 1 : 2 },
    isPrimary: { value: primary },
  })
  act(() => target.dispatchEvent(event))
  return event
}

async function hold(page: Element, x = 65, y = 95) {
  finger(page, 'pointerdown', x, y)
  await act(async () => vi.advanceTimersByTimeAsync(500))
  return finger(page, 'pointerup', x, y)
}

describe('direct PDF text selection', () => {
  it('selects a word, suppresses the held tap and copies it in view mode', async () => {
    const page = mount(fixture())
    expect((await hold(page)).defaultPrevented).toBe(true)
    expect(find('pdf-selection-start')).toBeTruthy()
    expect(find('pdf-selection-end')).toBeTruthy()
    expect(find('pdf-selection-edit')).toBeNull()
    expect(find('pdf-selection-menu')!.textContent).toBe('CopySelect all')
    await act(async () => find('pdf-selection-copy')!.click())
    expect(invoke).toHaveBeenCalledWith('mobile_clipboard_text', { text: 'Hello' })
  })

  it('selects text when PDF.js cannot async-iterate a ReadableStream', async () => {
    const model = fixture()
    const getTextContent = vi.fn(async () => {
      throw new TypeError('ReadableStream is not async iterable')
    })
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue({ items: [item('Hello world', 400, true)], styles: {} })
        controller.enqueue({ items: [item('Next line', 370)], styles: {} })
        controller.close()
      },
    })
    vi.spyOn(model.proxy, 'getPage').mockResolvedValue({
      getTextContent,
      streamTextContent: () => stream,
    } as unknown as Awaited<ReturnType<typeof model.proxy.getPage>>)
    const prototype = ReadableStream.prototype
    const iterator = Object.getOwnPropertyDescriptor(prototype, Symbol.asyncIterator)
    Reflect.deleteProperty(prototype, Symbol.asyncIterator)
    try {
      const page = mount(model)
      await hold(page, 65, 125)
      expect(find('pdf-selection-start')).toBeTruthy()
      expect(find('pdf-selection-end')).toBeTruthy()
      await act(async () => find('pdf-selection-copy')!.click())
      expect(invoke).toHaveBeenCalledWith('mobile_clipboard_text', { text: 'Next' })
      expect(getTextContent).not.toHaveBeenCalled()
      expect(stream.locked).toBe(false)
    } finally {
      if (iterator) Object.defineProperty(prototype, Symbol.asyncIterator, iterator)
    }
  })

  it('copies all pages in document order and keeps the menu anchor', async () => {
    const page = mount(fixture())
    await hold(page)
    await act(async () => find('pdf-selection-all')!.click())
    expect(find('pdf-selection-start')).toBeNull()
    await act(async () => find('pdf-selection-copy')!.click())
    expect(invoke).toHaveBeenCalledWith('mobile_clipboard_text', {
      text: 'Hello world\nNext line\n\nPage two',
    })
  })

  it('extends a held word and lets an end handle move back before opening an edit', async () => {
    const run = vi.fn()
    const page = mount(fixture(), run)
    finger(page, 'pointerdown', 65, 95)
    await act(async () => vi.advanceTimersByTimeAsync(500))
    finger(page, 'pointermove', 150, 95)
    finger(page, 'pointerup', 150, 95)
    const end = find('pdf-selection-end')!
    expect(end.style.left).toBe('150px')
    end.setPointerCapture = vi.fn()
    finger(end, 'pointerdown', 150, 105)
    finger(end, 'pointermove', 130, 105)
    finger(end, 'pointerup', 130, 105)
    act(() => find('pdf-selection-edit')!.click())
    expect(run).toHaveBeenCalledWith({
      pageIndex: 0,
      at: [85, 406],
      text: 'Hello wor',
      quads: [[40, 416, 130, 416, 40, 396, 130, 396]],
    })
  })

  it('leaves scrolling, two-finger input, tool surfaces and image-only pages alone', async () => {
    const page = mount(fixture())
    finger(page, 'pointerdown', 65, 95)
    expect(finger(page, 'pointermove', 65, 140).defaultPrevented).toBe(false)
    finger(page, 'pointercancel', 65, 140)
    await act(async () => vi.advanceTimersByTimeAsync(500))
    expect(find('pdf-text-selection')).toBeNull()

    finger(page, 'pointerdown', 65, 95)
    finger(page, 'pointerdown', 90, 110, false)
    await act(async () => vi.advanceTimersByTimeAsync(500))
    finger(page, 'pointerup', 65, 95)
    expect(find('pdf-text-selection')).toBeNull()

    const blocked = mount(fixture(), undefined, false)
    expect((await hold(blocked)).defaultPrevented).toBe(false)
    expect(find('pdf-text-selection')).toBeNull()
  })

  it('lets an early swipe scroll when the move arrives after the hold timer', async () => {
    const page = mount(fixture())
    finger(page, 'pointerdown', 65, 95, true, 1000)
    await act(async () => vi.advanceTimersByTimeAsync(500))
    expect(finger(page, 'pointermove', 65, 140, true, 1050).defaultPrevented).toBe(false)
    expect(finger(page, 'pointerup', 65, 140, true, 1100).defaultPrevented).toBe(false)
    expect(find('pdf-text-selection')).toBeNull()
  })

  it('clears a held selection on a quick tap without a compatibility click', async () => {
    const page = mount(fixture())
    await hold(page)
    expect(find('pdf-selection-menu')).toBeTruthy()
    finger(page, 'pointerdown', 65, 95)
    finger(page, 'pointercancel', 65, 95)
    expect(find('pdf-selection-menu')).toBeTruthy()
    finger(page, 'pointerdown', 65, 95)
    finger(page, 'pointerup', 65, 95)
    expect(find('pdf-text-selection')).toBeNull()
  })

  it('uses the first coalesced sample outside the slop and accepts the next hold', async () => {
    const page = mount(fixture())
    finger(page, 'pointerdown', 65, 95, true, 1000)
    await act(async () => vi.advanceTimersByTimeAsync(550))
    const move = finger(page, 'pointermove', 66, 95, true, 1510, [
      { clientX: 67, clientY: 95, timeStamp: 1010 },
      { clientX: 84, clientY: 95, timeStamp: 1050 },
      { clientX: 66, clientY: 95, timeStamp: 1510 },
    ])
    expect(move.defaultPrevented).toBe(false)
    finger(page, 'pointerup', 66, 95, true, 1520)
    expect(find('pdf-text-selection')).toBeNull()
    expect((await hold(page)).defaultPrevented).toBe(true)
    expect(find('pdf-selection-menu')).toBeTruthy()
  })

  it('shows no handles on an image-only page', async () => {
    const page = mount(fixture(true))
    await hold(page)
    expect(find('pdf-text-selection')).toBeNull()
  })

  it('finds an individual Korean word and rejects inter-word whitespace and blank space', () => {
    const runs = textRunsOf([item('안녕 세상')])
    const word = wordAt(runs, 78, 405)!
    expect(rangeText(runs, word)).toBe('세상')
    expect(wordAt(runs, 65, 405)).toBeNull()
    expect(wordAt(runs, 75, 430)).toBeNull()
  })
})
