// Hide and show of the floating row (design system 5.8): the pure state machine, rule by rule,
// and the part that turns a document's own events into its inputs.
import { act, useLayoutEffect, useRef, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  FLOATING_TUNING,
  FloatingFreeze,
  FloatingVisibilityProvider,
  INITIAL_FLOATING_HIDE,
  floatingHideReducer,
  floatingVisibility,
  useFloatingReporter,
  useFloatingSurface,
  type FloatingEnvironment,
  type FloatingHideEvent,
  type FloatingHideState,
  type FloatingReporter,
  type FloatingSurfaceOptions,
  type FloatingVisibility,
} from '../src/renderer/ds'
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const HIDE = FLOATING_TUNING.hideAfterPx
const SHOW = FLOATING_TUNING.showAfterPx
const phone: FloatingEnvironment = {
  wide: false,
  editing: false,
  screenReader: false,
  hardwareKeyboard: false,
  aiBusy: false,
}

/** A scroll in the middle of a long document. */
const scroll = (
  delta: number,
  more: Partial<Extract<FloatingHideEvent, { type: 'scroll' }>> = {},
): FloatingHideEvent => ({
  type: 'scroll',
  by: 'user',
  delta,
  fromStart: 4000,
  fromEnd: 4000,
  ...more,
})
const run = (
  events: readonly FloatingHideEvent[],
  from: FloatingHideState = INITIAL_FLOATING_HIDE,
) => events.reduce((state, event) => floatingHideReducer(state, event), from)
const seen = (state: FloatingHideState, env: Partial<FloatingEnvironment> = {}) =>
  floatingVisibility(state, { ...phone, ...env })
const scrolled = run([scroll(HIDE)])
const selecting: FloatingHideEvent = { type: 'selecting', on: true }
const selected: FloatingHideEvent = { type: 'selecting', on: false }
const zooming: FloatingHideEvent = { type: 'zooming', on: true }
const freeze: FloatingHideEvent = { type: 'freeze', on: true }
const thaw: FloatingHideEvent = { type: 'freeze', on: false }

describe('the state machine', () => {
  describe('hides', () => {
    it('starts shown', () => {
      expect(seen(INITIAL_FLOATING_HIDE)).toBe('shown')
    })

    it('after the reader scrolled on far enough, in one step or several', () => {
      expect(seen(run([scroll(HIDE - 1)]))).toBe('shown')
      expect(seen(run([scroll(HIDE - 1), scroll(1)]))).toBe('hidden')
      expect(seen(scrolled)).toBe('hidden')
    })

    it('while text is selected', () => {
      expect(seen(run([selecting]))).toBe('hidden')
    })

    it('while two fingers zoom', () => {
      expect(seen(run([zooming]))).toBe('hidden')
    })
  })

  describe('shows', () => {
    it('on scrolling back', () => {
      expect(seen(run([scroll(-(SHOW - 1))], scrolled))).toBe('hidden')
      expect(seen(run([scroll(-SHOW)], scrolled))).toBe('shown')
    })

    it('on a blank tap', () => {
      expect(seen(run([{ type: 'blankTap' }], scrolled))).toBe('shown')
    })

    it('at the start and at the end', () => {
      expect(seen(run([scroll(-2, { fromStart: 0 })], scrolled))).toBe('shown')
      expect(seen(run([scroll(2, { fromEnd: FLOATING_TUNING.edgePx })], scrolled))).toBe('shown')
    })

    it('when the selection is cleared, also when the row had been scrolled away before', () => {
      expect(seen(run([selecting, selected], scrolled))).toBe('shown')
    })

    it('when the zoom gesture ends', () => {
      expect(seen(run([zooming, { type: 'zooming', on: false }], scrolled))).toBe('shown')
    })

    it('for a new document or view, whatever was going on', () => {
      expect(seen(run([selecting, zooming, freeze, { type: 'reset' }], scrolled))).toBe('shown')
    })

    it('always while there is nothing to scroll', () => {
      const short: FloatingHideEvent = { type: 'metrics', fromStart: 0, fromEnd: 0 }
      expect(seen(run([short], scrolled))).toBe('shown')
      expect(seen(run([short, selecting]))).toBe('shown')
      expect(seen(run([short, zooming]))).toBe('shown')
    })

    it('but a view that reports no scrolling at all still hides for a gesture', () => {
      expect(seen(run([zooming]))).toBe('hidden')
    })
  })

  describe('programmatic scrolling', () => {
    it('never hides, however far, and does not add up with the reader', () => {
      expect(seen(run([scroll(3000, { by: 'program' })]))).toBe('shown')
      expect(seen(run([scroll(HIDE - 1), scroll(500, { by: 'program' }), scroll(1)]))).toBe('shown')
    })

    it('does not show a hidden row either, except at an edge', () => {
      expect(seen(run([scroll(-3000, { by: 'program' })], scrolled))).toBe('hidden')
      expect(seen(run([scroll(3000, { by: 'program', fromEnd: 0 })], scrolled))).toBe('shown')
    })
  })

  describe('no flicker', () => {
    it('a wobble smaller than the distances keeps either state', () => {
      const wobble = Array.from({ length: 40 }, (_, i) => scroll(i % 2 ? 5 : -5))
      for (let i = 1; i <= wobble.length; i++) {
        expect(seen(run(wobble.slice(0, i)))).toBe('shown')
        expect(seen(run(wobble.slice(0, i), scrolled))).toBe('hidden')
      }
    })

    it('a bounce at the end stays shown', () => {
      const end = run([scroll(40, { fromEnd: 0 })], scrolled)
      const bounce = [scroll(-6, { fromEnd: 6 }), scroll(6, { fromEnd: 0 })]
      for (let i = 1; i <= 2; i++) expect(seen(run(bounce.slice(0, i), end))).toBe('shown')
    })

    it('does not start to hide where the end is about to show it again', () => {
      const near = FLOATING_TUNING.endKeepPx
      expect(seen(run([scroll(HIDE, { fromEnd: near })]))).toBe('shown')
      expect(seen(run([scroll(HIDE, { fromEnd: near + 1 })]))).toBe('hidden')
    })

    it('reaching the end and scrolling back, by a little or a lot, stays shown', () => {
      for (const back of [-1, -30, -900]) {
        const there = [scroll(5000, { fromEnd: 0 }), scroll(back, { fromEnd: -back })]
        expect(seen(run(there))).toBe('shown')
        expect(seen(run(there, scrolled))).toBe('shown')
      }
    })

    it('a scroll back starts the distance on again', () => {
      expect(seen(run([scroll(HIDE - 1), scroll(-3), scroll(3)]))).toBe('shown')
      const back = run([scroll(-(SHOW - 1)), scroll(3), scroll(-3)], scrolled)
      expect(seen(back)).toBe('hidden')
    })
  })

  describe('screen reader, external keyboard, mode and width', () => {
    const hiddenStates = [scrolled, run([selecting]), run([zooming]), run([freeze], scrolled)]

    it.each([
      ['a screen reader', { screenReader: true }],
      ['an external keyboard', { hardwareKeyboard: true }],
      ['edit mode', { editing: true }],
      ['840px and up', { wide: true }],
    ])('%s is never hidden, at once and over every other rule', (_name, env) => {
      for (const state of hiddenStates) {
        expect(seen(state)).toBe('hidden')
        expect(seen(state, env)).toBe('shown')
        expect(seen(state, { ...env, aiBusy: true })).toBe('shown')
      }
    })

    it('unknown may hide', () => {
      expect(seen(scrolled, { screenReader: null, hardwareKeyboard: null })).toBe('hidden')
    })
  })

  describe('sheets, find and menus freeze the state', () => {
    it('a shown row stays shown and a hidden row hidden', () => {
      expect(seen(run([freeze, scroll(500)]))).toBe('shown')
      expect(seen(run([freeze, selecting]))).toBe('shown')
      expect(seen(run([freeze, scroll(-500)], scrolled))).toBe('hidden')
      expect(seen(run([freeze, { type: 'blankTap' }], scrolled))).toBe('hidden')
      expect(seen(run([selecting, freeze, selected]))).toBe('hidden')
    })

    it('scrolling and taps under a sheet do not count afterwards', () => {
      expect(seen(run([freeze, scroll(500), thaw]))).toBe('shown')
      expect(seen(run([freeze, scroll(-500), { type: 'blankTap' }, thaw], scrolled))).toBe('hidden')
    })

    it('lasting facts hold afterwards: a selection, its end, a document edge', () => {
      expect(seen(run([freeze, selecting, thaw]))).toBe('hidden')
      expect(seen(run([selecting, freeze, selected, thaw]))).toBe('shown')
      expect(seen(run([freeze, scroll(9, { fromEnd: 0 }), thaw], scrolled))).toBe('shown')
    })
  })

  describe('AI answering', () => {
    it('keeps the circle alone when the row was scrolled away', () => {
      expect(seen(scrolled, { aiBusy: true })).toBe('busy-only')
    })

    it('hides it with the rest for a selection or a zoom', () => {
      expect(seen(run([selecting]), { aiBusy: true })).toBe('hidden')
      expect(seen(run([zooming], scrolled), { aiBusy: true })).toBe('hidden')
    })

    it('changes nothing while the row is shown', () => {
      expect(seen(INITIAL_FLOATING_HIDE, { aiBusy: true })).toBe('shown')
    })
  })
})

describe('a tap that hides and shows by itself (a book turned page by page)', () => {
  const toggle: FloatingHideEvent = { type: 'toggle' }
  const hide: FloatingHideEvent = { type: 'hide' }

  it('toggles, and hide only hides', () => {
    expect(seen(run([toggle]))).toBe('hidden')
    expect(seen(run([toggle, toggle]))).toBe('shown')
    expect(seen(run([hide, hide]))).toBe('hidden')
    expect(seen(run([hide, { type: 'blankTap' }]))).toBe('shown')
  })

  it('says nothing about scrolling', () => {
    expect(run([toggle]).scrollable).toBeNull()
    expect(run([hide]).scrollable).toBeNull()
  })

  it('gives way to a screen reader, a keyboard, edit mode and wide windows', () => {
    for (const env of [
      { screenReader: true },
      { hardwareKeyboard: true },
      { editing: true },
      { wide: true },
    ])
      expect(seen(run([toggle]), env)).toBe('shown')
  })

  it('does nothing while a layer is open, or where nothing scrolls', () => {
    expect(seen(run([freeze, toggle, thaw]))).toBe('shown')
    expect(seen(run([toggle, freeze, toggle, thaw]))).toBe('hidden')
    expect(seen(run([freeze, hide, thaw]))).toBe('shown')
    const short: FloatingHideEvent = { type: 'metrics', fromStart: 0, fromEnd: 0 }
    expect(run([short, toggle]).scrolledAway).toBe(false)
  })

  it('keeps the AI circle while AI answers, like a scroll', () => {
    expect(seen(run([toggle]), { aiBusy: true })).toBe('busy-only')
  })
})

// ── reporting ───────────────────────────────────────────────────────────────

let host: HTMLDivElement
let root: Root
let now: number
let visibility: FloatingVisibility | null = null
let reporter: FloatingReporter

beforeEach(() => {
  now = 1000
  vi.spyOn(Date, 'now').mockImplementation(() => now)
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.restoreAllMocks()
})

const size = (el: Element, client: number, full: number) => {
  Object.defineProperty(el, 'clientHeight', { configurable: true, value: client })
  Object.defineProperty(el, 'scrollHeight', { configurable: true, value: full })
}

function Surface({ options }: { readonly options: FloatingSurfaceOptions }) {
  const ref = useRef<HTMLDivElement>(null)
  reporter = useFloatingReporter()
  useLayoutEffect(() => size(ref.current!, 600, 5000), [])
  useFloatingSurface(ref, options)
  return (
    <div ref={ref} data-testid="scroller">
      <p data-testid="text">text</p>
      <a href="#x" data-testid="link">
        <b data-testid="in-link">link</b>
      </a>
      <button type="button" data-testid="button" />
      <input data-testid="input" />
      <span data-own-tap="" data-testid="own" />
      <div data-testid="inner" />
    </div>
  )
}

function draw(
  options: FloatingSurfaceOptions = {},
  env: Partial<FloatingEnvironment> = {},
  extra: ReactNode = null,
  viewKey = 'a',
) {
  act(() =>
    root.render(
      <FloatingVisibilityProvider {...phone} {...env}>
        {(value) => {
          visibility = value
          return (
            <>
              <Surface key={viewKey} options={options} />
              {extra}
            </>
          )
        }}
      </FloatingVisibilityProvider>,
    ),
  )
}

const byId = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`)!
const scroller = () => byId('scroller')

function touch(type: string, points: ReadonlyArray<readonly [number, number]>) {
  const event = new Event(type, { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'touches', {
    value: points.map(([clientX, clientY]) => ({ clientX, clientY })),
  })
  act(() => void scroller().dispatchEvent(event))
}

function scrollTo(top: number, el: HTMLElement = scroller()) {
  act(() => {
    el.scrollTop = top
    el.dispatchEvent(new Event('scroll'))
  })
}

function press() {
  touch('touchstart', [[100, 400]])
  touch('touchmove', [[100, 360]])
}

/** One finger drags the document from its current place to `top`. */
function drag(top: number) {
  press()
  scrollTo(top)
  touch('touchend', [])
  now += 1000
}

function pointer(type: string, target: Element, x = 100, y = 100) {
  const init = { bubbles: true, cancelable: true, clientX: x, clientY: y }
  const event = new MouseEvent(type, init)
  Object.defineProperty(event, 'timeStamp', { value: now })
  act(() => void target.dispatchEvent(event))
}

function tap(target: Element, x = 100, y = 100, hold = 60) {
  pointer('pointerdown', target, x, y)
  now += hold
  pointer('pointerup', target, x, y)
  pointer('click', target, x, y)
}

describe('a document surface', () => {
  it('counts only scrolling by a finger that moved, and its momentum', () => {
    draw()
    scrollTo(300) // a search hit, an outline jump
    expect(visibility).toBe('shown')
    touch('touchstart', [[100, 400]]) // a tap that runs a link
    scrollTo(700)
    touch('touchend', [])
    scrollTo(1100)
    expect(visibility).toBe('shown')
    press()
    touch('touchend', [])
    for (let i = 1; i <= 5; i++) {
      now += 16
      scrollTo(1100 + i * 10)
    }
    expect(visibility).toBe('hidden')
  })

  it('a wheel is the reader too', () => {
    draw()
    act(() => void scroller().dispatchEvent(new Event('wheel')))
    scrollTo(200)
    expect(visibility).toBe('hidden')
  })

  it('shows on the way back and at the end', () => {
    draw()
    drag(500)
    expect(visibility).toBe('hidden')
    drag(400)
    expect(visibility).toBe('shown')
    drag(900)
    expect(visibility).toBe('hidden')
    drag(4400)
    expect(visibility).toBe('shown')
  })

  it('overscroll past the end does not move the state', () => {
    draw()
    press()
    scrollTo(500)
    for (const top of [4400, 4480, 4440, 4400, 4420, 4400]) {
      scrollTo(top)
      expect(visibility).toBe('shown')
    }
  })

  it('programScroll stops the momentum from counting', () => {
    draw()
    press()
    touch('touchend', [])
    act(() => reporter.programScroll())
    scrollTo(1500)
    now += 16
    scrollTo(1700)
    expect(visibility).toBe('shown')
  })

  it('a finger that is still down counts again after a programmatic scroll', () => {
    draw()
    press()
    act(() => reporter.programScroll())
    scrollTo(1500)
    expect(visibility).toBe('shown')
    now += 1000
    scrollTo(1600)
    expect(visibility).toBe('hidden')
  })

  it('two fingers are never a scroll, nor is what follows them', () => {
    draw()
    press()
    touch('touchstart', [
      [100, 360],
      [200, 360],
    ])
    act(() => reporter.zooming(true))
    expect(visibility).toBe('hidden')
    scrollTo(900)
    touch('touchend', [[100, 360]])
    act(() => reporter.zooming(false))
    scrollTo(1200)
    touch('touchend', [])
    scrollTo(1500)
    expect(visibility).toBe('shown')
  })

  it('a blank tap shows; a link, a control, a drag and a long press do not', () => {
    draw()
    drag(500)
    for (const id of ['link', 'in-link', 'button', 'input', 'own']) {
      tap(byId(id))
      expect(visibility, id).toBe('hidden')
    }
    tap(byId('text'), 100, 100, FLOATING_TUNING.tapMs)
    expect(visibility).toBe('hidden')
    pointer('pointerdown', byId('text'))
    pointer('pointermove', byId('text'), 100, 140)
    pointer('pointerup', byId('text'))
    pointer('click', byId('text'))
    expect(visibility).toBe('hidden')
    pointer('pointerdown', byId('text'))
    pointer('pointercancel', byId('text'))
    pointer('click', byId('text'))
    expect(visibility).toBe('hidden')
    tap(byId('text'))
    expect(visibility).toBe('shown')
  })

  it('a caller can take places out of the blank ones', () => {
    draw({ isBlank: (target) => target.getAttribute('data-testid') !== 'text' })
    drag(500)
    tap(byId('text'))
    expect(visibility).toBe('hidden')
    tap(scroller())
    expect(visibility).toBe('shown')
  })

  it('does not eat the tap it saw', () => {
    draw()
    const outer = vi.fn()
    host.addEventListener('click', outer)
    pointer('pointerdown', byId('link'))
    const click = new MouseEvent('click', { bubbles: true, cancelable: true })
    act(() => void byId('link').dispatchEvent(click))
    expect(click.defaultPrevented).toBe(false)
    expect(outer).toHaveBeenCalledTimes(1)
  })

  it('leaves a click alone that another handler took', () => {
    draw()
    drag(500)
    byId('text').addEventListener('click', (event) => event.preventDefault())
    tap(byId('text'))
    expect(visibility).toBe('hidden')
  })

  it('a second blank tap close by and soon is a double tap; the first has already shown', () => {
    const onDoubleTap = vi.fn()
    draw({ onDoubleTap })
    drag(500)
    tap(byId('text'))
    expect(visibility).toBe('shown')
    expect(onDoubleTap).not.toHaveBeenCalled()
    now += 100
    tap(byId('text'), 104, 100)
    expect(onDoubleTap).toHaveBeenCalledTimes(1)
    tap(byId('text'), 104, 100) // a third tap is not a second double tap
    expect(onDoubleTap).toHaveBeenCalledTimes(1)
    now += 1000
    tap(byId('text'))
    now += FLOATING_TUNING.doubleTapMs + 1
    tap(byId('text'))
    now += 1000
    tap(byId('text'), 100, 100)
    tap(byId('text'), 300, 100)
    now += 1000
    tap(byId('link'))
    tap(byId('text'))
    expect(onDoubleTap).toHaveBeenCalledTimes(1)
  })

  it('a native selection inside hides, outside or empty does not', () => {
    draw()
    const select = (node: Node | null) =>
      act(() => {
        const selection = document.getSelection()!
        selection.removeAllRanges()
        if (node) selection.selectAllChildren(node)
        document.dispatchEvent(new Event('selectionchange'))
      })
    select(byId('text'))
    expect(visibility).toBe('hidden')
    select(null)
    expect(visibility).toBe('shown')
    const other = host.appendChild(document.createElement('p'))
    other.textContent = 'other'
    select(other)
    expect(visibility).toBe('shown')
    select(null)
  })

  it('a document without anything to scroll is always shown', () => {
    draw()
    act(() => reporter.selecting(true))
    expect(visibility).toBe('hidden')
    size(scroller(), 600, 600)
    act(() => reporter.refresh())
    expect(visibility).toBe('shown')
  })

  it('an inner box counts only when asked', () => {
    draw()
    size(byId('inner'), 100, 2000)
    press()
    scrollTo(300, byId('inner'))
    expect(visibility).toBe('shown')
    draw({ nested: true }, {}, null, 'b')
    size(byId('inner'), 100, 2000)
    press()
    scrollTo(300, byId('inner'))
    expect(visibility).toBe('hidden')
  })

  it('reads the progress the caller gives (a book that moves on sideways)', () => {
    let offset = 0
    draw({ progress: () => ({ offset, max: 5000 }) })
    press()
    offset = 300
    scrollTo(0)
    expect(visibility).toBe('hidden')
  })

  it('a new view starts shown and the old one leaves nothing behind', () => {
    draw()
    act(() => reporter.selecting(true))
    expect(visibility).toBe('hidden')
    draw({}, {}, null, 'b')
    expect(visibility).toBe('shown')
  })

  it('leaving and entering edit mode starts shown', () => {
    draw()
    drag(500)
    expect(visibility).toBe('hidden')
    draw({}, { editing: true })
    expect(visibility).toBe('shown')
    draw()
    expect(visibility).toBe('shown')
  })

  it('an open dialog freezes, and a find bar that says so', async () => {
    draw()
    drag(500)
    const dialog = document.body.appendChild(document.createElement('section'))
    dialog.setAttribute('role', 'dialog')
    drag(100)
    expect(visibility).toBe('hidden')
    act(() => reporter.selecting(true))
    act(() => reporter.selecting(false))
    expect(visibility).toBe('hidden')
    await act(async () => {
      dialog.remove()
      await Promise.resolve()
    })
    expect(visibility).toBe('shown')
    draw({}, {}, <FloatingFreeze active />)
    drag(900)
    expect(visibility).toBe('shown')
    draw({}, {}, <FloatingFreeze active={false} />)
    drag(1500)
    expect(visibility).toBe('hidden')
  })

  it('a screen reader that comes on shows the row at once', () => {
    draw()
    drag(500)
    expect(visibility).toBe('hidden')
    draw({}, { screenReader: true })
    expect(visibility).toBe('shown')
  })

  it.each([
    ['a wide window', { wide: true }],
    ['a screen reader', { screenReader: true }],
    ['an external keyboard', { hardwareKeyboard: true }],
  ])('%s collects nothing to hide with: it ends, and begins, shown', (_name, env) => {
    draw({}, env)
    drag(500)
    expect(visibility).toBe('shown')
    draw()
    expect(visibility).toBe('shown')
    now += 1000
    drag(900)
    expect(visibility).toBe('hidden')
    draw({}, env)
    expect(visibility).toBe('shown')
    draw()
    expect(visibility).toBe('shown')
  })

  it('a short document is still known as short after such a change', () => {
    draw({}, { wide: true })
    size(scroller(), 600, 600)
    draw()
    act(() => reporter.zooming(true))
    expect(visibility).toBe('shown')
  })

  it('an answer that says no instead of unknown changes nothing', () => {
    draw({}, { screenReader: null, hardwareKeyboard: null })
    drag(500)
    expect(visibility).toBe('hidden')
    draw({}, { screenReader: false, hardwareKeyboard: false })
    expect(visibility).toBe('hidden')
  })

  it('reports a tap that toggles', () => {
    draw()
    act(() => reporter.toggle())
    expect(visibility).toBe('hidden')
    act(() => reporter.toggle())
    expect(visibility).toBe('shown')
    act(() => reporter.hide())
    expect(visibility).toBe('hidden')
    const dialog = document.body.appendChild(document.createElement('section'))
    dialog.setAttribute('role', 'dialog')
    act(() => reporter.toggle())
    expect(visibility).toBe('hidden')
    dialog.remove()
  })

  it('reporting outside a row does nothing', () => {
    act(() => root.render(<Surface options={{}} />))
    expect(() => {
      reporter.zooming(true)
      reporter.selecting(true)
      reporter.programScroll()
      reporter.blankTap()
      reporter.toggle()
      reporter.hide()
      reporter.reset()
      reporter.refresh()
      drag(500)
    }).not.toThrow()
  })
})
