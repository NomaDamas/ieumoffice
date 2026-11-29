export interface SelectionEdge {
  x: number
  top: number
  bottom: number
}

export interface PageSelectionLayout {
  version: number
  adjustable: boolean
  canEditRange: boolean
  start: SelectionEdge
  end: SelectionEdge
}

export type PageSelectionAction = 'copy' | 'cut' | 'paste' | 'all'

export type PageSelectionRequest =
  | { action: 'begin'; x: number; y: number }
  | { action: 'move'; edge: 'start' | 'end'; x: number; y: number }
  | { action: 'layout' | 'clear' | 'all' }
  | { action: 'text' | 'cut'; version: number }
  | { action: 'paste'; version: number; text: string }

export function pageSelectionActions(editable: boolean): readonly PageSelectionAction[] {
  return editable ? ['copy', 'cut', 'paste', 'all'] : ['copy', 'all']
}

export function visibleSelectionEdge(edge: SelectionEdge, width: number, height: number): boolean {
  return edge.x >= 0 && edge.x <= width && edge.bottom > 0 && edge.bottom <= height
}

export function selectionAutoScrollSpeed(y: number, height: number): number {
  const zone = Math.min(64, height / 4)
  if (zone <= 0) return 0
  const up = Math.max(0, Math.min(1, (zone - y) / zone))
  const down = Math.max(0, Math.min(1, (y - (height - zone)) / zone))
  return (down - up) * 480
}

export function selectionMenuAnchor(
  layout: PageSelectionLayout,
  width: number,
  height: number,
  menuHeight: number,
  allAnchor: SelectionEdge | null,
) {
  const visible = [layout.start, layout.end].filter((edge) =>
    visibleSelectionEdge(edge, width, height),
  )
  const first = visible[0] ?? allAnchor
  if (!first) return null
  const last = visible.at(-1) ?? first
  const top = Math.min(first.top, last.top)
  const bottom = Math.max(first.bottom, last.bottom)
  const above = top >= menuHeight + 16
  const target = above ? top - menuHeight - 8 : bottom + 28
  return {
    x: (first.x + last.x) / 2,
    top: Math.max(8, Math.min(height - menuHeight - 8, target)),
  }
}

const LONG_PRESS_MS = 460
const MOVE_LIMIT_PX = 10
const COMPATIBILITY_CLICK_MS = 550

export function attachPageSelectionGestures(
  surface: HTMLElement,
  handlers: { begin(x: number, y: number): void; clear(): boolean; motion(): void },
): () => void {
  let press: { id: number; x: number; y: number; moved: boolean; fired: boolean } | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  let recentlyHeldUntil = 0
  const cancelTimer = () => clearTimeout(timer)
  const suppressCompatibilityClick = (event: PointerEvent) => {
    recentlyHeldUntil = Date.now() + COMPATIBILITY_CLICK_MS
    event.preventDefault()
  }

  const down = (event: PointerEvent) => {
    recentlyHeldUntil = 0
    if (event.pointerType !== 'touch') return
    cancelTimer()
    if (press) {
      press.moved = true
      handlers.motion()
      return
    }
    const start = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      moved: false,
      fired: false,
    }
    press = start
    timer = setTimeout(() => {
      start.fired = true
      handlers.begin(start.x, start.y)
    }, LONG_PRESS_MS)
  }
  const move = (event: PointerEvent) => {
    if (!press || press.id !== event.pointerId || press.moved) return
    if (Math.hypot(event.clientX - press.x, event.clientY - press.y) <= MOVE_LIMIT_PX) return
    press.moved = true
    cancelTimer()
    handlers.motion()
  }
  const finish = (event: PointerEvent) => {
    if (!press || press.id !== event.pointerId) return
    const { moved, fired } = press
    press = null
    cancelTimer()
    if (fired) {
      suppressCompatibilityClick(event)
    } else if (event.type === 'pointercancel') {
      handlers.motion()
    } else if (!moved && handlers.clear()) {
      const { clientX, clientY } = event
      const onPage = [...surface.querySelectorAll('.document-page-canvas')].some((canvas) => {
        const { left, right, top, bottom } = canvas.getBoundingClientRect()
        return clientX >= left && clientX <= right && clientY >= top && clientY <= bottom
      })
      // Dismissing a selection in the space around the paper should not place a typing caret.
      if (!onPage) suppressCompatibilityClick(event)
    }
  }
  const blockHeldClick = (event: MouseEvent) => {
    if (!press?.fired && Date.now() >= recentlyHeldUntil) return
    event.preventDefault()
    event.stopImmediatePropagation()
  }
  const blockContextMenu = (event: Event) => {
    event.preventDefault()
    event.stopImmediatePropagation()
  }
  const startPinch = (event: TouchEvent) => {
    if (event.touches.length < 2) return
    cancelTimer()
    if (press) press.moved = true
    handlers.motion()
  }
  surface.addEventListener('pointerdown', down, true)
  surface.addEventListener('pointermove', move, true)
  surface.addEventListener('pointerup', finish, true)
  surface.addEventListener('pointercancel', finish, true)
  surface.addEventListener('mousedown', blockHeldClick, true)
  surface.addEventListener('click', blockHeldClick, true)
  surface.addEventListener('contextmenu', blockContextMenu, true)
  surface.addEventListener('touchstart', startPinch, { capture: true, passive: true })
  return () => {
    cancelTimer()
    surface.removeEventListener('pointerdown', down, true)
    surface.removeEventListener('pointermove', move, true)
    surface.removeEventListener('pointerup', finish, true)
    surface.removeEventListener('pointercancel', finish, true)
    surface.removeEventListener('mousedown', blockHeldClick, true)
    surface.removeEventListener('click', blockHeldClick, true)
    surface.removeEventListener('contextmenu', blockContextMenu, true)
    surface.removeEventListener('touchstart', startPinch, true)
  }
}
