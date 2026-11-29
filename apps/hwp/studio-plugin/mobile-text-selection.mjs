const compare = (a, b) =>
  a.sectionIndex - b.sectionIndex ||
  a.paragraphIndex - b.paragraphIndex ||
  a.charOffset - b.charOffset

function bodyPosition(pos) {
  if (
    !pos ||
    pos.isTextBox ||
    pos.cellPath?.length ||
    Number.isInteger(pos.parentParaIndex) ||
    Number.isInteger(pos.cellIndex) ||
    ![pos.sectionIndex, pos.paragraphIndex, pos.charOffset].every(Number.isSafeInteger)
  ) {
    return null
  }
  const { sectionIndex, paragraphIndex, charOffset } = pos
  return { sectionIndex, paragraphIndex, charOffset }
}

function hitBody(input, x, y) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null
  const point = input.pagePointFromClientPoint(x, y)
  if (!point) return null
  const { pageIdx, pageX, pageY } = point
  const position = bodyPosition(input.wasm.hitTest(pageIdx, pageX, pageY))
  return position && { point, position }
}

/** Inverse of Studio's page hit test, in the iframe viewport's CSS pixels. */
export function mobileClientRect(input, rect) {
  const content = input.container.querySelector('#scroll-content')
  if (!content || !rect) return null
  const origin = content.getBoundingClientRect()
  const zoom = input.viewportManager.getZoom()
  const left = input.virtualScroll.getPageLeftResolved(rect.pageIndex, content.clientWidth)
  const top = input.virtualScroll.getPageOffset(rect.pageIndex)
  return {
    x: origin.left + left + rect.x * zoom,
    y: origin.top + top + rect.y * zoom,
    width: (rect.width ?? 0) * zoom,
    height: rect.height * zoom,
  }
}

function selectionRects(input, start, end) {
  if (start.sectionIndex !== end.sectionIndex) return []
  return input.wasm.getSelectionRects(
    start.sectionIndex,
    start.paragraphIndex,
    start.charOffset,
    end.paragraphIndex,
    end.charOffset,
  )
}

function cursorRect(input, { sectionIndex, paragraphIndex, charOffset }) {
  return input.wasm.getCursorRect(sectionIndex, paragraphIndex, charOffset)
}

function textOfRange(wasm, start, end) {
  const lines = []
  for (let section = start.sectionIndex; section <= end.sectionIndex; section += 1) {
    const first = section === start.sectionIndex ? start.paragraphIndex : 0
    const last =
      section === end.sectionIndex ? end.paragraphIndex : wasm.getParagraphCount(section) - 1
    for (let para = first; para <= last; para += 1) {
      const from = section === start.sectionIndex && para === first ? start.charOffset : 0
      const to =
        section === end.sectionIndex && para === last
          ? end.charOffset
          : wasm.getParagraphLength(section, para)
      lines.push(to > from ? wasm.getTextRange(section, para, from, to - from) : '')
    }
  }
  return lines.join('\n')
}

export function createMobileTextSelection(wordAt) {
  let current = null
  let version = 0

  function remember(input, page) {
    const ordered = input.cursor.getSelectionOrdered()
    const start = bodyPosition(ordered?.start)
    const end = bodyPosition(ordered?.end)
    current =
      start && end && compare(start, end) < 0
        ? { start, end, page, version: ++version, generation: input.wasm.documentGeneration }
        : null
  }

  function layout(input) {
    const { start, end, page, version } = current
    const boxes = page === null ? [] : selectionRects(input, start, end)
    const first = mobileClientRect(input, boxes[0] ?? cursorRect(input, start))
    const lastBox = boxes.at(-1)
    const last = mobileClientRect(input, lastBox ?? cursorRect(input, end))
    if (!first || !last) return null
    return {
      version,
      adjustable: page !== null,
      start: { x: first.x, top: first.y, bottom: first.y + first.height },
      end: { x: last.x + last.width, top: last.y, bottom: last.y + last.height },
    }
  }

  function apply(input, start, end, page, movingStart = false) {
    const { cursor } = input
    cursor.clearSelection()
    cursor.moveTo(movingStart ? end : start)
    cursor.setAnchor()
    cursor.moveTo(movingStart ? start : end)
    cursor.resetPreferredX()
    input.updateCaret(true)
    remember(input, page)
    return current && layout(input)
  }

  return function run(services, request) {
    const input = services.getInputHandler?.()
    if (!input || !request) return null
    const mode = input.container.ownerDocument.documentElement.dataset.ieumMobileTextSelection
    if (mode !== 'view' && mode !== 'edit') return null
    const { cursor, wasm } = input
    const ordered = cursor.getSelectionOrdered()
    const start = bodyPosition(ordered?.start)
    const end = bodyPosition(ordered?.end)
    if (
      current &&
      (!start ||
        !end ||
        current.generation !== wasm.documentGeneration ||
        compare(current.start, start) ||
        compare(current.end, end))
    )
      current = null

    if (request.action === 'begin') {
      if (current) {
        cursor.clearSelection()
        input.updateCaret(true)
        current = null
      }
      const hit = hitBody(input, request.x, request.y)
      if (!hit) return null
      const { sectionIndex, paragraphIndex, charOffset } = hit.position
      const length = wasm.getParagraphLength(sectionIndex, paragraphIndex)
      const word =
        length && wordAt(wasm.getTextRange(sectionIndex, paragraphIndex, 0, length), charOffset)
      if (!word) return null
      const first = { ...hit.position, charOffset: word.start }
      const last = { ...hit.position, charOffset: word.end }
      const { pageIdx, pageX, pageY } = hit.point
      const boxes = selectionRects(input, first, last)
      if (
        !boxes.some(
          (r) =>
            r.pageIndex === pageIdx &&
            pageX >= r.x &&
            pageX <= r.x + r.width &&
            pageY >= r.y &&
            pageY <= r.y + r.height,
        )
      ) {
        return null
      }
      if (boxes.some((r) => r.pageIndex !== pageIdx)) return null
      input.exitFootnoteModeForBodyNavigation()
      if (cursor.isInHeaderFooter()) cursor.exitHeaderFooterMode()
      if (cursor.isInCellSelectionMode()) {
        cursor.exitCellSelectionMode()
        input.cellSelectionRenderer?.clear()
      }
      if (cursor.isInPictureObjectSelection()) {
        cursor.exitPictureObjectSelection()
        input.pictureObjectRenderer?.clear()
      }
      if (cursor.isInTableObjectSelection()) {
        cursor.exitTableObjectSelection()
        input.tableObjectRenderer?.clear()
      }
      return apply(input, first, last, pageIdx)
    }
    if (!current) return null
    switch (request.action) {
      case 'layout':
        return layout(input)
      case 'clear':
        cursor.clearSelection()
        input.updateCaret(true)
        current = null
        return null
      case 'move': {
        const hit = hitBody(input, request.x, request.y)
        if (
          !hit ||
          current.page !== hit.point.pageIdx ||
          hit.position.sectionIndex !== current.start.sectionIndex
        )
          return layout(input)
        const movingStart = request.edge === 'start'
        const first = movingStart ? hit.position : current.start
        const last = movingStart ? current.end : hit.position
        if (
          compare(first, last) >= 0 ||
          selectionRects(input, first, last).some((rect) => rect.pageIndex !== current.page)
        )
          return layout(input)
        return apply(input, first, last, current.page, movingStart)
      }
      case 'all':
        input.performSelectAll()
        remember(input, null)
        return current && layout(input)
      case 'text':
        return request.version === current.version
          ? textOfRange(wasm, current.start, current.end)
          : null
      case 'cut':
      case 'paste':
        if (mode !== 'edit' || request.version !== current.version || input.isFormMode())
          return null
        if (request.action === 'cut') {
          input.performDelete()
        } else {
          if (typeof request.text !== 'string' || !request.text) return null
          const view = input.container.ownerDocument.defaultView
          if (!view?.DataTransfer || !view.ClipboardEvent) return null
          const data = new view.DataTransfer()
          data.setData('text/plain', request.text)
          input.active = true
          input.onPaste(new view.ClipboardEvent('paste', { clipboardData: data, cancelable: true }))
        }
        current = null
        return true
      default:
        return null
    }
  }
}
