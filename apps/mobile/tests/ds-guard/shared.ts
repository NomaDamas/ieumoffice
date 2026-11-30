import type { GroupPins } from './lib/pins'

export default {
  icons: ['components/Sheet.tsx: IconClose size=20', 'components/Toast.tsx: IconCheck size=15'],
  layering: [
    'styles/m-sheet.css: .mobile-modal-dialog box-shadow: var(--shadow-modal-strong)',
    'styles/m-sheet.css: .mobile-sheet-surface box-shadow: var(--shadow-menu)',
  ],
  selected: [
    "styles/m-sheet.css: .mobile-menu-pair-btn[aria-pressed='true'] background: var(--active-bg)",
    "styles/m-sheet.css: .mobile-menu-pair-btn[aria-pressed='true'] border-color: var(--border-strong)",
  ],
} satisfies GroupPins
