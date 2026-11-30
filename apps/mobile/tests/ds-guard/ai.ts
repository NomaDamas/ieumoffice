import type { GroupPins } from './lib/pins'

export default {
  icons: [
    'ai/CustomServerRow.tsx: IconChevronDown size=17',
    'ai/CustomServerRow.tsx: IconChevronRight size=17',
    'ai/ModelPickerSheet.tsx: IconCheck size=18',
    'ai/QueueStrip.tsx: IconAiMoveDown size=18',
    'ai/QueueStrip.tsx: IconAiMoveUp size=18',
    'ai/QueueStrip.tsx: IconAiResume size=14',
    'ai/QueueStrip.tsx: IconChevronDown size=16',
    'ai/QueueStrip.tsx: IconClose size=18',
    'ai/QueueStrip.tsx: IconEdit size=18',
    'components/AiSheetPanel.tsx: AiMark size=20',
    'components/AiSheetPanel.tsx: AiMark size=22',
    'components/AiSheetPanel.tsx: AiMark size=22',
    'components/AiSheetPanel.tsx: IconAiPhoto size=18',
    'components/AiSheetPanel.tsx: IconChevronDown size=14',
    'components/AiSheetPanel.tsx: IconClose size=14',
    'components/AiSheetPanel.tsx: IconSend size=17',
    'components/AiSheetPanel.tsx: IconStop size=16',
    'settings/sections/AiSection.tsx: IconChevronDown size=17',
    'settings/sections/AiSection.tsx: IconChevronRight size=17',
  ],
  layering: ['styles/m-ai.css: .mobile-ai-composer box-shadow: var(--ai-composer-shadow)'],
  selected: [
    "ai/aiPanelParts.css: .mobile-ai-model-option[aria-pressed='true'] background: var(--active-bg)",
  ],
} satisfies GroupPins
