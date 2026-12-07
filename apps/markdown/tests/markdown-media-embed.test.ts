import { afterEach, describe, expect, it, vi } from 'vitest'
import { Editor } from '@tiptap/core'
import { buildExtensions } from '../src/renderer/editor/extensions'
import { markdownMediaTarget } from '../src/renderer/editor/markdownMediaEmbed'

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

describe('markdownMediaTarget', () => {
  it('recognizes YouTube watch, Shorts, embed, youtu.be, Instagram, TikTok, and Vimeo URLs', () => {
    expect(markdownMediaTarget('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42')).toEqual({
      provider: 'youtube',
      embedUrl: 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ',
      permalink: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    })
    expect(markdownMediaTarget('https://youtu.be/dQw4w9WgXcQ')).toMatchObject({
      provider: 'youtube',
      embedUrl: 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ',
    })
    expect(markdownMediaTarget('https://www.youtube.com/shorts/dQw4w9WgXcQ')).toMatchObject({
      provider: 'youtube',
      embedUrl: 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ',
    })
    expect(markdownMediaTarget('https://www.instagram.com/reel/CxYz1234567/')).toEqual({
      provider: 'instagram',
      embedUrl: 'https://www.instagram.com/reel/CxYz1234567/embed/',
      permalink: 'https://www.instagram.com/reel/CxYz1234567/',
    })
    expect(markdownMediaTarget('https://www.tiktok.com/@creator/video/7123456789012345678')).toEqual({
      provider: 'tiktok',
      embedUrl: 'https://www.tiktok.com/player/v1/7123456789012345678',
      permalink: 'https://www.tiktok.com/@creator/video/7123456789012345678',
    })
    expect(markdownMediaTarget('https://vimeo.com/123456789')).toEqual({
      provider: 'vimeo',
      embedUrl: 'https://player.vimeo.com/video/123456789',
      permalink: 'https://vimeo.com/123456789',
    })
  })

  it('returns null for normal images, http URLs, and unknown hosts', () => {
    expect(markdownMediaTarget('assets/photo.png')).toBeNull()
    expect(markdownMediaTarget('https://example.com/clip.mp4')).toBeNull()
    expect(markdownMediaTarget('http://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBeNull()
  })
})

describe('MarkdownMediaEmbed', () => {
  it('renders an embedded video player while keeping regular images as LocalImage nodes', () => {
    const editor = createEditor('![](https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=30)\n\n![pic](assets/photo.png)')

    const iframe = editor.view.dom.querySelector('iframe')
    expect(iframe).not.toBeNull()
    expect(iframe?.src).toBe('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ')

    const img = editor.view.dom.querySelector('img:not(.ProseMirror-separator)')
    expect(img).not.toBeNull()
    expect(img?.getAttribute('alt')).toBe('pic')

    expect(editor.getMarkdown()).toContain('![](https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=30)')
    expect(editor.getMarkdown()).toContain('![pic](assets/photo.png)')
  })

  it('reveals source above the player without replacing the iframe and applies URL updates on leave', () => {
    const editor = createEditor('![](https://vimeo.com/111111111)\n\nNext line')
    const initialFrame = editor.view.dom.querySelector('iframe')
    expect(initialFrame?.src).toBe('https://player.vimeo.com/video/111111111')

    const editBtn = editor.view.dom.querySelector<HTMLButtonElement>('[data-markdown-embed-edit]')
    expect(editBtn).not.toBeNull()
    editBtn!.click()

    expect(editor.view.dom.querySelector('[data-markdown-embed-source]')).not.toBeNull()
    expect(editor.view.dom.querySelector('iframe')).toBe(initialFrame)

    const { from, to } = editor.state.selection
    editor.view.dispatch(editor.state.tr.insertText('![](https://vimeo.com/222222222)', from, to))
    expect(editor.view.dom.querySelector('iframe')).toBe(initialFrame)
    expect(initialFrame?.src).toBe('https://player.vimeo.com/video/111111111')

    editor.commands.setTextSelection(editor.state.doc.content.size - 1)
    expect(editor.view.dom.querySelector('[data-markdown-embed-source]')).toBeNull()
    expect(editor.view.dom.querySelector('iframe')?.src).toBe('https://player.vimeo.com/video/222222222')
    expect(editor.getMarkdown()).toContain('![](https://vimeo.com/222222222)')
  })
})
