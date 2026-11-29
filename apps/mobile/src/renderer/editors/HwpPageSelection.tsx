import { useCallback, useEffect, useRef, useState, type PointerEvent } from 'react'
import { createTauriMobileTransport } from '@genoffice/mobile-bridge/transport'
import type { Lang } from '@genoffice/i18n'
import { hwpSelectionLabels } from '../i18n/hwpSelection'
import {
  attachPageSelectionGestures,
  pageSelectionActions,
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

export function HwpPageSelection({ frame, editable, enabled, lang, invoke }: Props) {
  const [layout, setLayout] = useState<PageSelectionLayout | null>(null)
  const [menuVisible, setMenuVisible] = useState(false)
  const [menuSize, setMenuSize] = useState({ width: 0, height: 48 })
  const menuRef = useRef<HTMLDivElement>(null)
  const current = useRef<PageSelectionLayout | null>(null)
  const allAnchor = useRef<SelectionEdge | null>(null)
  const ownsSelection = useRef(false)
  const sequence = useRef(0)
  const drag = useRef<{ id: number; edge: 'start' | 'end'; dx: number; dy: number } | null>(null)
  const dragFrame = useRef(0)

  const publish = useCallback((next: PageSelectionLayout | null) => {
    current.current = next
    ownsSelection.current = next !== null
    setLayout(next)
  }, [])
  const update = useCallback(
    (request: PageSelectionRequest) => {
      const id = ++sequence.current
      void invoke(request)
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
      if (!current.current || refreshFrame) return
      refreshFrame = requestAnimationFrame(() => {
        refreshFrame = 0
        if (current.current) update({ action: 'layout' })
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
    event.preventDefault()
    const rect = frame.getBoundingClientRect()
    const target = layout[edge]
    drag.current = {
      id: event.pointerId,
      edge,
      dx: event.clientX - rect.left - target.x,
      dy: event.clientY - rect.top - (target.top + target.bottom) / 2,
    }
    event.currentTarget.setPointerCapture(event.pointerId)
    setMenuVisible(false)
  }
  const sendDrag = (clientX: number, clientY: number, offset: NonNullable<typeof drag.current>) => {
    const rect = frame.getBoundingClientRect()
    update({
      action: 'move',
      edge: offset.edge,
      x: clientX - rect.left - offset.dx,
      y: clientY - rect.top - offset.dy,
    })
  }
  const moveDrag = (event: PointerEvent<HTMLButtonElement>) => {
    const offset = drag.current
    if (!offset || offset.id !== event.pointerId) return
    const { clientX, clientY } = event
    cancelAnimationFrame(dragFrame.current)
    dragFrame.current = requestAnimationFrame(() => sendDrag(clientX, clientY, offset))
  }
  const finishDrag = (event: PointerEvent<HTMLButtonElement>) => {
    const offset = drag.current
    if (!offset || offset.id !== event.pointerId) return
    drag.current = null
    cancelAnimationFrame(dragFrame.current)
    if (event.type === 'pointerup') {
      sendDrag(event.clientX, event.clientY, offset)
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
          {pageSelectionActions(editable).map((action) => (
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
