/**
 * Entry point of mobile v2 track V2 (Document Scan).
 *
 * Loads the full scan screen and PDF/OCR build pipeline lazily on first open so home
 * startup bundle size stays unchanged.
 */
import { createElement, lazy, Suspense } from 'react'
import type { ScanFlowProps } from './ScanFlow'

export {
  SCAN_MLKIT_NOTICE_TIP_ID,
  ScanEnvProvider,
  type ScanEnv,
  type ScanFlowProps,
} from './ScanFlow'

const LazyScanFlow = lazy(() => import('./ScanFlow'))

export function ScanFlow(props: ScanFlowProps) {
  return createElement(
    Suspense,
    {
      fallback: createElement('div', {
        className: 'pdf-tools-flow scan-flow',
        'aria-busy': 'true',
        'data-testid': 'scan-flow-loading',
      }),
    },
    createElement(LazyScanFlow, props),
  )
}
