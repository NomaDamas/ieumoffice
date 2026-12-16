import { describe, expect, it, vi } from 'vitest'
import {
  DAZZI_OFFICE_CONTEXT_CHANNEL,
  buildSheetSelectionPreview,
  columnLettersFromZeroIndex,
  countContextWords,
  createDazziContextEmitter,
  dazziHostBridge,
  truncateContextText,
  type DazziOfficeContextHandle,
  type DazziOfficeContextSnapshot,
} from '../src/dazzi-context-bridge'

describe('dazzi-context-bridge', () => {
  it('sends snapshots over the dazzi:office-context IPC channel', () => {
    const send = vi.fn()
    const bridge = dazziHostBridge({ send })
    const payload: DazziOfficeContextSnapshot = {
      kind: 'docs',
      hasSelection: true,
      text: 'Selected paragraph',
      charCount: 18,
      wordCount: 2,
    }
    bridge.emitContext(payload)
    expect(send).toHaveBeenCalledWith(DAZZI_OFFICE_CONTEXT_CHANNEL, payload)
  })

  it('deduplicates repeated snapshots and registers global handle with clearSelection', () => {
    const emitContext = vi.fn()
    const clearSelection = vi.fn()
    const target: {
      __dazziHostBridge?: { emitContext: (p: DazziOfficeContextSnapshot) => void }
      __dazziOfficeContext?: DazziOfficeContextHandle
    } = {
      __dazziHostBridge: { emitContext },
    }
    const emitter = createDazziContextEmitter('sheets', clearSelection, target)
    const snapshot: DazziOfficeContextSnapshot = {
      kind: 'sheets',
      hasSelection: true,
      sheet: {
        sheetId: 's1',
        sheetName: 'Sales',
        range: 'B2:D5',
        startRow: 2,
        endRow: 5,
        startCol: 2,
        endCol: 4,
        rowCount: 4,
        colCount: 3,
      },
    }
    emitter.emit(snapshot)
    emitter.emit({ ...snapshot })
    expect(emitContext).toHaveBeenCalledTimes(1)
    expect(target.__dazziOfficeContext?.getContext()).toEqual(snapshot)
    target.__dazziOfficeContext?.clearSelection()
    expect(clearSelection).toHaveBeenCalledTimes(1)

    emitter.dispose()
    expect(target.__dazziOfficeContext).toBeUndefined()
  })

  it('counts Korean and Latin words and truncates long text', () => {
    expect(countContextWords('다찌 문서 편집')).toBe(6)
    expect(countContextWords('Hello world 2026')).toBe(3)
    expect(countContextWords('   ')).toBe(0)
    expect(truncateContextText('abcdef', 4)).toBe('abcd…')
    expect(truncateContextText('abcd', 4)).toBe('abcd')
  })

  it('builds bounded spreadsheet previews and converts column indices', () => {
    expect(columnLettersFromZeroIndex(0)).toBe('A')
    expect(columnLettersFromZeroIndex(25)).toBe('Z')
    expect(columnLettersFromZeroIndex(26)).toBe('AA')

    const table: Record<string, string> = {
      '0:0': 'Item',
      '0:1': 'Amount',
      '1:0': 'Server',
      '1:1': '500',
    }
    const preview = buildSheetSelectionPreview((r, c) => table[`${r}:${c}`] ?? '', 0, 2, 0, 1)
    expect(preview).toBe('R1: Item | Amount\nR2: Server | 500')

    const emptyPreview = buildSheetSelectionPreview(() => '', 0, 1, 0, 1)
    expect(emptyPreview).toBeUndefined()
  })
})
