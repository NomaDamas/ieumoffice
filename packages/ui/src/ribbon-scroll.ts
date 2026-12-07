const RIBBON_SCROLL_SELECTOR =
  '.ribbon-tabs, .ribbon-body, .ribbon[data-ribbon-body], .hwp-topbar-row, #menu-bar, #icon-toolbar, #format-toolbar'

const installedDocs = new WeakSet<Document>()

export function installRibbonHorizontalScroll(doc: Document | undefined = globalThis.document): () => void {
  if (!doc || installedDocs.has(doc)) return () => {}
  installedDocs.add(doc)
  const onWheel = (event: WheelEvent): void => {
    if (event.ctrlKey || event.metaKey) return
    const target = event.target as { closest?: (selector: string) => Element | null } | null
    if (!target || typeof target.closest !== 'function') return
    const scroller = target.closest(RIBBON_SCROLL_SELECTOR) as HTMLElement | null
    if (!scroller) return
    if (scroller.scrollWidth <= scroller.clientWidth + 1) return
    const delta = Math.abs(event.deltaY) > Math.abs(event.deltaX) ? event.deltaY : event.deltaX
    if (delta === 0) return
    const next = Math.max(0, Math.min(scroller.scrollWidth - scroller.clientWidth, scroller.scrollLeft + delta))
    if (next === scroller.scrollLeft) return
    scroller.scrollLeft = next
    event.preventDefault()
  }
  doc.addEventListener('wheel', onWheel, { passive: false })
  return () => {
    doc.removeEventListener('wheel', onWheel)
    installedDocs.delete(doc)
  }
}
