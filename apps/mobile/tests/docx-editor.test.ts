import { describe, expect, it, vi } from 'vitest'
import { docxEditorFixtures, useDocxEditorFixtures } from './helpers/docxEditorFixtures'

const openFixture = useDocxEditorFixtures()
function open(file = '01-simple-english.docx', editable = true) {
  return openFixture(docxEditorFixtures + file, editable)
}

describe('mobile Word flow editor', () => {
  it('exposes the PC model and freezes the submitted baseline while more edits arrive', async () => {
    const { editor, parsed } = await open()
    const change = vi.fn()
    const off = editor.onChange(change)
    expect(editor.isDirty()).toBe(false)
    editor.commands.insertText('first')
    const submitted = editor.getSaveInput()
    expect(submitted.parsed).toBe(parsed)
    expect(submitted.docxIndex).toBeInstanceOf(Map)
    expect(submitted.media).toEqual([])
    expect(Date.parse(String(submitted.editedAt))).not.toBeNaN()
    expect(JSON.stringify(submitted.doc)).toContain('first')
    editor.commands.insertText('second')
    editor.markSaved()
    expect(editor.isDirty()).toBe(true)
    expect(JSON.stringify(submitted.doc)).not.toContain('second')
    expect(change).toHaveBeenCalledTimes(2)
    off()
    editor.commands.insertText('third')
    expect(change).toHaveBeenCalledTimes(2)
  })

  it('keeps the contents selectable in view mode and blocks writing commands', async () => {
    const { editor, element } = await open(undefined, false)
    const body = element.querySelector<HTMLElement>('.ProseMirror')!
    expect(body.getAttribute('contenteditable')).toBe('false')
    editor.commands.selectAll()
    const text = editor.commands.selectedText()
    expect(text).toMatch(/\S/)
    editor.commands.deleteSelection()
    editor.commands.insertText('blocked')
    expect(editor.commands.selectedText()).toBe(text)
    expect(editor.isDirty()).toBe(false)
    editor.setEditable(true)
    expect(body.getAttribute('contenteditable')).toBe('true')
    editor.commands.insertText('allowed')
    expect(editor.isDirty()).toBe(true)
    editor.destroy()
    expect(element.childNodes).toHaveLength(0)
  })

  it('marks the paper as editing only while editing', async () => {
    const { editor, element } = await open(undefined, false)
    const paper = element.querySelector<HTMLElement>('.m-docx-flow-editor')!
    expect(paper.dataset.docxEditing).toBe('false')
    editor.setEditable(true)
    expect(paper.dataset.docxEditing).toBe('true')
    editor.setEditable(false)
    expect(paper.dataset.docxEditing).toBe('false')
  })

  it('puts the caret at the end of the document when the blank paper is tapped', async () => {
    const { editor, element } = await open()
    const paper = element.querySelector<HTMLElement>('.m-docx-flow-editor')!
    const body = element.querySelector<HTMLElement>('.ProseMirror')!
    vi.spyOn(body, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 300, 200))
    // Tapping the text is left to ProseMirror.
    body.firstElementChild!.dispatchEvent(
      new MouseEvent('click', { bubbles: true, clientY: 100 }),
    )
    expect(document.activeElement).not.toBe(body)
    paper.dispatchEvent(new MouseEvent('click', { bubbles: true, clientY: 500 }))
    await vi.waitFor(() => expect(document.activeElement).toBe(body))
    editor.commands.insertText('tail')
    const doc = editor.getSaveInput().doc as { content: unknown[] }
    expect(JSON.stringify(doc.content.at(-1))).toContain('tail')
  })

  it('ignores taps on the blank paper outside editing', async () => {
    const { editor, element } = await open(undefined, false)
    const paper = element.querySelector<HTMLElement>('.m-docx-flow-editor')!
    const body = element.querySelector<HTMLElement>('.ProseMirror')!
    paper.dispatchEvent(new MouseEvent('click', { bubbles: true, clientY: 500 }))
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(document.activeElement).not.toBe(body)
    expect(editor.isDirty()).toBe(false)
  })

  it('cannot delete footnote references through a text selection', async () => {
    const { editor, element } = await open('06-with-footnotes.docx')
    const count = element.querySelectorAll('[data-note-ref]').length
    expect(count).toBeGreaterThan(0)
    editor.commands.selectAll()
    editor.commands.deleteSelection()
    expect(element.querySelectorAll('[data-note-ref]')).toHaveLength(count)
    expect(editor.isDirty()).toBe(false)
  })
})
