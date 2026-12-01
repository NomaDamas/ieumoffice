// The opening placeholder of both readers (design system 5.12): the DocSkeleton look, with the
// wait counted from when the document started opening. The kind file shows it while the reading
// screen's code loads and the screen shows it again after, so a wait of its own (DocSkeleton)
// would start twice. Small on purpose: it is drawn before any engine code is there.
import { useEffect, useState } from 'react'
import { PROGRESS_DELAY_MS } from '../../../ds'
import './readerOpening.css'

export interface ReaderOpeningProps {
  /** When the document started opening, on the clock `now` reads. */
  readonly since: number
  readonly now: () => number
  readonly label: string
  /** Opening shorter than this shows nothing. */
  readonly delayMs?: number
  readonly shape?: 'page' | 'slide'
  readonly testId: string
}

export function ReaderOpening({
  since,
  now,
  label,
  delayMs = PROGRESS_DELAY_MS,
  shape = 'page',
  testId,
}: ReaderOpeningProps) {
  const [visible, setVisible] = useState(() => now() - since >= delayMs)
  useEffect(() => {
    if (visible) return
    const timer = setTimeout(() => setVisible(true), Math.max(0, since + delayMs - now()))
    return () => clearTimeout(timer)
  }, [visible, since, delayMs, now])

  return (
    <div className="reader-opening" data-shape={shape} aria-busy="true">
      {visible && (
        <div className="ds-doc-skeleton" role="status" data-testid={testId}>
          <div className="ds-doc-skeleton-page" aria-hidden="true">
            <span className="ds-doc-skeleton-line ds-doc-skeleton-title" />
            <span className="ds-doc-skeleton-line" />
            <span className="ds-doc-skeleton-line" />
            <span className="ds-doc-skeleton-line ds-doc-skeleton-short" />
          </div>
          <p className="mobile-muted">{label}</p>
        </div>
      )}
    </div>
  )
}
