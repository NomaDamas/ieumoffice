// Save while a text is typed that is refused: by the whole chain of the phone (save action, hold of the
// edits, commit of the cell, Univer's cell editor, the rule). Nothing is called saved, the text stays to
// be corrected, and the next save goes through. Only the editor's drawing is stood in for (no canvas).
import {
  DOCS_FORMULA_BAR_EDITOR_UNIT_ID_KEY,
  DOCS_NORMAL_EDITOR_UNIT_ID_KEY,
  DataValidationErrorStyle,
  IUniverInstanceService,
  UniverInstanceType,
  type DocumentDataModel,
} from '@univerjs/core'
import { DocSelectionManagerService } from '@univerjs/docs'
import { IEditorBridgeService, SheetCellEditorResizeService } from '@univerjs/sheets-ui'
import type { MobileClient } from '@genoffice/mobile-bridge/transport'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { EditorHost } from '../src/renderer/editors/editorKind'
import { createSheetsSaveActions } from '../src/renderer/editors/sheets/save/documentSlot'
import { sheetsSessions } from '../src/renderer/editors/sheets/session'
import { closeGrids, openGrid } from './helpers/sheetsPhoneGrid'

const TIMEOUT = 120_000
let originalApi: unknown
afterEach(() => {
  closeGrids()
  ;(window as unknown as { desktopApi?: unknown }).desktopApi = originalApi
  for (const id of sheetsSessions.ids()) sheetsSessions.delete(id)
  document.body.innerHTML = ''
})

async function start() {
  const app = await openGrid({ protect: false })
  const { grid, state, workbook, sheet, injector } = app
  const rule = grid.runtime.univerAPI
    .newDataValidation()
    .requireNumberBetween(1, 10)
    .setOptions({
      errorStyle: DataValidationErrorStyle.STOP,
      error: 'From 1 to 10.',
      showErrorMessage: true,
    })
    .build()
  state.appliedDvSheets.add('sheet-1')
  sheet.getRange('A1:A5').setDataValidation(rule)

  const instances = injector.get(IUniverInstanceService)
  for (const id of [DOCS_NORMAL_EDITOR_UNIT_ID_KEY, DOCS_FORMULA_BAR_EDITOR_UNIT_ID_KEY]) {
    if (!instances.getUnit(id)) {
      instances.createUnit(UniverInstanceType.UNIVER_DOC, {
        id,
        body: { dataStream: '\r\n', textRuns: [], paragraphs: [{ startIndex: 0 }] },
        documentStyle: {},
      } as never)
    }
  }
  const body = (text: string) => ({
    dataStream: `${text}\r\n`,
    textRuns: [],
    paragraphs: [{ startIndex: text.length }],
  })
  const model = (id: string) => instances.getUnit<DocumentDataModel>(id)!
  const setText = (text: string) => {
    for (const id of [DOCS_NORMAL_EDITOR_UNIT_ID_KEY, DOCS_FORMULA_BAR_EDITOR_UNIT_ID_KEY]) {
      model(id).reset({ ...model(id).getSnapshot(), body: body(text) } as never)
    }
  }
  const textOf = (id: string) => model(id).getSnapshot().body!.dataStream.trim()
  let open = false
  const place = { row: 0, column: 0 }
  const bridge = Object.getPrototypeOf(injector.get(IEditorBridgeService)) as {
    isVisible(): unknown
    getEditCellState(): unknown
  }
  vi.spyOn(bridge, 'isVisible').mockImplementation(() => ({ visible: open }))
  vi.spyOn(bridge, 'getEditCellState').mockImplementation(() =>
    open
      ? {
          unitId: workbook.getId(),
          sheetId: 'sheet-1',
          ...place,
          editorUnitId: DOCS_NORMAL_EDITOR_UNIT_ID_KEY,
          scaleX: 1,
          position: { startX: 0, endX: 80 },
          documentLayoutObject: {
            // the cell as the sheet holds it: what Univer puts into the editor after a write
            documentModel: {
              getSnapshot: () => ({
                ...model(DOCS_NORMAL_EDITOR_UNIT_ID_KEY).getSnapshot(),
                body: body(String(app.value(place.row, place.column) ?? '')),
              }),
            },
          },
        }
      : null,
  )
  vi.spyOn(
    Object.getPrototypeOf(workbook) as { endEditingAsync(): Promise<boolean> },
    'endEditingAsync',
  ).mockImplementation(async () => {
    open = false
    return true
  })
  // the drawn editor's size and cursor
  vi.spyOn(DocSelectionManagerService.prototype, 'replaceDocRanges').mockImplementation(() => {})
  vi.spyOn(SheetCellEditorResizeService.prototype, 'fitTextSize').mockImplementation(() => {})
  const toasts: string[] = []
  const marks: boolean[] = []
  const requests: Array<{ edits: { row: number; value: unknown }[] }> = []
  originalApi = (window as unknown as { desktopApi?: unknown }).desktopApi
  ;(window as unknown as { desktopApi: unknown }).desktopApi = {
    saveWorkbookEdits: async (request: (typeof requests)[number]) => {
      requests.push(request)
      return { canceled: false, file: { ...state.file, sha256: `saved-${requests.length}` } }
    },
  }
  const { pcUniverSync } = await import('../src/renderer/editors/sheets/grid/pcGridModules')
  const { createLazyWorkbookState } =
    await import('../src/renderer/editors/sheets/grid/lazyWorkbook')
  grid.load = async (next) => {
    pcUniverSync.clearLazyState(grid.lazyWorkbookRef.current)
    grid.lazyWorkbookRef.current = createLazyWorkbookState(next)
    pcUniverSync.loadWorkbookSkeleton(grid.runtime, next)
  }
  const session = {
    sessionId: 'doc',
    docKey: 'key',
    name: 'book.xlsx',
    ext: 'xlsx',
    format: 'xlsx',
    writable: true,
    ephemeral: false,
  }
  const actions = createSheetsSaveActions({
    host: {
      client: {} as MobileClient,
      markDirty: (dirty: boolean) => marks.push(dirty),
      updateSession: (meta: { dirty: boolean }) => marks.push(meta.dirty),
      setNotice: () => {},
      showToast: (input: string | { message: string }) =>
        toasts.push(typeof input === 'string' ? input : input.message),
      contentChanged: () => {},
      refreshHome: async () => {},
      openSession: async () => {},
      translate: (key: string) => key,
      windowClass: () => 'compact',
    } as unknown as EditorHost,
    opened: {
      file: state.file,
      document: { ...session, converted: false },
      unlocked: false,
      close: async () => {},
    } as never,
    grid: { grid, handle: null },
  })
  const doc = { session, dirty: true, encrypted: false, distribution: false, isUntitled: false }
  app.notices.length = 0
  return {
    ...app,
    toasts,
    marks,
    requests,
    editing: () => open,
    texts: () => [
      textOf(DOCS_NORMAL_EDITOR_UNIT_ID_KEY),
      textOf(DOCS_FORMULA_BAR_EDITOR_UNIT_ID_KEY),
    ],
    typing(row: number, text: string) {
      open = true
      place.row = row
      setText(text)
    },
    setText,
    save: () => actions.save!(doc as never, false),
  }
}

describe('saving over a typed text that is refused', () => {
  it(
    'saves nothing and keeps the text; corrected, it is saved',
    async () => {
      const app = await start()
      app.typing(0, '999')
      for (let time = 1; time <= 2; time += 1) {
        // saved twice without correcting: still the same
        expect(await app.save()).toBe(false)
        expect(app.requests).toEqual([])
        expect(app.marks).not.toContain(false)
        expect(app.editing()).toBe(true)
        expect(app.texts()[0]).toBe('999')
        expect(app.toasts).toHaveLength(time)
        expect(app.toasts.at(-1)).toBe('From 1 to 10. (sheetsSaveFailed)')
        expect(app.grid.edits.held()).toBe(false)
      }
      app.setText('7')
      expect(await app.save()).toBe(true)
      expect(app.requests).toHaveLength(1)
      expect(app.requests[0]!.edits.map(({ row, value }) => [row, value])).toEqual([[0, 7]])
      expect(app.editing()).toBe(false)
      expect(app.marks.at(-1)).toBe(false)
    },
    TIMEOUT,
  )

  it(
    'waits for an open composition, and is not blocked by it for ever',
    async () => {
      const app = await start()
      app.typing(0, '9')
      const input = document.body.appendChild(document.createElement('input'))
      input.focus()
      input.dispatchEvent(new Event('compositionstart', { bubbles: true }))
      expect(await app.save()).toBe(false)
      expect(app.requests).toEqual([])
      expect(app.marks).not.toContain(false)
      expect(app.toasts).toEqual(['sheetsSaveFailed'])
      expect([app.editing(), app.texts()[0]]).toEqual([true, '9'])
      expect(app.grid.edits.held()).toBe(false)
      // the syllable ends in a value the rule refuses
      app.setText('99')
      input.dispatchEvent(new Event('compositionend', { bubbles: true }))
      expect(await app.save()).toBe(false)
      expect(app.toasts.at(-1)).toBe('From 1 to 10. (sheetsSaveFailed)')
      expect([app.editing(), app.texts()[0]]).toEqual([true, '99'])
      app.setText('9')
      expect(await app.save()).toBe(true)
      expect(app.requests[0]!.edits.map(({ value }) => value)).toEqual([9])
    },
    TIMEOUT,
  )
})
