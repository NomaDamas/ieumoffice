import { afterEach, describe, expect, it } from 'vitest'
import { Editor } from '@tiptap/core'
import { buildExtensions } from '../src/renderer/editor/extensions'
import { finishMarkdownRichInput } from '../src/renderer/editor/markdownRichInput'

const editors: Editor[] = []

afterEach(() => {
  editors.splice(0).forEach((editor) => editor.destroy())
})

function createEditor(markdown = ''): Editor {
  const editor = new Editor({
    extensions: buildExtensions({
      slashController: { onOpen() {}, onUpdate() {}, onKeyDown: () => false, onClose() {} },
      slashItems: () => [],
    }),
    content: '',
  })
  editors.push(editor)
  if (markdown) {
    editor.commands.setContent(markdown, { contentType: 'markdown' })
  }
  return editor
}

function typeChar(editor: Editor, ch: string): void {
  const { from, to } = editor.state.selection
  const handled = editor.view.someProp('handleTextInput', (fn) => fn(editor.view, from, to, ch))
  if (!handled) {
    editor.view.dispatch(editor.state.tr.insertText(ch, from, to))
  }
}

function pressKey(editor: Editor, key: string): boolean {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
  return Boolean(editor.view.someProp('handleKeyDown', (fn) => fn(editor.view, event)))
}

describe('markdownRichInput', () => {
  it('auto-pairs brackets, parentheses, asterisks, and backticks with caret inside', () => {
    const editor = createEditor()
    editor.commands.setTextSelection(1)

    typeChar(editor, '[')
    expect(editor.getText()).toBe('[]')
    expect(editor.state.selection.from).toBe(2)

    typeChar(editor, ']')
    expect(editor.getText()).toBe('[]')
    expect(editor.state.selection.from).toBe(3)
  })

  it('deletes both characters when pressing Backspace inside an empty generated pair', () => {
    const editor = createEditor()
    editor.commands.setTextSelection(1)

    typeChar(editor, '(')
    expect(editor.getText()).toBe('()')
    expect(pressKey(editor, 'Backspace')).toBe(true)
    expect(editor.getText()).toBe('')
  })

  it('upgrades * to ** and commits bold formatting when closing', () => {
    const editor = createEditor()
    editor.commands.setTextSelection(1)

    typeChar(editor, '*')
    typeChar(editor, '*')
    expect(editor.getText()).toBe('****')

    for (const ch of 'bold') typeChar(editor, ch)
    typeChar(editor, '*')
    typeChar(editor, '*')

    expect(editor.getMarkdown().trim()).toBe('**bold**')
  })

  it('starts a bullet list when typing space inside a leading * pair', () => {
    const editor = createEditor()
    editor.commands.setTextSelection(1)

    typeChar(editor, '*')
    typeChar(editor, ' ')
    expect(editor.isActive('bulletList')).toBe(true)
  })

  it('commits pending inline code pair on finishMarkdownRichInput', () => {
    const editor = createEditor()
    editor.commands.setTextSelection(1)

    typeChar(editor, '`')
    for (const ch of 'code') typeChar(editor, ch)
    finishMarkdownRichInput(editor)

    expect(editor.getMarkdown().trim()).toBe('`code`')
  })
})
