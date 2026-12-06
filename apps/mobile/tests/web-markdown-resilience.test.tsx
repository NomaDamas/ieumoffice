// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createMobileClient,
  MobileCommandError,
  type MobileDocSession,
  type MobileTransport,
} from '@genoffice/mobile-bridge/transport'
import { documentOpenErrorKey } from '../src/renderer/editors/docx/read/errors'
import { markdownEditorKind } from '../src/renderer/editors/markdownKind'
import { LARGE_MARKDOWN_PREVIEW_CHARS } from '../src/renderer/editors/markdownLimits'
import {
  isVisuallyEmptyText,
  MarkdownMobileEditor,
} from '../src/renderer/editors/MarkdownMobileEditor'
import { homeActErrorKey } from '../src/renderer/home/actions/items'
import { incomingErrorKey } from '../src/renderer/home/incoming'
import { translateMobile } from '../src/renderer/i18n'

function b64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64')
}

function makeSession(overrides: Partial<MobileDocSession> = {}): MobileDocSession {
  return {
    sessionId: 'md-resilience-1',
    docKey: 'mdres001',
    name: 'note.md',
    ext: 'md',
    format: 'md',
    writable: true,
    ephemeral: false,
    uriHint: 'content://docs/note.md',
    ...overrides,
  }
}

function mockClient(handler: (command: string, args?: Record<string, unknown>) => unknown) {
  const transport: MobileTransport = {
    async invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
      return handler(command, args) as T
    },
    async listen() {
      return () => {}
    },
  }
  return createMobileClient(transport)
}

const roots: Array<{ root: ReturnType<typeof createRoot>; div: HTMLElement }> = []

function mount(element: React.JSX.Element): HTMLElement {
  const div = document.createElement('div')
  document.body.appendChild(div)
  const root = createRoot(div)
  act(() => {
    root.render(element)
  })
  roots.push({ root, div })
  return div
}

afterEach(() => {
  while (roots.length > 0) {
    const entry = roots.pop()!
    act(() => {
      entry.root.unmount()
    })
    entry.div.remove()
  }
  vi.restoreAllMocks()
})

describe('Markdown/TXT resilience against black screen and silent open failures', () => {
  it('treats empty, whitespace, NUL-only, and zero-width text as visually empty', () => {
    expect(isVisuallyEmptyText('')).toBe(true)
    expect(isVisuallyEmptyText('   \t\r\n  ')).toBe(true)
    expect(isVisuallyEmptyText('\0\0\0\0\0\0\0\0')).toBe(true)
    expect(isVisuallyEmptyText('\uFEFF\u200B\u200C\u200D')).toBe(true)
    expect(isVisuallyEmptyText('\0a\0')).toBe(false)
    expect(isVisuallyEmptyText('한글')).toBe(false)
  })

  it('shows the empty-document notice for a NUL-only file instead of a blank screen', () => {
    const div = mount(
      <MarkdownMobileEditor
        value={'\0'.repeat(16)}
        mode="view"
        isPlainText
        onChange={() => {}}
        emptyText={translateMobile('ko', 'markdownEmptyDocument')}
      />,
    )
    expect(div.querySelector('[data-testid="markdown-empty"]')?.textContent).toBe(
      translateMobile('ko', 'markdownEmptyDocument'),
    )
  })

  it('falls back to plain text preview for very large Markdown documents and sets noticeKey', async () => {
    const largeMd = '# Heading\n\n' + 'a'.repeat(LARGE_MARKDOWN_PREVIEW_CHARS + 128)
    const client = mockClient((command) => {
      if (command === 'mobile_read_file_bytes') {
        return { bytesBase64: b64(new TextEncoder().encode(largeMd)) }
      }
      throw new Error(`unexpected ${command}`)
    })
    const opened = await markdownEditorKind.open({
      session: makeSession({ name: 'big.md', format: 'md', ext: 'md' }),
      client,
      isUntitled: false,
      lang: 'ko',
    })
    expect(opened.noticeKey).toBe('webLargeMarkdownPlainNotice')

    const div = mount(
      <MarkdownMobileEditor
        value={largeMd}
        mode="view"
        isPlainText={false}
        onChange={() => {}}
        emptyText={translateMobile('ko', 'markdownEmptyDocument')}
      />,
    )
    expect(div.querySelector('.mobile-plain-text-view')).not.toBeNull()
    expect(div.querySelector('.ai-md-document')).toBeNull()
  })

  it('maps mobile.text.tooLarge to webTextTooLarge in open, home, and incoming error tables', () => {
    const err = new MobileCommandError({
      code: 'INVALID_ARGUMENT',
      messageKey: 'mobile.text.tooLarge',
    })
    expect(documentOpenErrorKey(err)).toBe('webTextTooLarge')
    expect(homeActErrorKey('mobile.text.tooLarge')).toBe('webTextTooLarge')
    expect(incomingErrorKey(err)).toBe('webTextTooLarge')
    expect(incomingErrorKey(new Error('unexpected read failure'))).toBe('incomingOpenFailed')
    expect(
      incomingErrorKey(
        new MobileCommandError({ code: 'PERMISSION_DENIED', messageKey: 'mobile.perm' }),
      ),
    ).toBe('incomingUnreadable')
  })

  it('logs diagnostic details via console.error when markdownKind.open fails', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const client = mockClient((command) => {
      if (command === 'mobile_read_file_bytes') {
        throw new MobileCommandError({
          code: 'INVALID_ARGUMENT',
          messageKey: 'mobile.text.tooLarge',
        })
      }
      throw new Error(`unexpected ${command}`)
    })

    await expect(
      markdownEditorKind.open({
        session: makeSession({ name: 'huge.txt', format: 'txt', ext: 'txt' }),
        client,
        isUntitled: false,
        lang: 'ko',
      }),
    ).rejects.toThrow()

    expect(errorSpy).toHaveBeenCalledWith(
      '[mobile markdown] failed to open document',
      { format: 'txt', ephemeral: false, hasRecovery: false },
      expect.stringContaining('mobile.text.tooLarge'),
    )
  })
})
