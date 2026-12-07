/** @vitest-environment jsdom */
import { afterEach, describe, expect, it } from 'vitest'
import { installRibbonHorizontalScroll } from '../src/ribbon-scroll'

function makeOverflowBar(className: string, clientWidth = 240, scrollWidth = 640): HTMLElement {
  const bar = document.createElement('div')
  bar.className = className
  Object.defineProperty(bar, 'clientWidth', { configurable: true, value: clientWidth })
  Object.defineProperty(bar, 'scrollWidth', { configurable: true, value: scrollWidth })
  const child = document.createElement('button')
  child.textContent = 'Tab'
  bar.appendChild(child)
  document.body.appendChild(bar)
  return bar
}

describe('installRibbonHorizontalScroll', () => {
  let cleanup: (() => void) | null = null

  afterEach(() => {
    cleanup?.()
    cleanup = null
    document.body.innerHTML = ''
  })

  it('converts vertical wheel deltas to horizontal scroll on overflowing ribbon bars', () => {
    cleanup = installRibbonHorizontalScroll(document)
    const tabs = makeOverflowBar('ribbon-tabs', 240, 640)
    const btn = tabs.firstElementChild as HTMLElement

    const wheel = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 80 })
    btn.dispatchEvent(wheel)

    expect(tabs.scrollLeft).toBe(80)
    expect(wheel.defaultPrevented).toBe(true)
  })

  it('clamps scrollLeft within bounds and ignores non-overflowing bars', () => {
    cleanup = installRibbonHorizontalScroll(document)
    const body = makeOverflowBar('ribbon-body', 400, 400)
    const btn = body.firstElementChild as HTMLElement

    const noOverflowWheel = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 60 })
    btn.dispatchEvent(noOverflowWheel)

    expect(body.scrollLeft).toBe(0)
    expect(noOverflowWheel.defaultPrevented).toBe(false)

    const narrow = makeOverflowBar('hwp-topbar-row', 200, 320)
    const hwpBtn = narrow.firstElementChild as HTMLElement
    const clampWheel = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 500 })
    hwpBtn.dispatchEvent(clampWheel)

    expect(narrow.scrollLeft).toBe(120)
    expect(clampWheel.defaultPrevented).toBe(true)
  })

  it('ignores zoom gestures with ctrlKey or metaKey', () => {
    cleanup = installRibbonHorizontalScroll(document)
    const tabs = makeOverflowBar('ribbon-tabs', 200, 500)
    const btn = tabs.firstElementChild as HTMLElement

    const zoomWheel = new WheelEvent('wheel', {
      bubbles: true,
      cancelable: true,
      deltaY: 40,
      ctrlKey: true,
    })
    btn.dispatchEvent(zoomWheel)

    expect(tabs.scrollLeft).toBe(0)
    expect(zoomWheel.defaultPrevented).toBe(false)
  })
})
