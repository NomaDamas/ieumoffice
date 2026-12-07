export const markdownPairs = { '[': ']', '(': ')', '*': '*', '`': '`' } as const
type PairKey = keyof typeof markdownPairs

export function isPairKey(key: string): key is PairKey {
  return Object.hasOwn(markdownPairs, key)
}

export interface SourceRange {
  start: number
  end: number
}

export interface SourceEdit extends SourceRange {
  text: string
}

export interface SourcePair {
  open: SourceRange
  close: SourceRange
}

export interface SourceLink {
  open: SourceRange
  separator: SourceRange
  close: SourceRange
  autoClose?: boolean
}

export function moveSourceRange(range: SourceRange, edit: SourceEdit): SourceRange | null {
  if (edit.start >= range.end) return range
  if (edit.end > range.start) return null
  const delta = edit.text.length - (edit.end - edit.start)
  return { start: range.start + delta, end: range.end + delta }
}

export function sourceDiff(before: string, after: string, selection?: SourceRange): SourceEdit {
  if (
    selection &&
    after.startsWith(before.slice(0, selection.start)) &&
    after.endsWith(before.slice(selection.end))
  ) {
    const end = after.length - (before.length - selection.end)
    if (end >= selection.start) return { ...selection, text: after.slice(selection.start, end) }
  }

  let start = 0
  while (start < before.length && start < after.length && before[start] === after[start]) start++
  let end = before.length
  let afterEnd = after.length
  while (end > start && afterEnd > start && before[end - 1] === after[afterEnd - 1]) {
    end--
    afterEnd--
  }
  return { start, end, text: after.slice(start, afterEnd) }
}

export function sourceLineStart(text: string, position: number): number {
  return position === 0 ? 0 : text.lastIndexOf('\n', position - 1) + 1
}

export function isEscapedSource(text: string, position: number): boolean {
  let start = position
  while (text[start - 1] === '\\') start--
  return (position - start) % 2 === 1
}

export function isSourceCode(text: string, position: number): boolean {
  const lineStart = sourceLineStart(text, position)
  if (/^(?: {4}|\t)\S/u.test(text.slice(lineStart, position))) return true
  const firstTick = text.indexOf('`')
  const firstTildeFence = text.indexOf('~~~')
  if ((firstTick < 0 || firstTick >= position) && (firstTildeFence < 0 || firstTildeFence >= position))
    return false
  let fence: { marker: string; length: number } | null = null
  let inline = 0
  let offset = 0
  for (const line of text.slice(0, position).split('\n')) {
    const fenceMatch = /^ {0,3}(`{3,}|~{3,})(.*)$/u.exec(line)
    if (fence !== null) {
      const run = fenceMatch?.[1]
      if (run && run[0] === fence.marker && run.length >= fence.length && fenceMatch?.[2]?.trim() === '') {
        fence = null
      }
    } else if (fenceMatch && inline === 0) {
      const run = fenceMatch[1]!
      fence = { marker: run[0]!, length: run.length }
    } else if (/^(?: {4}|\t)\S/u.test(line)) {
      if (offset + line.length === position) return true
    } else {
      for (const run of line.matchAll(/`+/gu)) {
        if (inline === 0 && isEscapedSource(text, offset + run.index)) continue
        if (inline === 0) inline = run[0].length
        else if (inline === run[0].length) inline = 0
      }
      if (line.trim() === '') inline = 0
    }
    offset += line.length + 1
  }
  return fence !== null || inline !== 0
}

interface SourceLabel extends SourceRange {
  image: boolean
}

function* sourceLabels(text: string, start: number, end: number): Generator<SourceLabel> {
  const opening: number[] = []
  for (let position = start; position < end; position++) {
    const char = text[position]
    if (char === '\n') opening.length = 0
    if ((char !== '[' && char !== ']') || isEscapedSource(text, position)) continue
    if (char === '[') opening.push(position)
    else {
      const label = opening.pop()
      if (label !== undefined) {
        yield {
          start: label,
          end: position + 1,
          image: text[label - 1] === '!' && !isEscapedSource(text, label - 1),
        }
      }
    }
  }
}

export function precedingSourceLabel(text: string, position: number): SourceLabel | undefined {
  if (text[position - 1] !== ']') return
  for (const label of sourceLabels(text, sourceLineStart(text, position), position)) {
    if (label.end === position) return label
  }
}

function sourceLinkEnd(text: string, destination: number, limit: number): number | null {
  let depth = 0
  let angle = text[destination] === '<'
  let titleDelimiter: string | null = null
  for (let end = destination; end < limit; end++) {
    if (isEscapedSource(text, end)) continue
    if (titleDelimiter !== null) {
      if (text[end] === titleDelimiter) titleDelimiter = null
    } else if (angle) {
      if (text[end] === '>') angle = false
    } else if (
      end > destination &&
      depth === 0 &&
      /\s/u.test(text[end - 1]!) &&
      (text[end] === '"' || text[end] === "'")
    )
      titleDelimiter = text[end]!
    else if (text[end] === '(') depth++
    else if (text[end] === ')') {
      if (depth === 0) return end
      depth--
    }
  }
  return null
}

export function findSourceLink(text: string, range: SourceRange): SourceLink | 'preserve' | null {
  const lineStart = sourceLineStart(text, range.start)
  const nextLine = text.indexOf('\n', range.end)
  const limit = nextLine === -1 ? text.length : nextLine
  let preserve = false
  for (const label of sourceLabels(text, lineStart, limit)) {
    const start = label.image ? label.start - 1 : label.start
    if (start > range.end || text[label.end] !== '(') continue
    const destination = label.end + 1
    const end = sourceLinkEnd(text, destination, limit)
    if (end === null || range.start >= end + 1 || (range.start !== range.end && range.end <= start))
      continue
    if (isSourceCode(text, label.start)) continue
    if (label.image || range.start < start || range.end > end + 1) {
      preserve = true
      continue
    }
    return {
      open: { start: label.start, end: label.start + 1 },
      separator: { start: label.end - 1, end: destination },
      close: { start: end, end: end + 1 },
    }
  }
  return preserve ? 'preserve' : null
}

export function sourceDestinationRange(text: string, link: SourceLink): SourceRange {
  const { separator, close } = link
  const token = /^\s*(<[^>]*>|(?:\\.|[^\s])+)/u.exec(text.slice(separator.end, close.start))
  if (!token) return { start: separator.end, end: separator.end }
  const end = separator.end + token[0].length
  return { start: end - token[1]!.length, end }
}

export function escapeSourceLabel(label: string): string {
  return label.replace(/[\\[\]]/gu, '\\$&')
}

export function escapeSourceDestination(url: string): string {
  return url
    .replace(/[\\()]/gu, '\\$&')
    .replace(/</gu, '%3C')
    .replace(/>/gu, '%3E')
}
