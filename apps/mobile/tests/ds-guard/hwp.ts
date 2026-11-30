import type { GroupPins } from './lib/pins'

export default {
  icons: [
    'editors/hwpKind.tsx: HomePageGridIcon size=19',
    'editors/hwpKind.tsx: HomePageGridIcon size=19',
    'editors/hwpKind.tsx: IconFlowView size=16',
    'editors/hwpKind.tsx: IconPageView size=16',
  ],
  layering: [],
  selected: [
    "shell/hwp-sheets.css: .mobile-choice-btn[aria-checked='true'] border-color: var(--color-btn-primary)",
    "shell/hwp-sheets.css: .mobile-choice-btn[aria-checked='true'] box-shadow: inset 0 0 0 1px var(--color-btn-primary)",
  ],
} satisfies GroupPins
