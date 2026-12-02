import { useEffect, useMemo, useRef, useState } from 'react'
import 'mind-elixir/style.css'
import '../../../../../mindmap/src/renderer/map.css'
import { openExternalUrl } from '@genoffice/mobile-bridge/home'
import {
  MapController,
  type MapHost,
  type MapNotice,
  type MapStrings,
} from '../../../../../mindmap/src/renderer/map/controller'
import { openableLink } from '../../../../../mindmap/src/shared/links'
import { useFloatingReporter } from '../../ds'
import { useMobileLocale } from '../../i18n'
import type { MindmapDocumentController } from './document'
import { buildMapStrings } from './strings'

export interface MindmapCanvasProps {
  readonly doc: MindmapDocumentController
  readonly activeSheetKey: string
  readonly editable: boolean
  readonly onCanvasTap?: () => void
}

interface SheetCanvasProps {
  readonly doc: MindmapDocumentController
  readonly sheetKey: string
  readonly active: boolean
  readonly editable: boolean
  readonly strings: MapStrings
  readonly onNotice: (notice: MapNotice) => void
  readonly onOpenLink: (url: string) => void
  readonly onTapBlank: () => void
  readonly onZoomGesture: () => void
}

function SheetCanvas({
  doc,
  sheetKey,
  active,
  editable,
  strings,
  onNotice,
  onOpenLink,
  onTapBlank,
  onZoomGesture,
}: SheetCanvasProps) {
  const hostElRef = useRef<HTMLDivElement | null>(null)
  const controllerRef = useRef<MapController | null>(null)
  const editableRef = useRef(editable)
  const callbacksRef = useRef({ onNotice, onOpenLink, onTapBlank, onZoomGesture })
  editableRef.current = editable
  callbacksRef.current = { onNotice, onOpenLink, onTapBlank, onZoomGesture }

  // Mount once per sheet key so per-sheet history and zoom survive sheet switches.
  useEffect(() => {
    const el = hostElRef.current
    if (!el) return
    const host: MapHost = {
      confirmDelete: (count) => doc.confirmHiddenDelete(count),
      openLink: (url) => callbacksRef.current.onOpenLink(url),
      onRequest: (kind, topicId) => doc.requestTopicSheet(kind, topicId, !editableRef.current),
      onStateChange: () => doc.notifyMapState(),
      onNotice: (notice) => callbacksRef.current.onNotice(notice),
    }
    const controller = new MapController({
      el,
      session: doc.session,
      sheetKey,
      strings,
      host,
      editable: editableRef.current,
      contextMenu: false,
      topicResize: false,
      multiSelect: false,
    })
    controllerRef.current = controller
    doc.registerController(sheetKey, controller)
    const onScale = () => callbacksRef.current.onZoomGesture()
    controller.mind.bus.addListener('scale', onScale)
    return () => {
      controller.mind.bus.removeListener('scale', onScale)
      doc.unregisterController(sheetKey, controller)
      controller.destroy()
      controllerRef.current = null
    }
    // Intentionally keyed only by doc and sheetKey; editable/strings sync in effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, sheetKey])

  useEffect(() => {
    controllerRef.current?.setEditable(editable)
  }, [editable])

  useEffect(() => {
    controllerRef.current?.setStrings(strings)
  }, [strings])

  useEffect(() => {
    if (active) controllerRef.current?.onShown()
  }, [active])

  // Detect single tap on blank canvas to toggle floating tools in view mode (or controls in present).
  useEffect(() => {
    const el = hostElRef.current
    if (!el) return
    let startX = 0
    let startY = 0
    let moved = false
    const activePointers = new Set<number>()

    const onDown = (e: PointerEvent) => {
      activePointers.add(e.pointerId)
      if (activePointers.size >= 2) {
        callbacksRef.current.onZoomGesture()
        moved = true
        return
      }
      startX = e.clientX
      startY = e.clientY
      moved = false
    }
    const onMove = (e: PointerEvent) => {
      if (Math.hypot(e.clientX - startX, e.clientY - startY) > 10) moved = true
    }
    const onUp = (e: PointerEvent) => {
      activePointers.delete(e.pointerId)
      if (moved || activePointers.size > 0) return
      const target = e.target instanceof Element ? e.target : null
      if (!target) return
      if (target.closest('me-tpc, me-epd, .svg-label, .mm-chip-link, .mm-chip-note, #input-box')) {
        return
      }
      callbacksRef.current.onTapBlank()
    }
    const onCancel = (e: PointerEvent) => {
      activePointers.delete(e.pointerId)
      moved = true
    }

    el.addEventListener('pointerdown', onDown, true)
    el.addEventListener('pointermove', onMove, true)
    el.addEventListener('pointerup', onUp, true)
    el.addEventListener('pointercancel', onCancel, true)
    return () => {
      el.removeEventListener('pointerdown', onDown, true)
      el.removeEventListener('pointermove', onMove, true)
      el.removeEventListener('pointerup', onUp, true)
      el.removeEventListener('pointercancel', onCancel, true)
    }
  }, [])

  return (
    <div
      ref={hostElRef}
      className="mm-card mindmap-sheet-canvas"
      hidden={!active}
      data-sheet-key={sheetKey}
      data-testid={active ? 'mindmap-active-canvas' : undefined}
    />
  )
}

/** Hosts one `MapController` per visited sheet, reusing PC `map.css` and `mind-elixir`. */
export function MindmapCanvas({
  doc,
  activeSheetKey,
  editable,
  onCanvasTap,
}: MindmapCanvasProps) {
  const { t, lang } = useMobileLocale()
  const floating = useFloatingReporter()
  const tabs = doc.session.tabs()
  const [visited, setVisited] = useState<string[]>(() =>
    activeSheetKey ? [activeSheetKey] : tabs[0] ? [tabs[0].key] : [],
  )

  useEffect(() => {
    if (!activeSheetKey) return
    setVisited((prev) => (prev.includes(activeSheetKey) ? prev : [...prev, activeSheetKey]))
  }, [activeSheetKey])

  const liveKeys = new Set(tabs.map((tab) => tab.key))
  const mountedKeys = visited.filter((key) => liveKeys.has(key))
  if (activeSheetKey && liveKeys.has(activeSheetKey) && !mountedKeys.includes(activeSheetKey)) {
    mountedKeys.push(activeSheetKey)
  }

  const strings = useMemo(() => buildMapStrings(t), [t, lang])

  const handleNotice = (notice: MapNotice) => {
    if (notice.code === 'painter-nothing-selected') {
      doc.host.showToast(t('mindmapPainterNothing'))
    } else if (notice.code === 'painter-wrong-kind') {
      const key =
        notice.held === 'topic'
          ? 'mindmapPainterTopicOnly'
          : notice.held === 'relationship'
            ? 'mindmapPainterRelationshipOnly'
            : notice.held === 'summary'
              ? 'mindmapPainterSummaryOnly'
              : 'mindmapPainterBoundaryOnly'
      doc.host.showToast(t(key))
    } else if (notice.code === 'boundary-refused') {
      if (notice.reason === 'same-parent' || notice.reason === 'root') {
        doc.host.showToast(t('mindmapBoundarySameParent'))
      } else if (notice.reason === 'same-side') {
        doc.host.showToast(t('mindmapBoundarySameSide'))
      }
    }
  }

  const handleOpenLink = (url: string) => {
    const safe = openableLink(url)
    if (!safe) {
      doc.host.showToast(t('mindmapLinkNotOpened'))
      return
    }
    void openExternalUrl(doc.host.client, safe).catch(() => {
      doc.host.showToast(t('mindmapLinkNotOpened'))
    })
  }

  const handleTapBlank = () => {
    if (!editable) floating.tapBlank()
    onCanvasTap?.()
  }

  const handleZoomGesture = () => {
    floating.zooming()
  }

  return (
    <div className="mindmap-canvas-wrap" data-testid="mindmap-canvas-wrap">
      {mountedKeys.map((key) => (
        <SheetCanvas
          key={key}
          doc={doc}
          sheetKey={key}
          active={key === activeSheetKey}
          editable={editable}
          strings={strings}
          onNotice={handleNotice}
          onOpenLink={handleOpenLink}
          onTapBlank={handleTapBlank}
          onZoomGesture={handleZoomGesture}
        />
      ))}
    </div>
  )
}
