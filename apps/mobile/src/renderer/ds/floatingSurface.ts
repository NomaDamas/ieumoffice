// Turns a document's own scroll, touch, pointer and selection events into reports for the
// floating row (design system 5.8). Only listens: it never prevents or stops an event.
import { FLOATING_TUNING, type FloatingHideEvent } from './floatingVisibility'

export interface FloatingProgress {
  /** Pixels scrolled towards the end of the document, and how far that can go. */
  readonly offset: number
  readonly max: number
}

export interface FloatingSurfaceOptions {
  /** Inner boxes that scroll up and down count as well (HTML that scrolls in its own box). */
  readonly nested?: boolean
  /** How far along a scroller is; default is top to bottom (vertical writing differs). */
  readonly progress?: (scroller: Element) => FloatingProgress
  /** 'reported': the editor calls `selecting` itself. Default: the document's selection. */
  readonly selection?: 'native' | 'reported'
  /** false: the place has its own action. Links, controls and `data-own-tap` already do. */
  readonly isBlank?: (target: Element) => boolean
  /** Two blank taps; a single tap never waits for it. */
  readonly onDoubleTap?: () => void
}

export interface FloatingSurfaceBinding {
  /** Reads the sizes again, as a programmatic change. */
  readonly refresh: () => void
  readonly programScroll: () => void
  readonly dispose: () => void
}

const OWN_ACTION = [
  'a[href]',
  'area[href]',
  'button',
  'input',
  'select',
  'textarea',
  'label',
  'summary',
  'audio',
  'video',
  'iframe',
  '[contenteditable]:not([contenteditable="false"])',
  '[role="button"]',
  '[role="link"]',
  '[role="checkbox"]',
  '[role="slider"]',
  '[role="menuitem"]',
  '[data-own-tap]',
].join(',')

function topToBottom(scroller: Element): FloatingProgress {
  return {
    offset: scroller.scrollTop,
    max: Math.max(0, scroller.scrollHeight - scroller.clientHeight),
  }
}

/**
 * `target` is the scrolling element, or the document of an own-origin frame. Returns what the
 * owner needs to mark its own scrolling and to let go.
 */
export function attachFloatingSurface(
  target: HTMLElement | Document,
  dispatch: (event: FloatingHideEvent) => void,
  options: FloatingSurfaceOptions = {},
): FloatingSurfaceBinding {
  const T = FLOATING_TUNING
  const isDocument = target.nodeType === Node.DOCUMENT_NODE
  const doc = isDocument ? (target as Document) : (target as HTMLElement).ownerDocument
  const root = (): Element =>
    isDocument ? (doc.scrollingElement ?? doc.documentElement) : (target as HTMLElement)
  const read = options.progress ?? topToBottom
  const offsets = new WeakMap<Element, number>()

  const place = (scroller: Element) => {
    const { offset, max } = read(scroller)
    // rubber-band scrolling leaves the range and comes back; that is no movement
    const at = Math.min(Math.max(offset, 0), max)
    return { at, fromStart: at, fromEnd: max - at }
  }
  const report = () => {
    const { fromStart, fromEnd } = place(root())
    dispatch({ type: 'metrics', fromStart, fromEnd })
  }
  const measure = () => {
    offsets.set(root(), place(root()).at)
    report()
  }

  // ── whose scrolling it is ──
  let finger: { x: number; y: number; moved: boolean; multi: boolean } | null = null
  let readerUntil = 0
  let programUntil = 0

  const programScroll = () => {
    readerUntil = 0
    programUntil = Date.now() + T.programMs
  }
  const onTouchStart = (event: Event) => {
    const { touches } = event as TouchEvent
    const first = touches[0]
    readerUntil = 0
    if (!first) return
    if (touches.length === 1)
      finger = { x: first.clientX, y: first.clientY, moved: false, multi: false }
    else finger = { x: first.clientX, y: first.clientY, moved: false, multi: true }
  }
  const onTouchMove = (event: Event) => {
    const point = (event as TouchEvent).touches[0]
    if (!finger || !point) return
    if (Math.hypot(point.clientX - finger.x, point.clientY - finger.y) >= T.tapSlopPx / 2)
      finger.moved = true
  }
  const onTouchEnd = (event: Event) => {
    if ((event as TouchEvent).touches.length > 0) return
    if (finger?.moved && !finger.multi) readerUntil = Date.now() + T.momentumGapMs
    finger = null
  }
  const onWheel = () => {
    readerUntil = Date.now() + T.momentumGapMs
  }
  const byReader = () => {
    const now = Date.now()
    if (now < programUntil) return false
    if (finger) return finger.moved && !finger.multi
    if (now > readerUntil) return false
    readerUntil = now + T.momentumGapMs
    return true
  }
  const onScroll = (event: Event) => {
    const main = root()
    const from = event.target as Node | null
    const scroller = from?.nodeType === Node.ELEMENT_NODE ? (from as Element) : main
    if (scroller !== main && !options.nested) return
    const { at, fromStart, fromEnd } = place(scroller)
    if (scroller !== main && fromStart + fromEnd <= 1) return
    const delta = at - (offsets.get(scroller) ?? 0)
    offsets.set(scroller, at)
    const by = byReader() ? 'user' : 'program'
    dispatch({ type: 'scroll', delta, by, fromStart, fromEnd })
  }

  // ── blank taps ── timed by the events themselves: a busy page handles them late
  let press: { x: number; y: number; time: number } | null = null
  let lastTap: { x: number; y: number; time: number } | null = null

  const onPointerDown = (event: Event) => {
    const { isPrimary, clientX, clientY } = event as PointerEvent
    press = isPrimary === false ? null : { x: clientX, y: clientY, time: event.timeStamp }
  }
  const onPointerMove = (event: Event) => {
    const { clientX, clientY } = event as PointerEvent
    if (press && Math.hypot(clientX - press.x, clientY - press.y) > T.tapSlopPx) press = null
  }
  const onPointerCancel = () => {
    press = null
  }
  const onClick = (event: Event) => {
    const tap = press
    press = null
    const now = event.timeStamp
    const at = event.target as Element | null
    const blank =
      tap !== null &&
      now - tap.time < T.tapMs &&
      !event.defaultPrevented &&
      at?.nodeType === Node.ELEMENT_NODE &&
      !at.closest(OWN_ACTION) &&
      options.isBlank?.(at) !== false
    if (!blank) {
      lastTap = null
      return
    }
    dispatch({ type: 'blankTap' })
    const again =
      lastTap !== null &&
      now - lastTap.time <= T.doubleTapMs &&
      Math.hypot(tap.x - lastTap.x, tap.y - lastTap.y) <= T.doubleTapPx
    lastTap = again ? null : { x: tap.x, y: tap.y, time: now }
    if (again) options.onDoubleTap?.()
  }

  // ── selection ──
  const onSelection = () => {
    const selection = doc.getSelection()
    const anchor = selection && !selection.isCollapsed ? selection.anchorNode : null
    dispatch({ type: 'selecting', on: anchor !== null && target.contains(anchor) })
  }

  // ── sizes: a resize, a rotation or the keyboard moves the place without the reader ──
  const onResize = () => {
    programScroll()
    measure()
  }
  // content that grows (a picture, a page drawn late) leaves the reader's scrolling alone
  const onSizes = (entries: readonly ResizeObserverEntry[]) => {
    if (entries.some((entry) => entry.target === root())) onResize()
    else report()
  }
  const sizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(onSizes)
  const watch = () => {
    sizes?.disconnect()
    sizes?.observe(root())
    for (const child of root().children) sizes?.observe(child)
  }
  const children =
    sizes && typeof MutationObserver !== 'undefined' ? new MutationObserver(watch) : null

  const listeners: Array<[string, (event: Event) => void, boolean]> = [
    // scroll events do not bubble: capture also sees the inner boxes
    ['scroll', onScroll, true],
    ['touchstart', onTouchStart, true],
    ['touchmove', onTouchMove, true],
    ['touchend', onTouchEnd, true],
    ['touchcancel', onTouchEnd, true],
    ['wheel', onWheel, true],
    ['pointerdown', onPointerDown, true],
    ['pointermove', onPointerMove, true],
    ['pointercancel', onPointerCancel, true],
    ['click', onClick, false],
  ]
  for (const [name, listener, capture] of listeners)
    target.addEventListener(name, listener, { passive: true, capture })
  const native = options.selection !== 'reported'
  if (native) doc.addEventListener('selectionchange', onSelection)
  watch()
  children?.observe(root(), { childList: true })
  measure()

  return {
    refresh: onResize,
    programScroll,
    dispose() {
      for (const [name, listener, capture] of listeners)
        target.removeEventListener(name, listener, { capture })
      if (native) doc.removeEventListener('selectionchange', onSelection)
      sizes?.disconnect()
      children?.disconnect()
    },
  }
}
