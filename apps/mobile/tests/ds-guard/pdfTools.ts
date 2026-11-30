import type { GroupPins } from './lib/pins'

export default {
  icons: [
    'tools/ToolsList.tsx: EditIcon size=24',
    'tools/ToolsList.tsx: Icon size=24',
    'tools/flow/FilesStep.tsx: IconChevronDown size=20',
    'tools/flow/FilesStep.tsx: IconChevronDown size=20',
    'tools/flow/FilesStep.tsx: IconClose size=20',
    'tools/flow/Flow.tsx: IconBack size=22',
    'tools/flow/ResultSheet.tsx: IconFolderOpen size=20',
    'tools/flow/ResultSheet.tsx: IconSave size=20',
    'tools/flow/ResultSheet.tsx: IconShare size=20',
  ],
  layering: ['tools/pdfTools.css: .pdf-tools-sheet-actions z-index: 1'],
  selected: [],
} satisfies GroupPins
