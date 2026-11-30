import type { GroupPins } from './lib/pins'

export default {
  icons: [
    'editors/readers/epub/EpubWorkspace.tsx: IconChevronRight size=20',
    'editors/readers/epub/EpubWorkspace.tsx: IconChevronRight size=20',
    'editors/readers/epub/EpubWorkspace.tsx: IconReaderSearch size=19',
    'editors/readers/epub/EpubWorkspace.tsx: IconReaderSettings size=19',
    'editors/readers/epub/EpubWorkspace.tsx: IconReaderToc size=19',
    'editors/readers/pptx/PptxShow.tsx: IconClose size=22',
    'editors/readers/pptx/PptxWorkspace.tsx: IconBack size=20',
    'editors/readers/pptx/PptxWorkspace.tsx: IconChevronDown size=18',
    'editors/readers/pptx/PptxWorkspace.tsx: IconChevronRight size=20',
    'editors/readers/pptx/PptxWorkspace.tsx: IconReaderGrid size=19',
    'editors/readers/pptx/PptxWorkspace.tsx: IconReaderGrid size=22',
    'editors/readers/pptx/PptxWorkspace.tsx: IconReaderNotes size=18',
    'editors/readers/pptx/PptxWorkspace.tsx: IconReaderPresent size=19',
    'editors/readers/pptx/PptxWorkspace.tsx: IconReaderSearch size=19',
  ],
  layering: [
    'editors/readers/pptx/pptxOpening.css: .mobile-pptx-opening-page box-shadow: var(--shadow-sm)',
    'editors/readers/pptx/pptxReader.css: .mobile-pptx-slide box-shadow: var(--shadow-sm)',
  ],
  selected: [
    "editors/readers/epub/epubReader.css: .epub-toc-entry[aria-current='true'] background: var(--active-bg)",
  ],
} satisfies GroupPins
