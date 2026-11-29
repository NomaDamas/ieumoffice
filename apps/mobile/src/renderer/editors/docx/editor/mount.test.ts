import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { parseDocx } from '@genoffice/docx-engine'
import type { DocxEditorHandle } from '../contract'
import { mountDocxEditor } from './index'

const fixtures = resolve(__dirname, '../../../../../../docs/tests/pagination-corpus/docx')
const mounted: Array<{ editor: DocxEditorHandle; element: HTMLElement }> = []

beforeAll(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  if (!globalThis.CSS?.escape) {
    vi.stubGlobal('CSS', {
      escape: (value: string) =>
        value.replace(/[^a-z0-9_-]/gi, (ch) => `\\${ch.codePointAt(0)!.toString(16)} `),
    })
  }
  if (!Range.prototype.getClientRects) {
    Range.prototype.getClientRects = () => [] as unknown as DOMRectList
    Range.prototype.getBoundingClientRect = () => new DOMRect()
  }
})

afterAll(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

afterEach(() => {
  for (const { editor, element } of mounted.splice(0)) {
    editor.destroy()
    element.remove()
  }
})

async function open(file = '01-simple-english.docx', editable = true) {
  const originalBytes = new Uint8Array(await readFile(resolve(fixtures, file)))
  const parsed = await parseDocx(originalBytes)
  const element = document.createElement('div')
  document.body.append(element)
  const editor = await mountDocxEditor({
    container: element,
    parsed,
    originalBytes,
    editable,
    theme: 'light',
    lang: 'en',
  })
  mounted.push({ editor, element })
  return { editor, element, parsed }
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
