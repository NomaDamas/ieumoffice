// Feature hook for V7 PDF permanent redaction: manages redaction mode, pending
// marks (text select, box drag, find-and-redact), pre-save gate for ordinary
// edits, proactive residual channel scan (Q2), irreversible confirmation (Q1),
// progress with Stop/dispose (Q3), and pending-mark AI/structure guards (Q4).
import './redact.css'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Sheet } from '../../../../components/Sheet'
import { Button, InlineNotice, StickyActions } from '../../../../ds'
import type { MobileStringKey } from '../../../../i18n/strings'
import { useBackLayer } from '../../../../shell/backStack'
import { redactedPdfFileName } from '../../edit/saveRequest'
import type {
  PdfFeatureChrome,
  PdfFeatureContext,
  PdfFeaturePage,
  PdfRedactionFailureReason,
  PdfRedactionStage,
} from '../../edit/types'
import type { PdfSelectedText, PdfSelectionAction } from '../../view/textSelectionModel'
import { RedactBar } from './RedactBar'
import { RedactConfirmSheet } from './RedactConfirmSheet'
import { RedactFindSheet } from './RedactFindSheet'
import { RedactOverlay } from './RedactOverlay'
import { RedactProgressSheet } from './RedactProgressSheet'
import {
  appendMarksWithCap,
  countDistinctPages,
  findHitsToMarks,
  marksToRedactionInputs,
  selectionQuadsToMarks,
  uniqueSourceTerms,
  type PdfRect,
  type PendingRedactionMark,
  type RedactFindHit,
  type RedactToolMode,
} from './redactModel'
import { scanResidualChannelsFromProxy, type ResidualScanReport } from './residualScan'

const ERROR_TOAST_KEY: Readonly<Partial<Record<PdfRedactionFailureReason, MobileStringKey>>> = {
  'form-field': 'pdfRedactErrFormField',
  'shared-image': 'pdfRedactErrSharedImage',
  'form-xobject': 'pdfRedactErrFormXObject',
  oom: 'pdfRedactErrOom',
  failed: 'pdfRedactErrFailed',
  'invalid-regions': 'pdfRedactErrFailed',
}

export function useRedactFeature(ctx: PdfFeatureContext): PdfFeatureChrome {
  const { model, editing, activeTool, setActiveTool, services, t, viewer } = ctx
  const [active, setActive] = useState(false)
  const [toolMode, setToolMode] = useState<'text' | 'rect'>('rect')
  const [marks, setMarks] = useState<PendingRedactionMark[]>([])
  const [selectedMarkId, setSelectedMarkId] = useState<string | null>(null)
  const [findOpen, setFindOpen] = useState(false)
  const [saveFirstOpen, setSaveFirstOpen] = useState(false)
  const [savingFirst, setSavingFirst] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [leaveOpen, setLeaveOpen] = useState(false)
  const [residualReport, setResidualReport] = useState<ResidualScanReport | null>(null)
  const [progressStage, setProgressStage] = useState<PdfRedactionStage | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const marksRef = useRef(marks)
  marksRef.current = marks
  const preservingForPreSaveRef = useRef(false)

  // Reset all redaction UI state when leaving edit mode or switching document model.
  useEffect(() => {
    if (editing) return
    abortRef.current?.abort()
    abortRef.current = null
    setActive(false)
    setMarks([])
    setSelectedMarkId(null)
    setFindOpen(false)
    setSaveFirstOpen(false)
    setConfirmOpen(false)
    setLeaveOpen(false)
    setResidualReport(null)
    setProgressStage(null)
  }, [editing])

  useEffect(() => {
    if (preservingForPreSaveRef.current) return
    abortRef.current?.abort()
    abortRef.current = null
    setActive(false)
    setMarks([])
    setSelectedMarkId(null)
    setFindOpen(false)
    setSaveFirstOpen(false)
    setConfirmOpen(false)
    setLeaveOpen(false)
    setResidualReport(null)
    setProgressStage(null)
  }, [model])

  // If another bar tool becomes active externally, exit redaction mode cleanly when empty.
  useEffect(() => {
    if (activeTool !== null && active && marksRef.current.length === 0) {
      setActive(false)
    }
  }, [activeTool, active])

  // Sync pending redaction count to the edit session (AI block Q4 & structural page op guard).
  useEffect(() => {
    services.setPendingRedactions(marks.length)
  }, [services, marks.length])
  useEffect(() => () => services.setPendingRedactions(0), [services])

  const anySheetOpen =
    findOpen || saveFirstOpen || confirmOpen || leaveOpen || progressStage !== null

  const clearSelection = useCallback(() => setSelectedMarkId(null), [])
  useBackLayer(active && editing && selectedMarkId !== null && !anySheetOpen, clearSelection)

  const requestClose = useCallback(() => {
    if (progressStage !== null) return
    if (marksRef.current.length > 0) {
      setLeaveOpen(true)
      return
    }
    setActive(false)
    setSelectedMarkId(null)
    setFindOpen(false)
  }, [progressStage])

  useBackLayer(active && editing, requestClose)

  const appendMarks = useCallback(
    (incoming: readonly PendingRedactionMark[], selectSingle = false) => {
      if (incoming.length === 0) return
      let truncated = 0
      let firstAddedId: string | null = null
      setMarks((prev) => {
        const res = appendMarksWithCap(prev, incoming)
        truncated = res.truncated
        if (res.added === 1) firstAddedId = res.marks[res.marks.length - 1]?.id ?? null
        return res.marks
      })
      if (selectSingle && firstAddedId) setSelectedMarkId(firstAddedId)
      if (truncated > 0) {
        services.showToast({ message: t('pdfRedactCapReached'), tone: 'info' })
      }
    },
    [services, t],
  )

  const handleAddRect = useCallback(
    (pageIndex: number, rect: PdfRect) => {
      appendMarks([{ id: services.newId(), pageIndex, rect }], false)
      setSelectedMarkId(null)
    },
    [appendMarks, services],
  )

  const handleResizeMark = useCallback((id: string, rect: PdfRect) => {
    setMarks((prev) => prev.map((m) => (m.id === id ? { ...m, rect } : m)))
  }, [])

  const handleDeleteMark = useCallback((id: string) => {
    setMarks((prev) => prev.filter((m) => m.id !== id))
    setSelectedMarkId((curr) => (curr === id ? null : curr))
  }, [])

  const handleClearAll = useCallback(() => {
    setMarks([])
    setSelectedMarkId(null)
  }, [])

  const handleMarkSelection = useCallback(
    (sel: PdfSelectedText, enterMode: boolean) => {
      if (!editing) return
      const created = selectionQuadsToMarks(sel.pageIndex, sel.quads, sel.text, services.newId)
      if (created.length === 0) return
      if (enterMode) {
        setActiveTool(null)
        setActive(true)
        setToolMode('text')
      }
      appendMarks(created, false)
    },
    [editing, services, setActiveTool, appendMarks],
  )

  const handleMarkHits = useCallback(
    (hits: readonly RedactFindHit[]) => {
      const created = findHitsToMarks(hits, services.newId)
      appendMarks(created, false)
      const first = hits[0]
      if (first) {
        const rect = first.rects[0]
        if (rect) viewer?.scrollToPageRect(first.pageIndex, rect)
        else viewer?.scrollToPage(first.pageIndex)
      }
    },
    [services, appendMarks, viewer],
  )

  const openConfirmWithScan = useCallback(() => {
    setResidualReport(null)
    setConfirmOpen(true)
    const terms = uniqueSourceTerms(marksRef.current)
    const currentModel = services.getModel()
    void scanResidualChannelsFromProxy(currentModel.proxy, terms)
      .then((report) => setResidualReport(report))
      .catch(() => setResidualReport({ matches: [], attachmentCount: 0, attachmentNames: [] }))
  }, [services])

  const handlePressApply = useCallback(() => {
    if (marksRef.current.length === 0 || progressStage !== null) return
    setSelectedMarkId(null)
    if (services.hasPendingEdits()) {
      setSaveFirstOpen(true)
      return
    }
    openConfirmWithScan()
  }, [progressStage, services, openConfirmWithScan])

  const handleSaveFirstAndContinue = useCallback(async () => {
    if (savingFirst) return
    setSavingFirst(true)
    preservingForPreSaveRef.current = true
    try {
      const ok = await services.saveNow()
      setSaveFirstOpen(false)
      if (ok && marksRef.current.length > 0) {
        openConfirmWithScan()
      }
    } finally {
      setSavingFirst(false)
      setTimeout(() => {
        preservingForPreSaveRef.current = false
      }, 0)
    }
  }, [savingFirst, services, openConfirmWithScan])

  const handleStopApply = useCallback(() => {
    abortRef.current?.abort()
    abortRef.current = null
    setProgressStage(null)
  }, [])

  const handleConfirmApply = useCallback(async () => {
    setConfirmOpen(false)
    const currentMarks = marksRef.current
    if (currentMarks.length === 0) return
    const controller = new AbortController()
    abortRef.current = controller
    setProgressStage('checking')
    try {
      const res = await services.applyRedactions(marksToRedactionInputs(currentMarks), {
        onStage: (stage) => {
          if (!controller.signal.aborted) setProgressStage(stage)
        },
        signal: controller.signal,
      })
      if (res.ok) {
        setMarks([])
        setSelectedMarkId(null)
        setActive(false)
        services.showToast(t(res.savedAsNew ? 'pdfRedactAppliedNew' : 'pdfRedactAppliedCopy'))
      } else if (res.reason === 'save-first') {
        setSaveFirstOpen(true)
      } else if (res.reason !== 'cancelled') {
        const key = ERROR_TOAST_KEY[res.reason] ?? 'pdfRedactErrFailed'
        services.showToast({ message: t(key), tone: 'error' })
      }
    } finally {
      if (abortRef.current === controller) abortRef.current = null
      setProgressStage(null)
    }
  }, [services, t])

  const handleBarModeChange = useCallback((next: RedactToolMode) => {
    if (next === 'find') {
      setSelectedMarkId(null)
      setFindOpen(true)
      return
    }
    setFindOpen(false)
    setToolMode(next)
  }, [])

  const marksByPage = useMemo(() => {
    const map = new Map<number, PendingRedactionMark[]>()
    for (const mark of marks) {
      const list = map.get(mark.pageIndex)
      if (list) list.push(mark)
      else map.set(mark.pageIndex, [mark])
    }
    return map
  }, [marks])

  const renderPageOverlay =
    active || marks.length > 0
      ? (page: PdfFeaturePage) => (
          <RedactOverlay
            page={page}
            marks={marksByPage.get(page.pageIndex) ?? []}
            active={active && editing}
            drawing={active && editing && toolMode === 'rect' && !anySheetOpen}
            selectedMarkId={selectedMarkId}
            t={t}
            onAddRect={handleAddRect}
            onTooSmall={() => services.showToast({ message: t('pdfRedactTooSmall'), tone: 'info' })}
            onSelectMark={setSelectedMarkId}
            onResizeMark={handleResizeMark}
            onDeleteMark={handleDeleteMark}
          />
        )
      : undefined

  const textSelectionActions: readonly PdfSelectionAction[] = useMemo(() => {
    if (!editing) return []
    if (active && toolMode === 'text') {
      return [
        {
          id: 'redact-mark',
          label: t('pdfRedactMarkAction'),
          run: (sel) => handleMarkSelection(sel, false),
        },
      ]
    }
    return [
      {
        id: 'redact',
        label: t('pdfRedactTitle'),
        run: (sel) => handleMarkSelection(sel, true),
      },
    ]
  }, [editing, active, toolMode, t, handleMarkSelection])

  const suggestedCopyName = redactedPdfFileName(services.getSession().name)
  const barMode: RedactToolMode = findOpen ? 'find' : toolMode

  return {
    onMorePress: () => {
      if (!editing) return
      setActiveTool(null)
      setActive(true)
      setToolMode('rect')
    },
    hideDefaultEditToolbar: active && editing,
    blocksTextSelection: active && editing && toolMode === 'rect',
    replaceTextSelectionActions: active && editing && toolMode === 'text',
    textSelectionActions,
    onNoTextAtHold:
      active && editing && toolMode === 'text'
        ? () => services.showToast({ message: t('pdfRedactNoTextOnPage'), tone: 'info' })
        : undefined,
    renderPageOverlay,
    stageExtras: (
      <>
        {active && editing && (
          <RedactBar
            mode={barMode}
            count={marks.length}
            busy={progressStage !== null || savingFirst}
            t={t}
            onModeChange={handleBarModeChange}
            onClearAll={handleClearAll}
            onApply={handlePressApply}
            onClose={requestClose}
          />
        )}
        <RedactFindSheet
          open={findOpen && active && editing}
          model={model}
          existingMarkCount={marks.length}
          t={t}
          onMarkHits={handleMarkHits}
          onSwitchToRect={() => {
            setFindOpen(false)
            setToolMode('rect')
          }}
          onClose={() => setFindOpen(false)}
        />
        <Sheet
          open={saveFirstOpen && active && editing}
          title={t('pdfRedactSaveFirstTitle')}
          closeLabel={t('cancel')}
          onClose={() => setSaveFirstOpen(false)}
          initialDetent="auto"
          testId="pdf-redact-save-first-sheet"
        >
          <div className="m-pdf-redact-sheet-body">
            <p className="m-pdf-redact-note">{t('pdfRedactSaveFirstBody')}</p>
            <StickyActions>
              <Button
                variant="secondary"
                wide
                disabled={savingFirst}
                onClick={() => setSaveFirstOpen(false)}
                data-testid="pdf-redact-save-first-cancel"
              >
                {t('cancel')}
              </Button>
              <Button
                variant="primary"
                wide
                busy={savingFirst}
                onClick={() => void handleSaveFirstAndContinue()}
                data-testid="pdf-redact-save-first-confirm"
              >
                {t('pdfRedactSaveFirstConfirm')}
              </Button>
            </StickyActions>
          </div>
        </Sheet>
        <RedactConfirmSheet
          open={confirmOpen && active && editing}
          markCount={marks.length}
          pageCount={countDistinctPages(marks)}
          isRedactedCopy={services.isRedactedCopy()}
          suggestedCopyName={suggestedCopyName}
          residualReport={residualReport}
          t={t}
          onConfirm={() => void handleConfirmApply()}
          onCancel={() => setConfirmOpen(false)}
        />
        <RedactProgressSheet stage={progressStage} t={t} onStop={handleStopApply} />
        <Sheet
          open={leaveOpen && active && editing}
          title={t('pdfRedactLeaveTitle')}
          closeLabel={t('cancel')}
          onClose={() => setLeaveOpen(false)}
          initialDetent="auto"
          testId="pdf-redact-leave-sheet"
        >
          <div className="m-pdf-redact-sheet-body">
            <InlineNotice
              tone="warning"
              message={t('pdfRedactLeaveBody', { count: marks.length })}
            />
            <StickyActions>
              <Button
                variant="secondary"
                wide
                onClick={() => setLeaveOpen(false)}
                data-testid="pdf-redact-leave-continue"
              >
                {t('pdfRedactLeaveContinue')}
              </Button>
              <Button
                variant="danger"
                wide
                onClick={() => {
                  setLeaveOpen(false)
                  setMarks([])
                  setSelectedMarkId(null)
                  setFindOpen(false)
                  setActive(false)
                }}
                data-testid="pdf-redact-leave-discard"
              >
                {t('pdfRedactLeaveDiscard')}
              </Button>
            </StickyActions>
          </div>
        </Sheet>
      </>
    ),
  }
}
