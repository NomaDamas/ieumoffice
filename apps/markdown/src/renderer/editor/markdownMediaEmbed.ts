import { Node as TiptapNode, type Editor } from '@tiptap/core'
import { Plugin, PluginKey, Selection, TextSelection } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { t } from '../i18n/locale'
import { findSourceLink } from './markdownSourceSyntax'

const imageName = 'markdownImageSource'
const platforms = {
  instagram: 'Instagram',
  youtube: 'YouTube',
  tiktok: 'TikTok',
  vimeo: 'Vimeo',
} as const

export type MediaTarget = {
  provider: keyof typeof platforms
  embedUrl: string
  permalink: string
}

export function markdownMediaTarget(raw: string): MediaTarget | null {
  if (!/^https:\/\/[a-z.]+\//u.test(raw) || /[\s\\\u0000-\u001f\u007f]/u.test(raw)) return null
  const path = raw.split(/[?#]/u, 1)[0]!
  const instagram = /^https:\/\/(?:www\.)?instagram\.com\/(reel|p)\/([A-Za-z0-9_-]{1,64})\/?$/u.exec(path)
  if (instagram) {
    const permalink = `https://www.instagram.com/${instagram[1]}/${instagram[2]}/`
    return { provider: 'instagram', permalink, embedUrl: `${permalink}embed/` }
  }
  const youtube =
    /^https:\/\/(?:(?:www\.|m\.)?youtube\.com\/(?:shorts|embed)\/|(?:www\.)?youtube-nocookie\.com\/embed\/|youtu\.be\/)([A-Za-z0-9_-]{11})\/?$/u.exec(
      path,
    )?.[1]
  const watch = /^https:\/\/(?:www\.|m\.)?youtube\.com\/watch\/?$/u.test(path)
    ? new URL(raw).searchParams.get('v')
    : null
  const video = youtube ?? watch
  if (video && /^[A-Za-z0-9_-]{11}$/u.test(video)) {
    return {
      provider: 'youtube',
      embedUrl: `https://www.youtube-nocookie.com/embed/${video}`,
      permalink: `https://www.youtube.com/watch?v=${video}`,
    }
  }
  const tiktok =
    /^https:\/\/(?:www\.)?tiktok\.com\/(?:@([A-Za-z0-9._]{1,24})\/video|player\/v1)\/([0-9]{1,20})\/?$/u.exec(
      path,
    )
  if (tiktok) {
    const embedUrl = `https://www.tiktok.com/player/v1/${tiktok[2]}`
    return {
      provider: 'tiktok',
      embedUrl,
      permalink: tiktok[1] ? `https://www.tiktok.com/@${tiktok[1]}/video/${tiktok[2]}` : embedUrl,
    }
  }
  const vimeo =
    /^https:\/\/(?:(?:www\.)?vimeo\.com\/|player\.vimeo\.com\/video\/)([0-9]{1,12})\/?$/u.exec(
      path,
    )?.[1]
  return vimeo
    ? {
        provider: 'vimeo',
        embedUrl: `https://player.vimeo.com/video/${vimeo}`,
        permalink: `https://vimeo.com/${vimeo}`,
      }
    : null
}

export function markdownImageFromSource(editor: Editor, raw: string) {
  if (!editor.markdown || !editor.schema.nodes[imageName] || !raw.startsWith('![') || !raw.endsWith(')'))
    return null
  const link = findSourceLink(raw.slice(1), { start: 0, end: raw.length - 1 })
  if (!link || link === 'preserve' || link.close.end !== raw.length - 1) return null
  const paragraph = editor.markdown.parse(raw).content?.[0]
  const image = paragraph?.content?.[0]
  return paragraph?.content?.length === 1 && image?.type === imageName && image.attrs?.raw === raw
    ? editor.schema.nodeFromJSON(image)
    : null
}

const editing = new PluginKey('markdownMediaSource')

export const MarkdownMediaEmbed = TiptapNode.create({
  name: imageName,
  priority: 1150,
  inline: true,
  group: 'inline',
  content: 'text*',
  marks: 'link',
  addAttributes: () => ({
    raw: { default: '' },
    href: { default: '' },
    alt: { default: '' },
    title: { default: null },
  }),
  renderMarkdown: (node) => node.content?.map((child) => child.text ?? '').join('') ?? '',
  renderText: ({ node }) => node.textContent,
  renderHTML: () => ['span', {}, 0],
  addNodeView() {
    return ({ editor, view, node, getPos, decorations }) => {
      const doc = view.dom.ownerDocument
      const dom = doc.createElement('span')
      dom.className = 'md-media-embed-host'
      const contentDOM = doc.createElement('span')
      const preview = doc.createElement('span')
      preview.contentEditable = 'false'
      dom.append(contentDOM, preview)
      let displayed: MediaTarget | null = null
      let current = node
      let lastRaw: string | undefined
      let lastActive: boolean | undefined

      const draw = (active: boolean) => {
        active = active && view.editable
        const raw = current.textContent
        if (lastRaw === raw && lastActive === active) return
        const initial = lastRaw === undefined
        lastRaw = raw
        lastActive = active
        const attrs =
          raw === current.attrs.raw
            ? current.attrs
            : !active || initial
              ? markdownImageFromSource(editor, raw)?.attrs
              : null
        const next = active && !initial ? displayed : attrs && markdownMediaTarget(attrs.href)
        const showSource = active || !next
        contentDOM.hidden = !showSource
        contentDOM.toggleAttribute('data-markdown-embed-source', showSource)
        contentDOM.style.display = active && next ? 'block' : ''
        preview.hidden = !next
        const samePlayer = displayed?.embedUrl === next?.embedUrl
        displayed = next ?? null
        if (samePlayer) {
          if (next && attrs && !active) {
            const frame = preview.querySelector('iframe')
            if (frame) {
              frame.title =
                attrs.alt ||
                attrs.title ||
                t('mediaEmbedTitle', { provider: platforms[next.provider] })
            }
            const open = preview.querySelector('a')
            if (open) open.href = next.permalink
          }
          return
        }
        preview.replaceChildren()
        if (!next) return
        const target = next
        const platform = platforms[target.provider]
        preview.className = 'md-media-embed'
        const frame = doc.createElement('iframe')
        frame.className = 'md-media-embed-frame'
        if (target.provider === 'youtube' || target.provider === 'vimeo') {
          frame.style.aspectRatio = '16 / 9'
          frame.style.minHeight = '200px'
        } else {
          frame.style.height = 'clamp(360px, 68vh, 720px)'
        }
        frame.title = attrs?.alt || attrs?.title || t('mediaEmbedTitle', { provider: platform })
        frame.loading = 'lazy'
        frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-presentation')
        frame.referrerPolicy = 'strict-origin-when-cross-origin'
        frame.allow = 'fullscreen; encrypted-media; picture-in-picture'
        frame.allowFullscreen = true
        frame.src = target.embedUrl

        const actions = doc.createElement('span')
        actions.className = 'md-media-embed-actions'
        const open = doc.createElement('a')
        open.href = target.permalink
        open.target = '_blank'
        open.rel = 'noopener noreferrer'
        open.className = 'md-media-embed-open'
        open.textContent = t('mediaEmbedOpen', { provider: platform })
        open.addEventListener('click', (event) => {
          event.preventDefault()
          if (displayed) window.open(displayed.permalink, '_blank')
        })
        actions.append(open)
        if (editor.options.editable && view.editable) {
          const edit = doc.createElement('button')
          edit.type = 'button'
          edit.dataset.markdownEmbedEdit = ''
          edit.className = 'md-media-embed-edit'
          edit.textContent = t('mediaEmbedEditSource')
          edit.addEventListener('mousedown', (event) => event.preventDefault())
          edit.addEventListener('click', () => {
            const pos = getPos()
            if (pos === undefined || !view.editable) return
            view.dispatch(
              view.state.tr.setSelection(
                TextSelection.create(view.state.doc, pos + 1, pos + 1 + current.content.size),
              ),
            )
            view.focus()
          })
          actions.append(edit)
        }
        preview.append(frame, actions)
      }

      draw(decorations.some((d) => d.spec.editing))
      return {
        dom,
        contentDOM,
        update(next, decs) {
          if (current.type !== next.type) return false
          current = next
          draw(decs.some((d) => d.spec.editing))
          return true
        },
        stopEvent: (event) => preview.contains(event.target as Node),
        ignoreMutation: (m) =>
          m.type !== 'selection' &&
          (preview.contains(m.target) || (m.target === contentDOM && m.type === 'attributes')),
      }
    }
  },
  addProseMirrorPlugins() {
    const editor = this.editor
    return [
      new Plugin({
        key: editing,
        props: {
          decorations(state) {
            const { $from, $to } = state.selection
            if (!editor.options.editable || $from.parent.type.name !== imageName || !$from.sameParent($to))
              return null
            const pos = $from.before()
            return DecorationSet.create(state.doc, [
              Decoration.node(pos, pos + $from.parent.nodeSize, {}, { editing: true }),
            ])
          },
          handleDOMEvents: {
            blur(view) {
              const { $from } = view.state.selection
              if (view.editable && !view.composing && $from.parent.type.name === imageName) {
                view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, $from.after())))
              }
              return false
            },
          },
          handleClick(view, pos, event) {
            if (
              !view.editable ||
              view.composing ||
              event.button !== 0 ||
              event.shiftKey ||
              event.metaKey ||
              event.ctrlKey ||
              event.altKey
            )
              return false
            if (view.state.selection.$head.parent.type.name !== imageName) return false
            if ((event.target as Element | null)?.closest?.('a,button,[contenteditable="false"]'))
              return false
            const destination = view.state.doc.resolve(pos)
            if (!destination.parent.isTextblock) return false
            view.dispatch(
              view.state.tr.setSelection(TextSelection.create(view.state.doc, pos)).setMeta('pointer', true),
            )
            return true
          },
          handleKeyDown(view, event) {
            if (
              !view.editable ||
              view.composing ||
              event.isComposing ||
              event.altKey ||
              event.ctrlKey ||
              event.metaKey ||
              event.shiftKey
            )
              return false
            if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return false
            const { state } = view
            const { $head, empty } = state.selection
            if (!empty || !$head.depth) return false
            const down = event.key === 'ArrowDown'
            const direction = down ? 1 : -1
            const inside = $head.parent.type.name === imageName
            const blockDepth = $head.depth - (inside ? 1 : 0)
            if (!blockDepth || !$head.node(blockDepth).isTextblock) return false
            const adjacent = down ? $head.nodeAfter : $head.nodeBefore
            let position: number
            if (!inside && adjacent?.type.name === imageName) {
              position = $head.pos + direction
            } else {
              const edge = down ? $head.after(blockDepth) : $head.before(blockDepth)
              const boundary = state.doc.resolve(edge)
              const sibling = down ? boundary.nodeAfter : boundary.nodeBefore
              const neighbor = down ? sibling?.firstChild : sibling?.lastChild
              if (!inside && (!sibling?.isTextblock || neighbor?.type.name !== imageName)) return false
              if (
                !inside &&
                $head.parentOffset !== (down ? $head.parent.content.size : 0) &&
                !view.endOfTextblock(down ? 'down' : 'up')
              )
                return false
              if (sibling?.isTextblock && neighbor?.type.name === imageName)
                position = edge + 2 * direction
              else {
                const next = Selection.findFrom(boundary, direction, true)
                position = next?.head ?? (down ? $head.after() : $head.before())
              }
            }
            view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, position)).scrollIntoView())
            return true
          },
          handlePaste(view, event) {
            const { selection, schema } = view.state
            const { $from, $to } = selection
            const code = schema.marks.code
            if (
              !view.editable ||
              view.composing ||
              !$from.sameParent($to) ||
              !$from.parent.inlineContent ||
              $from.parent.type.spec.code ||
              $from.parent.type.name === 'markdownLinkSource' ||
              (code &&
                (code.isInSet(view.state.storedMarks ?? $from.marks()) ||
                  view.state.doc.rangeHasMark(selection.from, selection.to, code)))
            )
              return false
            const raw = event.clipboardData?.getData('text/plain') ?? ''
            if ($from.parent.type.name === imageName) {
              if (!raw || /[\r\n]/u.test(raw)) return false
              view.dispatch(view.state.tr.insertText(raw).setMeta('inputType', 'insertFromPaste'))
              return true
            }
            const node = markdownImageFromSource(editor, raw)
            if (!node) return false
            const tr = view.state.tr.replaceSelectionWith(node)
            tr.setSelection(TextSelection.create(tr.doc, tr.mapping.map(selection.to, 1)))
            view.dispatch(tr.setMeta('inputType', 'insertFromPaste').scrollIntoView())
            return true
          },
        },
      }),
    ]
  },
})
