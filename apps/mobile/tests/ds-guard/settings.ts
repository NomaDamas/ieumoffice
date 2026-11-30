import type { GroupPins } from './lib/pins'

export default {
  icons: [
    'settings/SettingsScreen.tsx: IconBack size=22',
    'settings/sections/GeneralSection.tsx: IconChevronDown size=15',
    'settings/sections/GeneralSection.tsx: IconChevronDown size=15',
    'settings/sections/GeneralSection.tsx: IconChevronDown size=15',
    'settings/sections/HelpSection.tsx: IconChevronRight size=18',
    'settings/sections/HelpSection.tsx: IconChevronRight size=18',
    'settings/sections/HelpSection.tsx: IconChevronRight size=18',
    'settings/sections/HomeKindsRows.tsx: IconChevronDown size=18',
    'settings/sections/HomeKindsRows.tsx: IconChevronDown size=18',
  ],
  layering: ['styles/m-settings.css: .mobile-switch::after box-shadow: var(--shadow-btn-hover)'],
  selected: [],
} satisfies GroupPins
