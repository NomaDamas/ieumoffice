import { useCallback, useEffect, useRef, useState, type PointerEvent } from 'react'
import { createTauriMobileTransport } from '@genoffice/mobile-bridge/transport'
import type { Lang } from '@genoffice/i18n'
import { hwpSelectionLabels } from '../i18n/hwpSelection'
import {
  attachPageSelectionGestures,
  pageSelectionActions,
  selectionAutoScrollSpeed,
  selectionMenuAnchor,
  visibleSelectionEdge,
  type PageSelectionAction,
  type PageSelectionLayout,
  type PageSelectionRequest,
  type SelectionEdge,
} from './hwpPageSelectionModel'

const transport = createTauriMobileTransport()
const clipboardText = (text?: string) =>
  transport.invoke<string>('mobile_clipboard_text', { text: text ?? null })

interface Props {
  frame: HTMLIFrameElement | null
  editable: boolean
  enabled: boolean
  lang: Lang
  invoke(request: PageSelectionRequest): Promise<unknown>
}

interface HandleDrag {
  id: number
  edge: 'start' | 'end'
  dx: number
  dy: number
  clientX: number
  clientY: number
  surface: HTMLElement
  lastFrame: number
  scrollRemainder: number
  needsHit: boolean
  pending: boolean
}

export function HwpPageSelection({ frame, editable, enabled, lang, invoke }: Props) {
  const [layout, setLayout] = useState<PageSelectionLayout | null>(null)
  const [menuVisible, setMenuVisible] = useState(false)
  const [menuSize, setMenuSize] = useState({ width: 0, height: 48 })
  const menuRef = useRef<HTMLDivElement>(null)
  const current = useRef<PageSelectionLayout | null>(null)
  const allAnchor = useRef<SelectionEdge | null>(null)
  const ownsSelection = useRef(false)
  const sequence = useRef(0)
  const drag = useRef<HandleDrag | null>(null)
  const dragFrame = useRef(0)

  const publish = useCallback((next: PageSelectionLayout | null) => {
    current.current = next
    ownsSelection.current = next !== null
    setLayout(next)
  }, [])
  const update = useCallback(
    (request: PageSelectionRequest) => {
      const id = ++sequence.current
      return invoke(request)
        .then((result) => {
          if (id === sequence.current) publish(result as PageSelectionLayout | null)
        })
        .catch(() => {
          if (id === sequence.current) publish(null)
        })
    },
    [invoke, publish],
  )
  const clear = useCallback(() => {
    const hadSelection = ownsSelection.current
    if (hadSelection) update({ action: 'clear' })
    ownsSelection.current = false
    setMenuVisible(false)
    allAnchor.current = null
    publish(null)
    return hadSelection
  }, [publish, update])

  useEffect(() => {
    const doc = frame?.contentDocument
    const surface = doc?.getElementById('scroll-container')
    const content = doc?.getElementById('scroll-content')
    if (!doc || !surface || !enabled) return
    doc.documentElement.dataset.ieumMobileTextSelection = editable ? 'edit' : 'view'

    let refreshFrame = 0
    const refresh = () => {
      if (!current.current || drag.current || refreshFrame) return
      refreshFrame = requestAnimationFrame(() => {
        refreshFrame = 0
        if (current.current && !drag.current) update({ action: 'layout' })
      })
    }
    const motion = () => setMenuVisible(false)
    const dispose = attachPageSelectionGestures(surface, {
      begin(x, y) {
        ownsSelection.current = true
        allAnchor.current = null
        setMenuVisible(true)
        update({ action: 'begin', x, y })
      },
      clear,
      motion,
    })
    const scroll = () => {
      if (drag.current) {
        drag.current.needsHit = true
        return
      }
      motion()
      refresh()
    }
    surface.addEventListener('scroll', scroll, { passive: true })
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(refresh)
    observer?.observe(surface)
    if (content) observer?.observe(content)
    return () => {
      doc.documentElement.dataset.ieumMobileTextSelection = 'view'
      dispose()
      surface.removeEventListener('scroll', scroll)
      observer?.disconnect()
      cancelAnimationFrame(refreshFrame)
      cancelAnimationFrame(dragFrame.current)
      dragFrame.current = 0
      drag.current = null
      clear()
      sequence.current += 1
    }
  }, [clear, editable, enabled, frame, update])

  const showMenu = Boolean(layout && menuVisible)
  useEffect(() => {
    const menu = menuRef.current
    if (!showMenu || !menu) return
    const measure = () => {
      const { offsetWidth: width, offsetHeight: height } = menu
      setMenuSize((previous) =>
        previous.width === width && previous.height === height ? previous : { width, height },
      )
    }
    measure()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    observer?.observe(menu)
    return () => observer?.disconnect()
  }, [showMenu, lang, editable])

  if (!frame || !layout || !enabled) return null
  const labels = hwpSelectionLabels(lang)
  const { clientWidth: width, clientHeight: height } = frame
  const menu =
    menuVisible && selectionMenuAnchor(layout, width, height, menuSize.height, allAnchor.current)
  const menuInset = 8 + (menuSize.width || Math.min(width - 16, 360)) / 2

  const startDrag = (event: PointerEvent<HTMLButtonElement>, edge: 'start' | 'end') => {
    const surface = frame.contentDocument?.getElementById('scroll-container')
    if (drag.current || !surface) return
    event.preventDefault()
    const rect = frame.getBoundingClientRect()
    const target = layout[edge]
    drag.current = {
      id: event.pointerId,
      edge,
      dx: event.clientX - rect.left - target.x,
      dy: event.clientY - rect.top - (target.top + target.bottom) / 2,
      clientX: event.clientX,
      clientY: event.clientY,
      surface,
      lastFrame: performance.now(),
      scrollRemainder: 0,
      needsHit: false,
      pending: false,
    }
    event.currentTarget.setPointerCapture(event.pointerId)
    setMenuVisible(false)
  }
  const sendDrag = (offset: HandleDrag) => {
    const rect = frame.getBoundingClientRect()
    return update({
      action: 'move',
      edge: offset.edge,
      x: Math.max(0, Math.min(frame.clientWidth - 1, offset.clientX - rect.left - offset.dx)),
      y: Math.max(0, Math.min(frame.clientHeight - 1, offset.clientY - rect.top - offset.dy)),
    })
  }
  const tickDrag = (now: number) => {
    dragFrame.current = 0
    const active = drag.current
    if (!active) return
    const { surface } = active
    const y =
      active.clientY - frame.getBoundingClientRect().top - surface.getBoundingClientRect().top
    const speed = selectionAutoScrollSpeed(y, surface.clientHeight)
    const elapsed = Math.min(now - active.lastFrame, 32)
    active.lastFrame = now
    if (speed) {
      const before = surface.scrollTop
      const delta = active.scrollRemainder + (speed * elapsed) / 1000
      const pixels = Math.trunc(delta)
      active.scrollRemainder = delta - pixels
      if (pixels) surface.scrollTop = before + pixels
      if (surface.scrollTop !== before) active.needsHit = true
    } else {
      active.scrollRemainder = 0
    }
    if (active.needsHit && !active.pending) {
      active.needsHit = false
      active.pending = true
      void sendDrag(active).finally(() => {
        active.pending = false
      })
    }
    if (speed || active.needsHit) dragFrame.current = requestAnimationFrame(tickDrag)
  }
  const moveDrag = (event: PointerEvent<HTMLButtonElement>) => {
    const offset = drag.current
    if (!offset || offset.id !== event.pointerId) return
    offset.clientX = event.clientX
    offset.clientY = event.clientY
    offset.needsHit = true
    if (!dragFrame.current) dragFrame.current = requestAnimationFrame(tickDrag)
  }
  const finishDrag = (event: PointerEvent<HTMLButtonElement>) => {
    const offset = drag.current
    if (!offset || offset.id !== event.pointerId) return
    drag.current = null
    cancelAnimationFrame(dragFrame.current)
    dragFrame.current = 0
    if (event.type === 'pointerup') {
      if (offset.clientX !== event.clientX || offset.clientY !== event.clientY || offset.needsHit) {
        offset.clientX = event.clientX
        offset.clientY = event.clientY
        void sendDrag(offset)
      }
      setMenuVisible(true)
    }
  }
  const runAction = async (action: PageSelectionAction) => {
    const { version } = layout
    if (action === 'all') {
      allAnchor.current = visibleSelectionEdge(layout.start, width, height)
        ? layout.start
        : layout.end
      update({ action: 'all' })
      return
    }
    try {
      if (action === 'paste') {
        const text = await clipboardText()
        if (!text || current.current?.version !== version) return
        if ((await invoke({ action, version, text })) !== true) return
      } else {
        const text = await invoke({ action: 'text', version })
        if (typeof text !== 'string' || !text || current.current?.version !== version) return
        await clipboardText(text)
        if (action === 'cut' && current.current?.version === version) {
          if ((await invoke({ action, version })) !== true) return
        }
      }
      if (current.current?.version !== version) return
      if (action !== 'copy') publish(null)
      setMenuVisible(false)
    } catch {
      // Leave the range available for retry if a clipboard operation is denied.
    }
  }

  return (
    <div className="mobile-hwp-selection-layer" data-testid="hwp-page-selection">
      {layout.adjustable &&
        (['start', 'end'] as const).map((edge) => {
          const point = layout[edge]
          if (!visibleSelectionEdge(point, width, height) && drag.current?.edge !== edge)
            return null
          return (
            <button
              key={edge}
              type="button"
              aria-label={labels[edge]}
              tabIndex={-1}
              data-testid={`hwp-selection-${edge}`}
              className={`mobile-hwp-selection-handle mobile-hwp-selection-handle--${edge}`}
              style={{ left: point.x, top: point.bottom }}
              onPointerDown={(event) => startDrag(event, edge)}
              onPointerMove={moveDrag}
              onPointerUp={finishDrag}
              onPointerCancel={finishDrag}
              onLostPointerCapture={finishDrag}
            />
          )
        })}
      {menu && (
        <div
          ref={menuRef}
          role="toolbar"
          aria-label={labels.selection}
          className="mobile-hwp-selection-menu"
          data-testid="hwp-selection-menu"
          style={{ left: Math.max(menuInset, Math.min(width - menuInset, menu.x)), top: menu.top }}
          onPointerDown={(event) => event.preventDefault()}
        >
          {pageSelectionActions(editable && layout.canEditRange).map((action) => (
            <button
              key={action}
              type="button"
              data-testid={`hwp-selection-${action}`}
              onClick={() => void runAction(action)}
            >
              {labels[action]}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
