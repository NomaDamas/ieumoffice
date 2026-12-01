import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { HtmlPreviewFrame } from '../src/renderer/editors/html/HtmlPreviewFrame'
import {
  buildExportCopy,
  buildPreviewCopy,
  mapDocument,
} from '../src/renderer/editors/html/htmlPreview'

const { reporter, detach } = vi.hoisted(() => {
  const detach = vi.fn()
  return { detach, reporter: { attach: vi.fn(() => detach), refresh: vi.fn(), zooming: vi.fn() } }
})
vi.mock('../src/renderer/ds', () => ({
  useFloatingReporter: () => reporter,
  useFloatingRow: () => ({ reservedPx: 72 }),
}))

it('attaches to the live preview only and releases its screen-only end room in edit mode', async () => {
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  const source = '<!doctype html><html><head></head><body><p>source</p></body></html>'
  const map = mapDocument(source, 0, null)
  const copy = buildPreviewCopy(source, map)
  const exported = buildExportCopy(source, map)
  try {
    await act(async () => root.render(<HtmlPreviewFrame srcDoc={copy} title="Preview" />))
    const frame = host.querySelector('iframe')!
    const doc = frame.contentDocument!
    expect(reporter.attach).toHaveBeenCalledWith(doc, expect.objectContaining({ nested: true }))
    expect(doc.querySelector('style[media="screen"]')?.textContent).toContain('72px')
    expect(frame.srcdoc).toBe(copy)
    expect(buildExportCopy(source, map)).toBe(exported)
    expect(exported).not.toContain('72px')
    await act(async () =>
      root.render(<HtmlPreviewFrame srcDoc={copy} title="Preview" onElementPress={() => {}} />),
    )
    expect(detach).toHaveBeenCalledOnce()
    expect(doc.querySelector('style[media="screen"]')).toBeNull()
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})
