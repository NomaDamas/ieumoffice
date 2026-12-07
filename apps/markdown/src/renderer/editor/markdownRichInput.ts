import { Extension, type Editor } from '@tiptap/core'
import { closeHistory } from '@tiptap/pm/history'
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'
import { markdownImageFromSource } from './markdownMediaEmbed'
import { makeMarkdownLinkSource } from './markdownRichLinks'
import { markdownLinkHref } from './markdownLinkHref'
import { isPairKey, markdownPairs, precedingSourceLabel } from './markdownSourceSyntax'

interface Pair {
  open: number
  close: number
  left: string
  right: string
}

const pairs = new PluginKey<readonly Pair[]>('markdownRichPairs')
const escapedEnd = /(?:^|[^\\])(?:\\\\)*\\$/

function mappedPairs(tr: Transaction, previous: readonly Pair[]): Pair[] {
  const next: Pair[] = []
  const removed = tr.getMeta(pairs)?.remove
  for (const pair of previous) {
    if (pair === removed) continue
    const open = tr.mapping.mapResult(pair.open, 1)
    const close = tr.mapping.mapResult(pair.close, 1)
    if (
      open.deleted ||
      close.deleted ||
      open.pos + pair.left.length > close.pos ||
      close.pos + pair.right.length > tr.doc.content.size
    )
      continue
    if (tr.doc.textBetween(open.pos, open.pos + pair.left.length) !== pair.left) continue
    if (tr.doc.textBetween(close.pos, close.pos + pair.right.length) !== pair.right) continue
    if (tr.doc.resolve(open.pos).parent !== tr.doc.resolve(close.pos).parent) continue
    next.push({ ...pair, open: open.pos, close: close.pos })
  }
  const added = tr.getMeta(pairs)?.add
  if (added) next.push(added)
  return next
}

function usesLiteralInput(state: EditorState, from: number, to: number): boolean {
  const here = state.doc.resolve(from)
  const code = state.schema.marks.code
  return Boolean(
    here.parent.type.name === 'markdownLinkSource' ||
      here.parent.type.name === 'markdownImageSource' ||
      here.parent.type.spec.code ||
      (code && (code.isInSet(state.storedMarks ?? here.marks()) || state.doc.rangeHasMark(from, to, code))),
  )
}

function destinationAttrs(editor: Editor, value: string) {
  if (!editor.markdown) {
    const href = markdownLinkHref(value)
    return href ? { href } : null
  }
  const paragraph = editor.markdown.parse(`[x](${value})`).content?.[0]
  const first = paragraph?.content?.[0]
  const attrs = first?.marks?.find((mark) => mark.type === 'link')?.attrs
  return paragraph?.content?.length === 1 &&
    first?.text === 'x' &&
    typeof attrs?.href === 'string' &&
    markdownLinkHref(attrs.href)
    ? attrs
    : null
}

function formatPair(editor: Editor, state: EditorState, tr: Transaction, pair: Pair): number | undefined {
  const { left, right } = pair
  const open = tr.mapping.map(pair.open)
  const close = tr.mapping.map(pair.close)
  const content = open + left.length
  const end = close + right.length
  const { doc } = tr
  const { marks } = doc.type.schema
  const value = doc.textBetween(content, close, '', '\uFFFC')
  const mark = left === '*' ? marks.italic : left === '**' ? marks.bold : left === '`' ? marks.code : null
  if (mark && value.trim() && (left === '`' || value.trim() === value)) {
    const after = close - left.length
    tr.delete(close, end).delete(open, content).addMark(open, after, mark.create())
    return after
  }
  if (left !== '(' || !marks.link) return
  const $open = doc.resolve(open)
  let firstText = $open.index()
  while (firstText > 0 && $open.parent.child(firstText - 1).isText) firstText--
  const prefixStart = $open.posAtIndex(firstText)
  const prefix = doc.textBetween(prefixStart, open)
  const label = precedingSourceLabel(prefix, prefix.length)
  if (!label) return
  if (label.image) {
    const start = prefixStart + label.start - 1
    const node = markdownImageFromSource(editor, doc.textBetween(start, end))
    if (!node) return
    tr.replaceWith(start, end, node)
    return start + node.nodeSize
  }
  const attrs = destinationAttrs(editor, value)
  if (!attrs) return
  const start = prefixStart + label.start
  const source = makeMarkdownLinkSource(state, doc.slice(start + 1, open - 1).content, attrs)
  if (source) {
    tr.replaceWith(start, end, source)
    return start + source.nodeSize
  }
  if (label.end - label.start === 2) {
    const emptyLink = doc.type.schema.nodes.emptyMarkdownLink
    if (!emptyLink) return
    tr.replaceWith(start, end, emptyLink.create(attrs, null, doc.resolve(start).marks()))
    return start + 1
  }
  const after = open - 2
  tr.delete(open - 1, end).delete(start, start + 1).addMark(start, after, marks.link.create(attrs))
  return after
}

function commitPair(editor: Editor, view: EditorView, pair: Pair): void {
  const { state } = view
  const end = pair.close + pair.right.length
  const tr = state.tr.setMeta(pairs, { remove: pair })
  const after = formatPair(editor, state, tr, pair)
  tr.setSelection(TextSelection.create(tr.doc, after ?? end))
  if (after !== undefined) closeHistory(tr).setStoredMarks(state.doc.resolve(end).marks())
  view.dispatch(tr)
}

function finishPairs(editor: Editor, state: EditorState, pending: readonly Pair[]): Transaction | undefined {
  const tr = state.tr
  for (const pair of [...pending].sort((a, b) => b.open - a.open)) formatPair(editor, state, tr, pair)
  if (tr.docChanged) {
    if (state.selection.empty) tr.setStoredMarks(state.storedMarks ?? state.selection.$from.marks())
    return closeHistory(tr).setMeta('inputType', 'formatMarkdown')
  }
}

export function finishMarkdownRichInput(editor: Editor): void {
  if (!editor.isEditable || editor.isDestroyed || editor.view.composing) return
  const tr = finishPairs(editor, editor.state, pairs.getState(editor.state) ?? [])
  if (tr) editor.view.dispatch(tr)
}

export const markdownRichInput = Extension.create({
  name: 'markdownRichInput',
  priority: 1100,
  addProseMirrorPlugins() {
    const editor = this.editor
    return [
      new Plugin<readonly Pair[]>({
        key: pairs,
        state: { init: () => [], apply: mappedPairs },
        appendTransaction(transactions, _previous, state) {
          if (!transactions.some((tr) => tr.selectionSet)) return
          const { from, to } = state.selection
          const outside = pairs
            .getState(state)
            ?.filter((pair) => to <= pair.open || from >= pair.close + pair.right.length)
          if (outside?.length) return finishPairs(editor, state, outside)
        },
        props: {
          handleDOMEvents: {
            blur() {
              finishMarkdownRichInput(editor)
              return false
            },
          },
          handleTextInput(view, from, to, text) {
            const { state } = view
            if (!view.editable || view.composing || text.length !== 1 || !(state.selection instanceof TextSelection))
              return false
            const $from = state.doc.resolve(from)
            if (!$from.sameParent(state.doc.resolve(to)) || usesLiteralInput(state, from, to)) return false
            const prefix = $from.parent.textBetween(0, $from.parentOffset, '', '\uFFFC')
            if (escapedEnd.test(prefix)) return false
            const active = pairs.getState(state) ?? []
            const codePair = active.find((p) => p.left === '`' && from > p.open && to <= p.close)
            if (codePair && (text !== '`' || from !== to || from !== codePair.close)) {
              view.dispatch(state.tr.insertText(text, from, to))
              return true
            }
            const pair =
              from === to ? active.find((p) => from >= p.close && from < p.close + p.right.length) : undefined
            if (
              pair?.left === '*' &&
              pair.open + 1 === from &&
              text === ' ' &&
              prefix === '*' &&
              editor.can().toggleBulletList()
            ) {
              return editor
                .chain()
                .deleteRange({ from: pair.open, to: from + 1 })
                .toggleBulletList()
                .run()
            }
            const tr = state.tr
            const startsNestedEmphasis = pair?.left === '**' && from === pair.close && /\s$/.test(prefix)
            if (pair && pair.right[from - pair.close] === text && !startsNestedEmphasis) {
              if (text === '*' && pair.left === '*' && pair.open + 1 === from) {
                tr.insertText('**', from, to).setSelection(TextSelection.create(tr.doc, from + 1))
                view.dispatch(
                  tr.setMeta(pairs, {
                    remove: pair,
                    add: { open: pair.open, close: from + 1, left: '**', right: '**' },
                  }),
                )
              } else if (from + 1 === pair.close + pair.right.length) commitPair(editor, view, pair)
              else view.dispatch(tr.setSelection(TextSelection.create(tr.doc, from + 1)))
              return true
            }
            const right = isPairKey(text) ? markdownPairs[text] : undefined
            if (!right || (from === to && /[\p{L}\p{N}]$/u.test(prefix))) return false
            const selectedPair =
              from < to && text === '*' && active.find((p) => p.left === '*' && p.open === from - 1 && p.close === to)
            if (selectedPair) {
              tr.insertText('*', to, to).insertText('*', from, from)
              tr.setSelection(TextSelection.create(tr.doc, from + 1, to + 1))
              view.dispatch(
                tr.setMeta(pairs, {
                  remove: selectedPair,
                  add: { open: from - 1, close: to + 1, left: '**', right: '**' },
                }),
              )
              return true
            }
            tr.insertText(right, to, to).insertText(text, from, from)
            tr.setSelection(TextSelection.create(tr.doc, from + 1, to + 1))
            view.dispatch(tr.setMeta(pairs, { add: { open: from, close: to + 1, left: text, right } }))
            return true
          },
          handleKeyDown(view, event) {
            if (
              !view.editable ||
              event.key !== 'Backspace' ||
              event.ctrlKey ||
              event.altKey ||
              event.metaKey ||
              event.shiftKey ||
              event.isComposing ||
              view.composing
            )
              return false
            const { state } = view
            const { from, empty } = state.selection
            const pair =
              empty && pairs.getState(state)?.find((p) => p.close === from && p.open + p.left.length === from)
            if (!pair || usesLiteralInput(state, from, from)) return false
            view.dispatch(state.tr.delete(pair.open, from + pair.right.length))
            return true
          },
        },
      }),
    ]
  },
})
