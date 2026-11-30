import type { GroupPins } from './lib/pins'

export default {
  icons: [
    'editors/sheets/grid/SheetSwitcher.tsx: SvgIcon size=20',
    'editors/sheets/grid/ViewMenuSheet.tsx: IconFreezeColumn size=19',
    'editors/sheets/grid/ViewMenuSheet.tsx: IconFreezeRow size=19',
    'editors/sheets/grid/ViewMenuSheet.tsx: IconUnfreeze size=19',
    'editors/sheets/grid/workspaceSlot.tsx: IconFreezeRow size=19',
    'editors/sheets/toolbar/ToolbarSheets.tsx: IconChevronNext size=18',
    'editors/sheets/toolbar/ToolbarSheets.tsx: IconChevronPrevious size=18',
    'editors/sheets/toolbar/workspaceSlot.tsx: Icon size=20',
    'editors/sheets/toolbar/workspaceSlot.tsx: IconFindCells size=19',
  ],
  layering: [
    'editors/sheets/grid/grid.css: .m-sheets-grid-host .m-sheets-filter-value > div > span, .m-sheets-grid-host .m-sheets-filter-value a z-index: 1',
  ],
  selected: [
    "editors/sheets/grid/grid.css: .m-sheets-tab[aria-selected='true'] background: var(--surface)",
    "editors/sheets/grid/grid.css: .m-sheets-tab[aria-selected='true'] box-shadow: inset 0 0 0 1px var(--border-subtle)",
    "editors/sheets/grid/grid.css: .m-sheets-tab[aria-selected='true'] color: var(--text-primary)",
    "editors/sheets/grid/grid.css: .m-sheets-view-row[aria-checked='true'] background: var(--bg-hover-subtle)",
    "editors/sheets/sheets.css: .m-sheets-kbbar-key[aria-pressed='true'] background: var(--bg-hover-subtle)",
    "editors/sheets/toolbar/toolbar.css: .m-sheets-tb-key[aria-pressed='true'], .m-sheets-tb-row[aria-pressed='true'], .m-sheets-tb-choice[aria-checked='true'], .m-sheets-tb-swatch-clear[aria-pressed='true'] background: var(--active-bg)",
  ],
} satisfies GroupPins
