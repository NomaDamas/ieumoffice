import { Editor } from '@tiptap/core'
import { afterEach, describe, expect, it } from 'vitest'
import { executeTool, markDocSeen } from '../src/renderer/ai/tools'
import type { PmNode } from '../src/renderer/editor/convert'

const NUM_IDS = { bullet: null, ordered: null }
const editors: Editor[] = []
afterEach(() => {
  for (const editor of editors.splice(0)) editor.destroy()
})

function para(text: string): PmNode {
  return { type: 'docParagraph', content: [{ type: 'text', text }] }
}

async function open(...content: PmNode[]) {
  const { editorExtensions } = await import('../src/renderer/editor/extensions')
  const editor = new Editor({ element: document.createElement('div'), extensions: editorExtensions })
  editors.push(editor)
  editor.commands.setContent({ type: 'doc', content })
  markDocSeen(editor)
  return editor
}

const tool = (editor: Editor, name: string, input: Record<string, unknown>) =>
  executeTool(editor, { id: 't', name, input }, NUM_IDS)

const blockInput = (startBlockIndex: number, endBlockIndex: number, html: string) => ({
  startBlockIndex, endBlockIndex, html,
})

describe('protected blocks', () => {
  it.each(['image', 'toc', 'field', 'sdt'])('refuses a rewrite crossing a protected %s block', async (blockType) => {
    const editor = await open(para('Before'), { type: 'docProtected', attrs: { blockType } }, para('After'))
    const before = editor.state.doc
    const read = await tool(editor, 'read_blocks', { startBlockIndex: 0, endBlockIndex: 2 })
    expect(read.output).toContain('[Protected content:')
    const result = await tool(editor, 'replace_blocks', blockInput(0, 2, read.output.replace('Before', 'Edited')))
    expect(result.isError).toBe(true)
    expect(result.output).toMatch(/protected block.*1.*split/i)
    expect(editor.state.doc).toBe(before)

    const adjacent = await tool(editor, 'replace_blocks', blockInput(0, 0, '<p>Edited</p>'))
    expect(adjacent.isError).toBeFalsy()
    expect(editor.state.doc.child(1).eq(before.child(1))).toBe(true)
  })

  it('refuses a protected-content notice copied into a different range', async () => {
    const editor = await open(para('Before'))
    const before = editor.state.doc
    const result = await tool(editor, 'replace_blocks', blockInput(0, 0, '<p>[Protected content: picture, kept as is]</p>'))
    expect(result.isError).toBe(true)
    expect(editor.state.doc).toBe(before)
  })
})
