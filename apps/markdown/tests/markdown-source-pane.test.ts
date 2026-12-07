import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, createElement, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { SourcePane } from '../src/renderer/components/SourcePane'
import { LocaleProvider } from '../src/renderer/i18n/locale'

const cleanups: Array<() => void> = []

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  Object.defineProperty(window, 'markdownApi', {
    configurable: true,
    value: { onLanguageChanged: () => () => {} },
  })
})

afterEach(() => {
  cleanups.splice(0).forEach((fn) => fn())
  vi.unstubAllGlobals()
})

function mountSourcePane(initial: string) {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  let latest = initial

  function Harness() {
    const [val, setVal] = useState(initial)
    return createElement(
      LocaleProvider,
      { initial: 'en' },
      createElement(SourcePane, {
        value: val,
        onChange: (next) => {
          latest = next
          setVal(next)
        },
        onFocusChange: () => {},
      }),
    )
  }

  act(() => {
    root.render(createElement(Harness))
  })
  cleanups.push(() => {
    act(() => root.unmount())
    container.remove()
  })
  const textarea = container.querySelector('textarea')!
  return { container, textarea, getValue: () => latest }
}

describe('SourcePane syntax and link editing', () => {
  it('auto-pairs brackets, skips closing bracket, and deletes empty pair on Backspace', () => {
    const { textarea, getValue } = mountSourcePane('')
    textarea.setSelectionRange(0, 0)

    act(() => {
      textarea.dispatchEvent(new KeyboardEvent('keydown', { key: '[', bubbles: true, cancelable: true }))
    })
    expect(getValue()).toBe('[]')
    expect(textarea.selectionStart).toBe(1)

    act(() => {
      textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true }))
    })
    expect(getValue()).toBe('')
  })

  it('wraps selected text into a Markdown link when pasting an HTTPS URL', () => {
    const { textarea, getValue } = mountSourcePane('Check Release notes now')
    textarea.setSelectionRange(6, 19)

    const paste = new Event('paste', { bubbles: true, cancelable: true })
    Object.defineProperty(paste, 'clipboardData', {
      value: { getData: (type: string) => (type === 'text/plain' ? 'https://example.com/notes' : '') },
    })
    act(() => {
      textarea.dispatchEvent(paste)
    })
    expect(getValue()).toBe('Check [Release notes](https://example.com/notes) now')
  })

  it('inserts or focuses a Markdown link via the source link button', () => {
    const { container, textarea, getValue } = mountSourcePane('hello')
    textarea.setSelectionRange(0, 5)
    const button = container.querySelector<HTMLButtonElement>('[data-source-link-button]')
    expect(button).not.toBeNull()

    act(() => {
      button!.click()
    })
    expect(getValue()).toBe('[hello]()')
    expect(textarea.selectionStart).toBe(8)
  })
})
