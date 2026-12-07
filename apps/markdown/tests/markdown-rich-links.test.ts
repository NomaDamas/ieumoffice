import { afterEach, describe, expect, it, vi } from 'vitest'
import { Editor } from '@tiptap/core'
import { buildExtensions } from '../src/renderer/editor/extensions'
import { editMarkdownLink, finishMarkdownRichLink } from '../src/renderer/editor/markdownRichLinks'

const editors: Editor[] = []

afterEach(() => {
  editors.splice(0).forEach((editor) => editor.destroy())
  vi.restoreAllMocks()
})

function createEditor(markdown: string): Editor {
  const editor = new Editor({
    extensions: buildExtensions({
      slashController: { onOpen() {}, onUpdate() {}, onKeyDown: () => false, onClose() {} },
      slashItems: () => [],
    }),
    content: '',
  })
  editors.push(editor)
  editor.commands.setContent(markdown, { contentType: 'markdown' })
  return editor
}

describe('MarkdownRichLinks', () => {
  it('turns selected text into a Markdown link when pasting an HTTPS URL', () => {
    const editor = createEditor('Read Release notes today')
    editor.commands.setTextSelection({ from: 6, to: 19 })

    const paste = new Event('paste', { bubbles: true, cancelable: true }) as ClipboardEvent
    Object.defineProperty(paste, 'clipboardData', {
      value: { getData: (type: string) => (type === 'text/plain' ? 'https://example.com/releases' : '') },
    })
    const handled = editor.view.someProp('handlePaste', (fn) => fn(editor.view, paste))
    expect(handled).toBe(true)
    expect(editor.getMarkdown().trim()).toBe('Read [Release notes](https://example.com/releases) today')
  })

  it('reveals editable Markdown source on plain click and re-renders when leaving', () => {
    const editor = createEditor('See [the guide](docs/guide.md) now')
    const anchor = editor.view.dom.querySelector('a[href]')
    expect(anchor).not.toBeNull()

    anchor!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }))
    expect(editor.view.dom.querySelector('[data-markdown-link-source]')).not.toBeNull()
    expect(editor.state.selection.$from.parent.type.name).toBe('markdownLinkSource')
    expect(editor.state.selection.$from.parent.textContent).toBe('[the guide](docs/guide.md)')

    finishMarkdownRichLink(editor)
    expect(editor.view.dom.querySelector('[data-markdown-link-source]')).toBeNull()
    expect(editor.view.dom.querySelector('a[href="docs/guide.md"]')).not.toBeNull()
  })

  it('opens an empty link template via editMarkdownLink and preserves incomplete edits', () => {
    const editor = createEditor('Hello ')
    editor.commands.setTextSelection(7)

    expect(editMarkdownLink(editor)).toBe(true)
    expect(editor.state.selection.$from.parent.type.name).toBe('markdownLinkSource')
    expect(editor.state.selection.$from.parent.textContent).toBe('[]()')

    editor.view.dispatch(editor.state.tr.insertText('WIP'))
    finishMarkdownRichLink(editor)
    expect(editor.getMarkdown().trim()).toBe('Hello [WIP]()')
  })

  it('hops between label and destination on Tab inside link source', () => {
    const editor = createEditor('[Docs](https://example.com)')
    editor.commands.setTextSelection(2)
    expect(editMarkdownLink(editor)).toBe(true)

    const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
    const handled = editor.view.someProp('handleKeyDown', (fn) => fn(editor.view, tab))
    expect(handled).toBe(true)
    const { from, to } = editor.state.selection
    expect(editor.state.doc.textBetween(from, to)).toBe('https://example.com')
  })
})
