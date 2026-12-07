import Link from '@tiptap/extension-link'
import { Node as TiptapNode, Extension, getMarkRange, type JSONContent, type Editor } from '@tiptap/core'
import { DOMSerializer, type Fragment, type Node as PMNode, type Attrs } from '@tiptap/pm/model'
import { Plugin, PluginKey, TextSelection, type EditorState } from '@tiptap/pm/state'
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view'
import { closeHistory } from '@tiptap/pm/history'
import { escapeSourceDestination, findSourceLink, sourceDestinationRange } from './markdownSourceSyntax'
import { markdownLinkHref, webHref } from './markdownLinkHref'
import { notifyPlainLinkClick } from './linkOpen'

function destination(href: string, title?: string): string {
  const value = /[\s()<>]/u.test(href) ? `<${href.replace(/[<>]/g, '\\$&')}>` : href
  return title ? `${value} "${title.replace(/["\\]/g, '\\$&')}"` : value
}

function markImages(
  content: JSONContent[],
  mark: { type: string; attrs: JSONContent['attrs'] },
): JSONContent[] {
  return content.map((node) => {
    if (node.type === 'image') return { ...node, marks: [...(node.marks ?? []), mark] }
    if (node.content) return { ...node, content: markImages(node.content, mark) }
    return node
  })
}

const EmptyLink = TiptapNode.create({
  name: 'emptyMarkdownLink',
  group: 'inline',
  inline: true,
  atom: true,
  addAttributes: () => ({ href: { default: '' }, title: { default: null } }),
  parseHTML: () => [
    {
      tag: 'span[data-empty-link]',
      getAttrs: (element) => ({
        href: element.getAttribute('data-empty-link'),
        title: element.getAttribute('title'),
      }),
    },
  ],
  renderHTML: ({ node }) => [
    'span',
    {
      'data-empty-link': node.attrs.href,
      title: node.attrs.title ?? node.attrs.href,
    },
    '[]',
  ],
  renderMarkdown: (node) => `[](${destination(node.attrs?.href ?? '', node.attrs?.title)})`,
})

const sourceName = 'markdownLinkSource'

const ImageLink = TiptapNode.create({
  name: 'markdownImageLink',
  group: 'inline',
  inline: true,
  content: 'inline*',
  addAttributes: () => ({ href: { default: '' }, title: { default: null }, suffix: { default: '' } }),
  renderHTML: () => ['span', {}, 0],
  renderMarkdown(node, helpers) {
    const label =
      node.content?.map((child) => ({
        ...child,
        marks: child.marks?.filter((mark) => mark.type !== 'link'),
      })) ?? []
    return `[${helpers.renderChildren(label)}]${node.attrs?.suffix ?? ''}`
  },
})

const MarkdownLink = Link.extend({
  parseMarkdown(token, helpers) {
    if (!markdownLinkHref(token.href ?? '') && typeof token.raw === 'string') {
      return helpers.createNode(sourceName, {}, [{ type: 'text', text: token.raw }])
    }
    const attrs = { href: token.href, title: token.title || null }
    const children = markImages(helpers.parseInline(token.tokens ?? []), { type: 'link', attrs })
    if (children.some((child) => child.type === 'markdownImageSource')) {
      const raw = token.raw ?? ''
      const bounds = sourceBounds(raw)
      const suffix = bounds
        ? raw.slice(bounds.separator.start + 1)
        : raw.endsWith(']')
          ? (raw.match(/\](\[(?:\\.|[^\]\\])*\])$/u)?.[1] ?? '')
          : `(${destination(attrs.href, attrs.title)})`
      const label = helpers.createNode(ImageLink.name, { ...attrs, suffix }, children)
      return helpers.applyMark('link', [label], attrs)
    }
    return children.length
      ? helpers.applyMark('link', children, attrs)
      : helpers.createNode(EmptyLink.name, attrs)
  },
  renderMarkdown(node, helpers) {
    return `[${helpers.renderChildren(node)}](${destination(node.attrs?.href ?? '', node.attrs?.title)})`
  },
}).configure({
  openOnClick: false,
  linkOnPaste: false,
  isAllowedUri: (href) => markdownLinkHref(href) !== null,
})

interface LinkDraft {
  from: number
  to: number
  label: string
  attrs?: Attrs
}

const draftKey = new PluginKey<number | null>('markdownRichLink')

export function makeMarkdownLinkSource(state: EditorState, label: Fragment, attrs: Attrs): PMNode | null {
  const type = state.schema.nodes[sourceName]
  const link = state.schema.marks.link
  const markdown: Editor['markdown'] = draftKey.get(state)?.spec.markdown
  if (!type || !link || !markdown || !markdownLinkHref(attrs.href)) return null
  const mark = link.create(attrs)
  const children: JSONContent[] = []
  label.forEach((node) => children.push(node.mark(mark.addToSet(node.marks)).toJSON()))
  const raw = children.length
    ? markdown.serialize({ type: 'doc', content: [{ type: 'paragraph', content: children }] })
    : `[](${destination(attrs.href, attrs.title)})`
  return type.create(null, state.schema.text(raw))
}

function draftAt(state: EditorState, pos?: number): LinkDraft | null {
  const { selection, doc, schema } = state
  const link = schema.marks.link
  if (!link || (!selection.$from.sameParent(selection.$to) && pos === undefined)) return null
  const at = doc.resolve(pos ?? selection.from)
  if (!at.parent.type.allowsMarkType(link)) return null
  const empty = at.nodeAfter
  if (empty?.type.name === EmptyLink.name && (pos !== undefined || selection.empty)) {
    return {
      from: at.pos,
      to: at.pos + 1,
      label: '',
      attrs: empty.attrs,
    }
  }
  const active =
    at.nodeAfter?.marks.find((mark) => mark.type === link) ?? at.marks().find((mark) => mark.type === link)
  const candidate = active && getMarkRange(at, link, active.attrs)
  const range = candidate && (pos !== undefined || selection.to <= candidate.to) ? candidate : null
  const from = range?.from ?? selection.from
  const to = range?.to ?? selection.to
  if (!doc.resolve(from).parent.inlineContent) return null
  let markable = true
  doc.nodesBetween(from, to, (node) => {
    if (
      node.isInline &&
      (!node.isText || node.marks.some((mark) => mark.type !== link && mark.type.excludes(link)))
    )
      markable = false
  })
  if (!markable || (from === to && at.marks().some((mark) => mark.type !== link && mark.type.excludes(link))))
    return null
  return {
    from,
    to,
    label: doc.textBetween(from, to),
    ...(range ? { attrs: active!.attrs } : {}),
  }
}

const positions = new WeakMap<Element, () => number | undefined>()

function sourceBounds(raw: string) {
  const link = findSourceLink(raw, { start: 0, end: raw.length })
  return link && link !== 'preserve' && link.open.start === 0 && link.close.end === raw.length ? link : null
}

function renderedLink(editor: Editor, raw: string): DocumentFragment | HTMLElement | null {
  if (!editor.markdown || !sourceBounds(raw)) return null
  const paragraph = editor.markdown.parse(raw).content?.[0]
  const children = paragraph?.content
  if (!children?.length || paragraph?.type !== 'paragraph') return null
  const href =
    children[0]?.type === EmptyLink.name
      ? children[0].attrs?.href
      : children[0]?.marks?.find((mark) => mark.type === 'link')?.attrs?.href
  if (typeof href !== 'string' || !markdownLinkHref(href)) return null
  if (!children.every((child) => child.type === EmptyLink.name || child.marks?.some((mark) => mark.type === 'link')))
    return null
  const content = editor.schema.nodeFromJSON(paragraph).content
  return DOMSerializer.fromSchema(editor.schema).serializeFragment(content, {
    document: editor.view.dom.ownerDocument,
  })
}

const LinkSource = TiptapNode.create({
  name: sourceName,
  inline: true,
  group: 'inline',
  content: 'text*',
  marks: '',
  addAttributes: () => ({ originalImageLink: { default: null, rendered: false } }),
  renderHTML({ node }) {
    const editor = this.editor
    if (!editor) return ['span', {}, node.textContent]
    const valid = renderedLink(editor, node.textContent)
    if (!valid) return ['span', {}, node.textContent]
    const span = editor.view.dom.ownerDocument.createElement('span')
    span.append(valid)
    return span
  },
  renderMarkdown: (node) => node.content?.map((child) => child.text ?? '').join('') ?? '',
  addNodeView() {
    return ({ editor, node, view, getPos, decorations }) => {
      const dom = view.dom.ownerDocument.createElement('span')
      dom.dataset.markdownLinkRun = ''
      positions.set(dom, getPos)
      const contentDOM = dom.ownerDocument.createElement('span')
      const preview = dom.ownerDocument.createElement('span')
      preview.contentEditable = 'false'
      dom.append(contentDOM, preview)
      const draw = (current: PMNode, active: boolean) => {
        const rendered = active ? null : renderedLink(editor, current.textContent)
        contentDOM.hidden = Boolean(rendered)
        contentDOM.toggleAttribute('data-markdown-link-source', !rendered)
        preview.hidden = !rendered
        preview.replaceChildren(...(rendered ? [rendered] : []))
      }
      draw(
        node,
        decorations.some((decoration) => decoration.spec.editing),
      )
      return {
        dom,
        contentDOM,
        update(next, nextDecorations) {
          if (next.type !== node.type) return false
          draw(
            next,
            nextDecorations.some((decoration) => decoration.spec.editing),
          )
          return true
        },
        ignoreMutation(mutation) {
          if (mutation.type === 'selection') return false
          return (
            mutation.target === dom ||
            (mutation.target === contentDOM && mutation.type === 'attributes') ||
            preview.contains(mutation.target)
          )
        },
      }
    }
  },
})

function selectSource(editor: Editor, pos: number, start: number, end = start) {
  const tr = editor.state.tr.setMeta(draftKey, pos)
  tr.setSelection(TextSelection.create(tr.doc, pos + 1 + start, pos + 1 + end))
  editor.view.dispatch(tr)
  editor.view.focus()
}

interface LabelCaret {
  text: string
  offset: number
}

function clickCaret(anchor: Element, event: MouseEvent): LabelCaret {
  const dom = anchor.ownerDocument
  const point = dom.caretPositionFromPoint?.(event.clientX, event.clientY)
  const native = dom.getSelection()
  const node = point && anchor.contains(point.offsetNode) ? point.offsetNode : native?.focusNode
  const offset = point && node === point.offsetNode ? point.offset : native?.focusOffset
  const text = anchor.textContent ?? ''
  if (!node || offset === undefined || !anchor.contains(node)) return { text, offset: 0 }
  const range = dom.createRange()
  range.selectNodeContents(anchor)
  range.setEnd(node, offset)
  return { text, offset: range.toString().length }
}

const linkSelector = 'a[href], [data-empty-link]'

function enterRenderedLink(editor: Editor, anchor: Element, caret: LabelCaret): boolean {
  const run = anchor.closest('[data-markdown-link-run]')
  const pos = run
    ? positions.get(run)?.()
    : editor.view.posAtDOM(anchor.parentNode!, Array.from(anchor.parentNode!.childNodes).indexOf(anchor))
  return pos !== undefined && begin(editor, pos, caret)
}

function linkAtBoundary(node: ChildNode | undefined, end: boolean): Element | null {
  if (!(node instanceof Element)) return null
  if (node.matches(linkSelector)) return node
  if (node.matches('[data-markdown-link-run]')) return node.querySelector(linkSelector)
  if (['STRONG', 'EM', 'S', 'U', 'SPAN'].includes(node.tagName)) {
    return linkAtBoundary((end ? node.lastChild : node.firstChild) ?? undefined, end)
  }
  return null
}

function enterNativeLanding(editor: Editor, node: Node, offset: number) {
  const view = editor.view
  if (!view.dom.contains(node)) return
  const element = node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement
  const anchor = element?.closest(linkSelector)
  if (anchor) {
    const range = anchor.ownerDocument.createRange()
    range.selectNodeContents(anchor)
    range.setEnd(node, offset)
    enterRenderedLink(editor, anchor, { text: anchor.textContent ?? '', offset: range.toString().length })
    return
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return
  const previous = linkAtBoundary(node.childNodes[offset - 1], true)
  const next = linkAtBoundary(node.childNodes[offset], false)
  const target = previous ?? next
  if (target)
    enterRenderedLink(editor, target, {
      text: target.textContent ?? '',
      offset: previous ? (target.textContent?.length ?? 0) : 0,
    })
}

function rawLabelCaret(raw: string, start: number, end: number, caret: LabelCaret): number {
  if (!caret.text || end <= start) return caret.offset ? end : start
  let cursor = start
  for (let i = 0; i < caret.text.length; i++) {
    const next = raw.indexOf(caret.text[i]!, cursor)
    if (next < 0 || next >= end) break
    if (i === caret.offset) return next
    cursor = next + 1
  }
  return cursor
}

function begin(editor: Editor, pos?: number, caret?: LabelCaret): boolean {
  const { view, state } = editor
  if (!view.editable || view.composing || !editor.markdown) return false
  const $at = state.doc.resolve(pos ?? state.selection.from)
  const existing =
    $at.parent.type.name === sourceName ? $at.before() : $at.nodeAfter?.type.name === sourceName ? $at.pos : null
  if (existing !== null) {
    const raw = state.doc.nodeAt(existing)!.textContent
    const bounds = sourceBounds(raw)
    const start = bounds?.open.end ?? 0
    const end = bounds?.separator.start ?? start
    if (caret) selectSource(editor, existing, rawLabelCaret(raw, start, end, caret))
    else selectSource(editor, existing, start, end)
    return true
  }
  let wrapper = $at.nodeAfter?.type.name === ImageLink.name ? $at.nodeAfter : null
  let from = $at.pos
  for (let depth = $at.depth; !wrapper && depth > 0; depth--) {
    if ($at.node(depth).type.name === ImageLink.name) {
      wrapper = $at.node(depth)
      from = $at.before(depth)
    }
  }
  const draft = wrapper
    ? { from, to: from + wrapper.nodeSize, label: wrapper.textContent, attrs: wrapper.attrs }
    : draftAt(state, pos)
  if (!draft) return false
  const children: JSONContent[] = []
  state.doc.slice(draft.from, draft.to).content.forEach((child) => children.push(child.toJSON()))
  const markdown = editor.markdown.serialize({ type: 'doc', content: [{ type: 'paragraph', content: children }] })
  const raw = draft.attrs ? markdown : `[${markdown}]()`
  const bounds = sourceBounds(raw)
  const content = state.schema.nodes[sourceName]!.create(
    wrapper ? { originalImageLink: raw } : null,
    state.schema.text(raw),
  )
  const tr = state.tr.replaceWith(draft.from, draft.to, content).setMeta(draftKey, draft.from)
  const labelStart = bounds?.open.end ?? 1
  const labelEnd = bounds?.separator.start ?? labelStart
  const cursor = caret
    ? rawLabelCaret(raw, labelStart, labelEnd, caret)
    : !draft.attrs && draft.label
      ? (bounds?.separator.end ?? labelEnd)
      : labelStart
  tr.setSelection(
    TextSelection.create(tr.doc, draft.from + 1 + cursor, draft.from + 1 + (draft.attrs && !caret ? labelEnd : cursor)),
  )
  if (draft.attrs) tr.setMeta('addToHistory', false).setMeta('preventUpdate', true).setMeta('skipTrailingNode', true)
  else closeHistory(tr).setMeta('inputType', 'insertLink')
  view.dispatch(tr)
  view.focus()
  return true
}

export function editMarkdownLink(editor: Editor): boolean {
  return begin(editor)
}

export function finishMarkdownRichLink(editor: Editor): void {
  const pos = draftKey.getState(editor.state)
  if (pos == null) return
  const { state, view } = editor
  const node = state.doc.nodeAt(pos)
  const tr = state.tr.setMeta(draftKey, null).setMeta('skipTrailingNode', true)
  if (node?.type.name === sourceName && state.selection.$from.parent === node)
    tr.setSelection(TextSelection.create(tr.doc, pos + node.nodeSize))
  view.dispatch(tr)
}

export const MarkdownRichLinks = Extension.create({
  name: 'markdownRichLinks',
  priority: 1100,
  addExtensions: () => [EmptyLink, MarkdownLink, LinkSource, ImageLink],
  addProseMirrorPlugins() {
    const editor = this.editor
    let pendingLanding: (() => void) | undefined
    function followVerticalMove(view: EditorView) {
      const dom = view.dom.ownerDocument
      const before = dom.getSelection()
      const node = before?.focusNode
      const offset = before?.focusOffset
      const settle = () => {
        if (pendingLanding !== settle) return
        pendingLanding = undefined
        if (view.isDestroyed || !view.editable || view.composing || !view.hasFocus()) return
        const after = dom.getSelection()
        if (!after?.isCollapsed || !after.focusNode || (after.focusNode === node && after.focusOffset === offset))
          return
        enterNativeLanding(editor, after.focusNode, after.focusOffset)
      }
      pendingLanding = settle
      dom.defaultView?.requestAnimationFrame(settle)
    }
    return [
      new Plugin<number | null>({
        key: draftKey,
        get markdown() {
          return editor.markdown
        },
        appendTransaction(transactions, previous, state) {
          let pos = draftKey.getState(previous)
          if (pos == null || !editor.markdown) return null
          for (const tr of transactions) pos = tr.mapping.map(pos)
          if (pos === draftKey.getState(state)) return null
          const node = state.doc.nodeAt(pos)
          if (node?.type.name !== sourceName || !node.textContent.includes('![')) return null
          const content = editor.markdown.parse(node.textContent).content
          const label = content?.[0]?.content
          if (content?.length !== 1 || label?.length !== 1 || label[0]?.type !== ImageLink.name) return null
          return state.tr
            .replaceWith(pos, pos + node.nodeSize, state.schema.nodeFromJSON(label[0]))
            .setMeta('addToHistory', node.textContent !== node.attrs.originalImageLink)
            .setMeta('preventUpdate', true)
            .setMeta('skipTrailingNode', true)
        },
        filterTransaction(tr, state) {
          if (tr.docChanged || tr.getMeta(draftKey) !== undefined) pendingLanding = undefined
          if (!tr.docChanged && (draftKey.getState(state) != null || tr.getMeta(draftKey) !== undefined))
            tr.setMeta('skipTrailingNode', true)
          return true
        },
        state: {
          init: () => null,
          apply(tr, current) {
            const next = tr.getMeta(draftKey)
            if (next !== undefined) return next
            const { $from, $to } = tr.selection
            if ($from.parent.type.name === sourceName && $from.sameParent($to)) return $from.before()
            if (current !== null && !tr.docChanged && !tr.selectionSet) return current
            return null
          },
        },
        props: {
          decorations(state) {
            const pos = draftKey.getState(state)
            const node = pos != null ? state.doc.nodeAt(pos) : null
            if (pos == null || node?.type.name !== sourceName) return null
            return DecorationSet.create(state.doc, [
              Decoration.node(pos, pos + node.nodeSize, {}, { editing: true }),
            ])
          },
          handleDOMEvents: {
            beforeinput(_view, event) {
              if (!event.isComposing && event.inputType === 'insertText') pendingLanding?.()
              return false
            },
            pointerdown() {
              pendingLanding = undefined
              return false
            },
            blur(view) {
              pendingLanding = undefined
              if (!view.composing) finishMarkdownRichLink(editor)
              return false
            },
            click(view, event) {
              if (event.button !== 0 || !(event.target instanceof Element)) return false
              if (event.metaKey || event.ctrlKey || !view.editable) return false
              const anchor = event.target.closest('a[href], [data-empty-link]')
              if (!anchor || !view.dom.contains(anchor)) return false
              event.preventDefault()
              notifyPlainLinkClick(view, anchor.getAttribute('href'))
              return enterRenderedLink(editor, anchor, clickCaret(anchor, event))
            },
          },
          handleKeyDown(view, event) {
            if (
              event.key.length === 1 &&
              !event.metaKey &&
              !event.ctrlKey &&
              !event.altKey &&
              !event.isComposing &&
              event.keyCode !== 229
            )
              pendingLanding?.()
            pendingLanding = undefined
            if (
              !view.editable ||
              view.composing ||
              event.isComposing ||
              event.keyCode === 229 ||
              event.ctrlKey ||
              event.metaKey ||
              event.altKey
            )
              return false
            const { selection } = view.state
            const pos = draftKey.getState(view.state)
            if (
              (event.key === 'ArrowUp' || event.key === 'ArrowDown') &&
              !event.shiftKey &&
              selection.empty &&
              view.dom.ownerDocument.getSelection()?.isCollapsed
            ) {
              followVerticalMove(view)
              return false
            }
            if (pos != null && (event.key === 'Tab' || event.key === 'Escape')) {
              const node = view.state.doc.nodeAt(pos)
              if (!node) return false
              const bounds = sourceBounds(node.textContent)
              const offset = selection.from - pos - 1
              if (event.key === 'Tab' && bounds && !event.shiftKey && offset <= bounds.separator.start) {
                const target = sourceDestinationRange(node.textContent, bounds)
                selectSource(editor, pos, target.start, target.end)
              } else if (event.key === 'Tab' && bounds && event.shiftKey && offset >= bounds.separator.end) {
                selectSource(editor, pos, bounds.open.end, bounds.separator.start)
              } else finishMarkdownRichLink(editor)
              return true
            }
            if (
              pos != null ||
              event.shiftKey ||
              !selection.empty ||
              (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')
            )
              return false
            const at = selection.$from
            const next = event.key === 'ArrowRight' ? at.nodeAfter : at.nodeBefore
            if (
              !next ||
              (next.type.name !== sourceName &&
                next.type.name !== EmptyLink.name &&
                !next.marks.some((mark) => mark.type.name === 'link'))
            )
              return false
            const before = event.key === 'ArrowLeft'
            return begin(editor, before ? at.pos - (next.isText ? 1 : next.nodeSize) : at.pos, {
              text: '',
              offset: before ? 1 : 0,
            })
          },
          handlePaste(view, event) {
            pendingLanding = undefined
            const { from, to, $from, $to } = view.state.selection
            if (
              !view.editable ||
              view.composing ||
              !$from.sameParent($to) ||
              !$from.parent.inlineContent ||
              $from.parent.type.spec.code
            )
              return false
            const raw = event.clipboardData?.getData('text/plain') ?? ''
            if ($from.parent.type.name === sourceName) {
              if (!raw || /[\r\n]/u.test(raw)) return false
              view.dispatch(view.state.tr.insertText(raw, from, to).setMeta('inputType', 'insertFromPaste'))
              return true
            }
            const href = webHref(raw)
            const link = view.state.schema.marks.link
            if (from === to || !href || !link) return false
            const source = $from.nodeAfter
            if (source?.type.name === sourceName && to === from + source.nodeSize) {
              const bounds = sourceBounds(source.textContent)
              if (!bounds) return false
              const target = sourceDestinationRange(source.textContent, bounds)
              const replacement =
                source.textContent[target.start] === '<'
                  ? `<${escapeSourceDestination(href)}>`
                  : escapeSourceDestination(href)
              view.dispatch(
                view.state.tr
                  .insertText(replacement, from + 1 + target.start, from + 1 + target.end)
                  .setMeta('inputType', 'insertFromPaste'),
              )
              return true
            }
            const draft = draftAt(view.state)
            if (!draft || !draft.label) return false
            const label = view.state.doc.slice(draft.from, draft.to).content
            const node = makeMarkdownLinkSource(view.state, label, { ...draft.attrs, href })
            if (!node) return false
            const tr = closeHistory(view.state.tr.replaceWith(draft.from, draft.to, node))
            tr.setSelection(TextSelection.create(tr.doc, draft.from + node.nodeSize))
            view.dispatch(tr.setMeta('inputType', 'insertFromPaste'))
            return true
          },
        },
      }),
    ]
  },
})
