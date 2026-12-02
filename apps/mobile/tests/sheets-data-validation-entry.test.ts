// The phone's grid refuses an entry a "stop" validation rule rejects: the
// mobile validation UI plugin has no reject step of its own, so a rule from a
// file never refused anything on the phone.
import { ICommandService, IUndoRedoService, type ICellData } from '@univerjs/core'
import { SetRangeValuesCommand, SheetInterceptorService } from '@univerjs/sheets'
import { afterEach, expect, it, vi } from 'vitest'
import type { LazyWorkbookState } from '../../sheets/src/renderer/univer-state'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('refuses 999 under a whole-number 1..10 rule Excel wrote, with the rule message', async () => {
  vi.stubGlobal('Path2D', class {})
  vi.stubGlobal('requestIdleCallback', (callback: () => void) => setTimeout(callback, 0))
  vi.stubGlobal('cancelIdleCallback', clearTimeout)
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (
    this: HTMLCanvasElement,
  ) {
    return new Proxy(
      {
        canvas: this,
        measureText: () => ({
          width: 10,
          actualBoundingBoxAscent: 8,
          actualBoundingBoxDescent: 2,
          fontBoundingBoxAscent: 8,
          fontBoundingBoxDescent: 2,
        }),
        getImageData: () => ({ data: new Uint8ClampedArray(4) }),
      },
      { get: (target, key) => Reflect.get(target, key) ?? (() => undefined) },
    ) as unknown as CanvasRenderingContext2D
  })
  const { createMobileUniver } =
    await import('../src/renderer/editors/sheets/grid/createMobileUniver')
  const { pcUniverSync } = await import('../src/renderer/editors/sheets/grid/pcGridModules')
  const { installDataValidationEntry } =
    await import('../../sheets/src/renderer/data-validation-entry')
  const container = document.body.appendChild(document.createElement('div'))
  const runtime = createMobileUniver({ container, darkMode: false })
  try {
    const workbook = runtime.univerAPI.createWorkbook({ id: 'file-phone' } as never)
    const sheet = workbook.getActiveSheet()
    const injector = runtime.univer.__getInjector()
    const commands = injector.get(ICommandService)
    await vi.waitFor(
      () => expect(commands.hasCommand('data-validation.mutation.addRule')).toBe(true),
      { timeout: 10_000 },
    )
    // The rule as the file reader reports one Excel wrote: no operator, no errorStyle.
    const state = {
      appliedDvSheets: new Set<string>(),
      file: { sha256: 'phone', definedNames: [], sheets: [] },
      flags: { preloadComplete: true, preloadRunning: false },
      loadedRanges: new Map(),
    }
    const rule = {
      ranges: [{ startRow: 0, endRow: 19, startColumn: 0, endColumn: 0 }],
      ruleType: 'whole',
      formulas: ['1', '10'],
      allowBlank: true,
      suppressDropdown: false,
      showInputMessage: true,
      showErrorMessage: true,
    }
    // The desktop install the phone's lazy loader runs (not on the typed boundary).
    const sync = pcUniverSync as unknown as {
      applyDataValidations(runtime: unknown, state: never, sheetId: string, rules: unknown[]): void
    }
    sync.applyDataValidations(runtime, state as never, sheet.getSheetId(), [rule])
    const notices: string[] = []
    const interceptors = injector.get(SheetInterceptorService)
    const commit = async (row: number, text: string): Promise<boolean> => {
      const model = workbook.getWorkbook()
      const worksheet = sheet.getSheet()
      const typed: ICellData = text.startsWith('=') ? { f: text } : { v: text }
      const redoUndoId = `phone-${row}`
      commands.syncExecuteCommand(SetRangeValuesCommand.id, {
        unitId: workbook.getId(),
        subUnitId: sheet.getSheetId(),
        range: { startRow: row, endRow: row, startColumn: 0, endColumn: 0 },
        value: interceptors.onWriteCell(model, worksheet, row, 0, typed),
        redoUndoId,
      })
      const accepted = await interceptors.onValidateCell(model, worksheet, row, 0)
      if (accepted === false) injector.get(IUndoRedoService).rollback(redoUndoId, workbook.getId())
      return accepted !== false
    }
    // Before: the phone has no reject step at all.
    expect(await commit(1, '999')).toBe(true)
    const entry = installDataValidationEntry(
      runtime,
      { current: state as unknown as LazyWorkbookState },
      { onReject: (message) => notices.push(message) },
    )
    expect(await commit(2, '999')).toBe(false)
    expect(sheet.getRange('A3').getValue()).toBeNull()
    expect(notices).toEqual(['Value must be between 1 and 10'])
    expect(await commit(3, '7')).toBe(true)
    expect(await commit(4, '=1+1')).toBe(true)
    // The value already there stays as it is.
    expect(Number(sheet.getRange('A2').getValue())).toBe(999)
    entry.dispose()
  } finally {
    runtime.univer.dispose()
    container.remove()
  }
}, 120_000)
