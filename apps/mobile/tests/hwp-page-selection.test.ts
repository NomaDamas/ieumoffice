// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { LANGS } from '@genoffice/i18n'
import { hwpSelectionLabels } from '../src/renderer/i18n/hwpSelection'
import {
  attachPageSelectionGestures,
  pageSelectionActions,
  selectionAutoScrollSpeed,
  selectionMenuAnchor,
  visibleSelectionEdge,
} from '../src/renderer/editors/hwpPageSelectionModel'

afterEach(() => vi.useRealTimers())

describe('HWP page selection overlay', () => {
  const layout = {
    version: 1,
    adjustable: true,
    canEditRange: true,
    start: { x: 42, top: 130, bottom: 149 },
    end: { x: 110, top: 130, bottom: 149 },
  }

  it('places the menu above the range or below when it is near the top', () => {
    expect(selectionMenuAnchor(layout, 412, 800, 48, null)).toEqual({ x: 76, top: 74 })
    const start = { x: 42, top: 4, bottom: 23 }
    const end = { x: 110, top: 4, bottom: 23 }
    expect(selectionMenuAnchor({ ...layout, start, end }, 412, 800, 48, null)).toEqual({
      x: 76,
      top: 51,
    })
    expect(visibleSelectionEdge(start, 412, 22)).toBe(false)
    expect(selectionMenuAnchor(layout, 412, 120, 48, null)).toBeNull()
  })

  it('only offers copy and select all in reading mode and has labels for every language', () => {
    expect(pageSelectionActions(false)).toEqual(['copy', 'all'])
    expect(pageSelectionActions(true)).toEqual(['copy', 'cut', 'paste', 'all'])
    expect(LANGS.every((lang) => Object.values(hwpSelectionLabels(lang)).every(Boolean))).toBe(true)
  })

  it('scrolls in either direction only near the edge, with a bounded speed', () => {
    expect(selectionAutoScrollSpeed(400, 800)).toBe(0)
    expect(selectionAutoScrollSpeed(64, 800)).toBe(0)
    expect(selectionAutoScrollSpeed(32, 800)).toBe(-240)
    expect(selectionAutoScrollSpeed(768, 800)).toBe(240)
    expect(selectionAutoScrollSpeed(820, 800)).toBe(480)
    expect(selectionAutoScrollSpeed(-20, 800)).toBe(-480)
    expect(selectionAutoScrollSpeed(10, 80)).toBe(-240)
    expect(selectionAutoScrollSpeed(0, 0)).toBe(0)
  })

  it('clears on a tap, selects on a hold, and leaves a swipe available to scroll', () => {
    vi.useFakeTimers()
    const surface = document.createElement('div')
    const handlers = { begin: vi.fn(), clear: vi.fn(() => false), motion: vi.fn() }
    const detach = attachPageSelectionGestures(surface, handlers)
    const pointer = (type: string, x: number) => {
      const event = new MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        clientX: x,
        clientY: 60,
      })
      Object.defineProperties(event, {
        pointerType: { value: 'touch' },
        pointerId: { value: 1 },
      })
      surface.dispatchEvent(event)
    }
    pointer('pointerdown', 20)
    pointer('pointerup', 20)
    expect(handlers.clear).toHaveBeenCalledTimes(1)

    pointer('pointerdown', 20)
    vi.advanceTimersByTime(600)
    pointer('pointerup', 20)
    expect(handlers.begin).toHaveBeenCalledExactlyOnceWith(20, 60)
    const compat = new MouseEvent('mousedown', { cancelable: true })
    expect(surface.dispatchEvent(compat)).toBe(false)
    expect(surface.dispatchEvent(new MouseEvent('contextmenu', { cancelable: true }))).toBe(false)

    pointer('pointerdown', 20)
    pointer('pointermove', 40)
    vi.advanceTimersByTime(600)
    pointer('pointerup', 40)
    expect(handlers.motion).toHaveBeenCalledTimes(1)
    expect(handlers.clear).toHaveBeenCalledTimes(1)
    expect(handlers.begin).toHaveBeenCalledTimes(1)
    detach()
  })

  it('consumes a dismissal outside the paper and lets an on-page tap open the caret', () => {
    const surface = document.createElement('div')
    const canvas = document.createElement('canvas')
    canvas.className = 'document-page-canvas'
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 40, 200, 400))
    surface.append(canvas)
    const detach = attachPageSelectionGestures(surface, {
      begin: vi.fn(),
      clear: () => true,
      motion: vi.fn(),
    })
    const tap = (x: number) => {
      for (const type of ['pointerdown', 'pointerup']) {
        const event = new MouseEvent(type, { clientX: x, clientY: 60 })
        Object.defineProperties(event, {
          pointerType: { value: 'touch' },
          pointerId: { value: 1 },
        })
        surface.dispatchEvent(event)
      }
      return surface.dispatchEvent(new MouseEvent('mousedown', { cancelable: true }))
    }
    expect(tap(40)).toBe(false)
    expect(tap(150)).toBe(true)
    detach()
  })
})
