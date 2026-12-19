import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  type ClipboardEvent,
  type KeyboardEvent,
} from 'react'
import { useI18n } from '../i18n/locale'
import { webHref } from '../editor/markdownLinkHref'
import {
  escapeSourceDestination,
  escapeSourceLabel,
  findSourceLink,
  isEscapedSource,
  isPairKey,
  isSourceCode,
  markdownPairs,
  moveSourceRange,
  precedingSourceLabel,
  sourceDestinationRange,
  sourceDiff,
  sourceLineStart,
  type SourceEdit,
  type SourceLink,
  type SourcePair,
  type SourceRange,
} from '../editor/markdownSourceSyntax'

export interface SourcePaneHandle {
  /** caret (or selection start) offset and current textarea value */
  cursorInfo(): { offset: number; text: string } | null
}

interface Props {
  value: string
  onChange: (value: string) => void
  onFocusChange: () => void
}

function selectionOf(textarea: HTMLTextAreaElement): SourceRange {
  return { start: textarea.selectionStart, end: textarea.selectionEnd }
}

function within(range: SourceRange, start: number, end: number): boolean {
  return start <= range.start && range.end <= end
}

function pairAt(
  textarea: HTMLTextAreaElement,
  position: number,
  opening: string,
  closing: string,
): SourcePair {
  return {
    open: { start: position, end: position + opening.length },
    close: { start: textarea.selectionEnd, end: textarea.selectionEnd + closing.length },
  }
}

export const SourcePane = forwardRef<SourcePaneHandle, Props>(function SourcePane(
  { value, onChange, onFocusChange },
  ref,
) {
  const { t } = useI18n()
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const pairs = useRef<SourcePair[]>([])
  const link = useRef<SourceLink | null>(null)
  const lastValue = useRef(value)
  const inputSelection = useRef<SourceRange | undefined>(undefined)
  const programmatic = useRef(false)
  const composing = useRef(false)

  useEffect(() => {
    textareaRef.current?.focus()
  }, [])

  useLayoutEffect(() => {
    if (textareaRef.current?.value === lastValue.current) return
    lastValue.current = textareaRef.current?.value ?? value
    pairs.current = []
    link.current = null
  }, [value])

  useLayoutEffect(() => {
    const element = textareaRef.current
    if (!element) return
    const beforeInput = (event: InputEvent) => {
      if (pairs.current.length === 0 && link.current === null) return
      const range = selectionOf(element)
      if (range.start === range.end) {
        if (event.inputType === 'deleteContentBackward') range.start = Math.max(0, range.start - 1)
        if (event.inputType === 'deleteContentForward')
          range.end = Math.min(element.value.length, range.end + 1)
      }
      inputSelection.current = range
    }
    element.addEventListener('beforeinput', beforeInput)
    return () => element.removeEventListener('beforeinput', beforeInput)
  }, [])

  function noteEdit(edit: SourceEdit) {
    pairs.current = pairs.current.flatMap((pair) => {
      const open = moveSourceRange(pair.open, edit)
      const close = moveSourceRange(pair.close, edit)
      return open && close ? [{ open, close }] : []
    })
    if (link.current) {
      const open = moveSourceRange(link.current.open, edit)
      const separator = moveSourceRange(link.current.separator, edit)
      const close = moveSourceRange(link.current.close, edit)
      link.current = open && separator && close ? { ...link.current, open, separator, close } : null
    }
  }

  function replace(element: HTMLTextAreaElement, edit: SourceEdit, selection: SourceRange) {
    const next = element.value.slice(0, edit.start) + edit.text + element.value.slice(edit.end)
    element.focus()
    element.setSelectionRange(edit.start, edit.end)
    programmatic.current = true
    try {
      const command = edit.text === '' ? 'delete' : 'insertText'
      element.ownerDocument.execCommand?.(command, false, edit.text)
      if (element.value !== next) element.setRangeText(edit.text, edit.start, edit.end)
    } finally {
      programmatic.current = false
      inputSelection.current = undefined
    }
    noteEdit(edit)
    lastValue.current = element.value
    element.setSelectionRange(selection.start, selection.end)
    onChange(element.value)
  }

  function insertPair(
    element: HTMLTextAreaElement,
    range: SourceRange,
    opening: string,
    closing: string,
  ) {
    const text = element.value.slice(range.start, range.end)
    replace(
      element,
      { ...range, text: opening + text + closing },
      { start: range.start + opening.length, end: range.end + opening.length },
    )
    pairs.current.push(pairAt(element, range.start, opening, closing))
  }

  function insertLink(element: HTMLTextAreaElement, range: SourceRange, url = '') {
    const label = escapeSourceLabel(element.value.slice(range.start, range.end))
    const separator = range.start + 1 + label.length
    const destination = separator + 2
    const close = destination + url.length
    const caret = url ? close + 1 : label ? destination : range.start + 1
    replace(element, { ...range, text: `[${label}](${url})` }, { start: caret, end: caret })
    if (!url) {
      link.current = {
        open: { start: range.start, end: range.start + 1 },
        separator: { start: separator, end: destination },
        close: { start: close, end: close + 1 },
        autoClose: true,
      }
    }
  }

  function focusLinkDestination(element: HTMLTextAreaElement, range: SourceRange) {
    const existing = findSourceLink(element.value, range)
    if (existing === 'preserve') return
    if (existing) {
      link.current = existing
      element.focus()
      const destination = sourceDestinationRange(element.value, existing)
      element.setSelectionRange(destination.start, destination.end)
      return
    }
    insertLink(element, range)
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (
      composing.current ||
      event.nativeEvent.isComposing ||
      event.keyCode === 229 ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey
    )
      return
    const element = event.currentTarget
    const text = element.value
    const range = selectionOf(element)
    const pos = range.start
    const empty = pos === range.end
    const key = event.key
    const activeLink = link.current

    if (key === 'Tab') {
      if (!activeLink) return
      const inLabel = within(range, activeLink.open.end, activeLink.separator.start)
      const inDestination = within(range, activeLink.separator.end, activeLink.close.start)
      if ((!inLabel && !inDestination) || (inLabel && event.shiftKey)) return
      event.preventDefault()
      if (inLabel) element.setSelectionRange(activeLink.separator.end, activeLink.close.start)
      else if (event.shiftKey) element.setSelectionRange(activeLink.open.end, activeLink.separator.start)
      else {
        element.setSelectionRange(activeLink.close.end, activeLink.close.end)
        link.current = null
      }
      return
    }

    if (!isPairKey(key) && key !== ')' && key !== ']' && key !== 'Backspace' && key !== ' ') return
    const closing = empty
      ? pairs.current.findLast((pair) => pair.close.start <= pos && pos < pair.close.end && text[pos] === key)
      : undefined
    const emptyPair = empty
      ? pairs.current.findLast((pair) => pair.open.end === pos && pair.close.start === pos)
      : undefined

    if (key === 'Backspace' && emptyPair) {
      event.preventDefault()
      replace(
        element,
        { start: emptyPair.open.start, end: emptyPair.close.end, text: '' },
        { start: emptyPair.open.start, end: emptyPair.open.start },
      )
      return
    }
    if (isEscapedSource(text, pos)) return
    if (
      emptyPair &&
      ((key === '*' && text[emptyPair.open.start] === '*') || (key === '`' && text[emptyPair.open.start] === '`'))
    ) {
      const opening = text.slice(emptyPair.open.start, pos)
      const linePrefix = text.slice(sourceLineStart(text, emptyPair.open.start), emptyPair.open.start)
      const isFence = key === '`' && opening.length === 2 && /^ {0,3}$/u.test(linePrefix)
      if (opening.length < 2 || isFence) {
        event.preventDefault()
        const next = opening + key
        const edit = { start: emptyPair.open.start, end: emptyPair.close.end }
        if (isFence) replace(element, { ...edit, text: next }, { start: edit.start + 3, end: edit.start + 3 })
        else {
          replace(
            element,
            { ...edit, text: next + next },
            { start: edit.start + next.length, end: edit.start + next.length },
          )
          pairs.current.push(pairAt(element, edit.start, next, next))
        }
        return
      }
    }
    if (closing || (key === ')' && empty && activeLink?.autoClose && activeLink.close.start === pos)) {
      event.preventDefault()
      element.setSelectionRange(pos + 1, pos + 1)
      if (key === ')' && activeLink?.close.start === pos) link.current = null
      return
    }
    if (key === ' ' && emptyPair && text.slice(emptyPair.open.start, pos) === '*') {
      const before = text.slice(sourceLineStart(text, pos), emptyPair.open.start)
      if (/^[ \t]*$/u.test(before)) {
        event.preventDefault()
        replace(element, { start: pos, end: emptyPair.close.end, text: ' ' }, { start: pos + 1, end: pos + 1 })
      }
      return
    }

    if (!isPairKey(key) || isSourceCode(text, pos)) return
    event.preventDefault()
    if (key === '(' && empty && text[pos] !== '(') {
      const previous = precedingSourceLabel(text, pos)
      if (previous && !previous.image && !findSourceLink(text, range)) {
        const bracket = previous.start
        replace(element, { ...range, text: '()' }, { start: pos + 1, end: pos + 1 })
        link.current = {
          open: { start: bracket, end: bracket + 1 },
          separator: { start: pos - 1, end: pos + 1 },
          close: { start: pos + 1, end: pos + 2 },
          autoClose: true,
        }
        return
      }
    }
    insertPair(element, range, key, markdownPairs[key])
  }

  function onPaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    if (composing.current) return
    const element = event.currentTarget
    const range = selectionOf(element)
    const clipboard = event.clipboardData.getData('text/plain')
    const url = /[\r\n]/u.test(clipboard) ? null : webHref(clipboard.trim())
    if (!url || isSourceCode(element.value, range.start)) return
    const escaped = escapeSourceDestination(url)
    const current = link.current
    if (current?.autoClose && within(range, current.separator.end, current.close.start)) {
      event.preventDefault()
      const end = range.start + escaped.length
      replace(element, { ...range, text: escaped }, { start: end, end })
      return
    }
    if (range.start === range.end || element.value.slice(range.start, range.end).includes('\n')) return
    const existing = findSourceLink(element.value, range)
    if (existing === 'preserve') return
    if (existing) {
      const destination = sourceDestinationRange(element.value, existing)
      const angled = element.value[destination.start] === '<'
      const replacement = angled ? `<${escaped}>` : escaped
      const end = destination.start + replacement.length
      event.preventDefault()
      replace(element, { ...destination, text: replacement }, { start: end, end })
      return
    }
    event.preventDefault()
    insertLink(element, range, escaped)
  }

  useImperativeHandle(ref, () => ({
    cursorInfo: () =>
      textareaRef.current
        ? { offset: textareaRef.current.selectionStart, text: textareaRef.current.value }
        : null,
  }))

  return (
    <div className="source-pane">
      <div className="source-head">
        <span className="source-title">{t('sourceView')}</span>
        <span className="source-hint">{t('sourceViewHint')}</span>
        <button
          type="button"
          className="source-link-btn"
          data-source-link-button=""
          onMouseDown={(event) => {
            if (event.button === 0) event.preventDefault()
          }}
          onClick={() => {
            const element = textareaRef.current
            if (element && !composing.current) focusLinkDestination(element, selectionOf(element))
          }}
        >
          {t('link')}
        </button>
      </div>
      <textarea
        ref={textareaRef}
        className="source-textarea"
        value={value}
        spellCheck={false}
        wrap="off"
        onFocus={onFocusChange}
        onBlur={onFocusChange}
        onCompositionStart={() => {
          composing.current = true
        }}
        onCompositionEnd={() => {
          composing.current = false
        }}
        onKeyDown={onKeyDown}
        onPaste={onPaste}
        onChange={(event) => {
          if (programmatic.current) return
          const element = event.currentTarget
          const { inputType } = event.nativeEvent as InputEvent
          if (inputType === 'historyUndo' || inputType === 'historyRedo') {
            pairs.current = []
            link.current = null
          } else if (pairs.current.length > 0 || link.current !== null) {
            noteEdit(sourceDiff(lastValue.current, element.value, inputSelection.current))
          }
          inputSelection.current = undefined
          lastValue.current = element.value
          onChange(element.value)
        }}
      />
    </div>
  )
})
