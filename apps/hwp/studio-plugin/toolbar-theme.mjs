/**
 * One neutral ink for the editor's toolbar icons (DESIGN.md: "리본 아이콘은 회색
 * 선 아이콘 한 벌이다").
 *
 * rhwp-studio draws its toolbar icons from a colour sprite (yellow paste, green
 * picture, blue table, …) and paints its text icons (¶, ↵, 1., ●) in its blue
 * accent. This layer turns them all grey at runtime, the same way the dialog
 * skin is applied: a style sheet injected after the studio's own, scoped to the
 * root attribute the dialog skin sets, so the user's "oldschool" skin (which
 * turns that attribute off) keeps its original colours. Nothing in the vendored
 * studio source or the engine changes.
 *
 * The sprite is an image, so its colours cannot be swapped for a token; a
 * grayscale filter keeps each icon's shape and shading and drops the hue. Text
 * icons take the studio's secondary text token.
 */

import { DIALOG_THEME_ATTRIBUTE } from './dialog-theme.mjs'

/** The style element's id, also used to keep installation idempotent. */
export const TOOLBAR_THEME_STYLE_ID = 'ieum-toolbar-theme'

export const TOOLBAR_THEME_CSS = `
:root[${DIALOG_THEME_ATTRIBUTE}] {
  --ui-bg: #f5f5f7;
  --ui-bg-light: #fafafa;
  --ui-surface: #ffffff;
  --ui-surface-raised: #fafafa;
  --ui-surface-muted: #f0f0f4;
  --ui-border: #d9dadd;
  --ui-border-light: #e7e7ea;
  --ui-border-subtle: #e7e7ea;
  --ui-border-strong: #c9c9d4;
  --ui-text: #1d1d1f;
  --ui-text-secondary: #6e6e73;
  --ui-text-muted: #6e6e73;
  --ui-text-hint: #a1a1a6;
  --ui-text-disabled: #a1a1a6;
  --ui-text-placeholder: #a1a1a6;
  --ui-text-on-accent: #ffffff;
  --ui-hover: rgba(29, 29, 31, 0.05);
  --ui-hover-strong: rgba(29, 29, 31, 0.08);
  --ui-active: #e5e5ea;
  --ui-selected: #dbeafe;
  --ui-menu-open: #0a64d8;
  --ui-menu-open-border: #0a64d8;
  --ui-toolbar-bg-start: #f5f5f7;
  --ui-toolbar-bg-end: #f5f5f7;
  --ui-accent-bg: #dbeafe;
  --ui-accent-bg-light: rgba(10, 100, 216, 0.08);
  --ui-note-bg: #fafafa;
  --ui-note-border: #d9dadd;
  font-family: 'UI Pretendard', 'Pretendard Variable', -apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Apple SD Gothic Neo', 'Segoe UI', 'Malgun Gothic', sans-serif;
}

:root[${DIALOG_THEME_ATTRIBUTE}][data-theme-effective='dark'] {
  --ui-bg: #2c2c2e;
  --ui-bg-light: #2a2a2d;
  --ui-surface: #1e1e20;
  --ui-surface-raised: #2a2a2d;
  --ui-surface-muted: #3a3a3c;
  --ui-border: #38383a;
  --ui-border-light: #2c2c2e;
  --ui-border-subtle: #2c2c2e;
  --ui-border-strong: #48484a;
  --ui-text: #f5f5f7;
  --ui-text-secondary: #98989d;
  --ui-text-muted: #98989d;
  --ui-text-hint: #636366;
  --ui-text-disabled: #636366;
  --ui-text-placeholder: #636366;
  --ui-text-on-accent: #ffffff;
  --ui-hover: rgba(255, 255, 255, 0.07);
  --ui-hover-strong: rgba(255, 255, 255, 0.12);
  --ui-active: #3a3a3c;
  --ui-selected: rgba(10, 132, 255, 0.22);
  --ui-menu-open: #0a84ff;
  --ui-menu-open-border: #0a84ff;
  --ui-toolbar-bg-start: #2c2c2e;
  --ui-toolbar-bg-end: #2c2c2e;
  --ui-accent-bg: rgba(10, 132, 255, 0.2);
  --ui-accent-bg-light: rgba(10, 132, 255, 0.12);
  --ui-note-bg: #2a2a2d;
  --ui-note-border: #38383a;
}

:root[${DIALOG_THEME_ATTRIBUTE}] #menu-bar,
:root[${DIALOG_THEME_ATTRIBUTE}] #icon-toolbar,
:root[${DIALOG_THEME_ATTRIBUTE}] #status-bar {
  background: var(--ui-bg) !important;
  border-color: var(--ui-border) !important;
  font-family: inherit !important;
}

:root[${DIALOG_THEME_ATTRIBUTE}] #canvas-container,
:root[${DIALOG_THEME_ATTRIBUTE}] .editor-viewport {
  background: #e9eaee !important;
}

:root[${DIALOG_THEME_ATTRIBUTE}][data-theme-effective='dark'] #canvas-container,
:root[${DIALOG_THEME_ATTRIBUTE}][data-theme-effective='dark'] .editor-viewport {
  background: #1c1c1e !important;
}

:root[${DIALOG_THEME_ATTRIBUTE}] #icon-toolbar .tb-sprite {
  filter: grayscale(1);
}

:root[${DIALOG_THEME_ATTRIBUTE}] #icon-toolbar .tb-icon-text,
:root[${DIALOG_THEME_ATTRIBUTE}] #icon-toolbar .icon-ctrl-mark::before,
:root[${DIALOG_THEME_ATTRIBUTE}] #icon-toolbar .icon-para-mark::before {
  color: var(--ui-text-secondary);
}

:root[${DIALOG_THEME_ATTRIBUTE}] #menu-bar,
:root[${DIALOG_THEME_ATTRIBUTE}] #icon-toolbar,
:root[${DIALOG_THEME_ATTRIBUTE}] #format-toolbar {
  max-width: 100% !important;
  overflow-x: auto !important;
  overflow-y: hidden !important;
  flex-wrap: nowrap !important;
  scrollbar-width: thin;
}

:root[${DIALOG_THEME_ATTRIBUTE}] #menu-bar > *,
:root[${DIALOG_THEME_ATTRIBUTE}] #icon-toolbar > *,
:root[${DIALOG_THEME_ATTRIBUTE}] #format-toolbar > * {
  flex-shrink: 0;
}

:root[${DIALOG_THEME_ATTRIBUTE}] #menu-bar::-webkit-scrollbar,
:root[${DIALOG_THEME_ATTRIBUTE}] #icon-toolbar::-webkit-scrollbar,
:root[${DIALOG_THEME_ATTRIBUTE}] #format-toolbar::-webkit-scrollbar {
  height: 4px;
}

:root[${DIALOG_THEME_ATTRIBUTE}] #menu-bar::-webkit-scrollbar-track,
:root[${DIALOG_THEME_ATTRIBUTE}] #icon-toolbar::-webkit-scrollbar-track,
:root[${DIALOG_THEME_ATTRIBUTE}] #format-toolbar::-webkit-scrollbar-track {
  background: transparent;
}

:root[${DIALOG_THEME_ATTRIBUTE}] #menu-bar::-webkit-scrollbar-thumb,
:root[${DIALOG_THEME_ATTRIBUTE}] #icon-toolbar::-webkit-scrollbar-thumb,
:root[${DIALOG_THEME_ATTRIBUTE}] #format-toolbar::-webkit-scrollbar-thumb {
  border-radius: 2px;
  background: var(--ui-border-strong);
}
`

/**
 * Puts the toolbar layer into the editor document. Safe to call more than once.
 *
 * @param {Document | undefined} doc
 * @returns {boolean} whether the style sheet is in the document
 */
const horizontalWheelDocs = new WeakSet()

export function installToolbarTheme(doc = globalThis.document) {
  const root = doc?.documentElement
  if (!doc || !root) return false
  const already = doc.getElementById(TOOLBAR_THEME_STYLE_ID)
  if (!already) {
    const style = doc.createElement('style')
    style.id = TOOLBAR_THEME_STYLE_ID
    style.textContent = TOOLBAR_THEME_CSS
    ;(doc.head ?? root).appendChild(style)
  } else if (already.textContent !== TOOLBAR_THEME_CSS) {
    already.textContent = TOOLBAR_THEME_CSS
  }
  if (!horizontalWheelDocs.has(doc) && typeof doc.addEventListener === 'function') {
    horizontalWheelDocs.add(doc)
    doc.addEventListener(
      'wheel',
      (event) => {
        if (event.ctrlKey || event.metaKey) return
        const target = event.target
        if (!target || typeof target.closest !== 'function') return
        const scroller = target.closest('#menu-bar, #icon-toolbar, #format-toolbar')
        if (!scroller || scroller.scrollWidth <= scroller.clientWidth + 1) return
        const delta = Math.abs(event.deltaY) > Math.abs(event.deltaX) ? event.deltaY : event.deltaX
        if (delta === 0) return
        const next = Math.max(0, Math.min(scroller.scrollWidth - scroller.clientWidth, scroller.scrollLeft + delta))
        if (next === scroller.scrollLeft) return
        scroller.scrollLeft = next
        event.preventDefault()
      },
      { passive: false },
    )
  }
  return true
}
