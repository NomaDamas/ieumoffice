export const DAZZI_OFFICE_CONTEXT_CHANNEL = 'dazzi:office-context'
export const DAZZI_HOST_BRIDGE_KEY = '__dazziHostBridge'

export type DazziOfficeKind = 'docs' | 'sheets' | 'slides' | 'hwp' | 'markdown' | 'pdf'

export interface DazziBlockRange {
  readonly start: number
  readonly end: number
}

export interface DazziSheetSelection {
  readonly sheetId: string
  readonly sheetName: string
  readonly range: string
  readonly ranges?: readonly string[]
  readonly startRow: number
  readonly endRow: number
  readonly startCol: number
  readonly endCol: number
  readonly rowCount: number
  readonly colCount: number
  readonly isWholeRow?: boolean
  readonly isWholeColumn?: boolean
  readonly columnHeaders?: readonly string[]
  readonly preview?: string
}

export interface DazziSlideElementSelection {
  readonly id: string
  readonly kind: string
  readonly text?: string
}

export interface DazziSlideSelection {
  readonly slideNumber: number
  readonly slideCount: number
  readonly slideTitle?: string
  readonly selectedElements: readonly DazziSlideElementSelection[]
}

export interface DazziHwpSelection {
  readonly page?: number
  readonly inTable: boolean
  readonly paragraphCount: number
  readonly contiguous: boolean
}

export interface DazziPdfSelection {
  readonly currentPage: number
  readonly pageCount: number
  readonly page?: number
  readonly lastPage?: number
}

export interface DazziOfficeContextSnapshot {
  readonly kind: DazziOfficeKind
  readonly hasSelection: boolean
  readonly text?: string
  readonly charCount?: number
  readonly wordCount?: number
  readonly blockRange?: DazziBlockRange
  readonly sheet?: DazziSheetSelection
  readonly slide?: DazziSlideSelection
  readonly hwp?: DazziHwpSelection
  readonly pdf?: DazziPdfSelection
}

export interface DazziHostBridge {
  emitContext(payload: DazziOfficeContextSnapshot): void
}

export interface DazziOfficeContextHandle {
  readonly kind: DazziOfficeKind
  getContext(): DazziOfficeContextSnapshot
  clearSelection(): void
}

export interface DazziContextEmitter {
  emit(snapshot: DazziOfficeContextSnapshot): void
  getCurrent(): DazziOfficeContextSnapshot
  dispose(): void
}

interface IpcSenderLike {
  send(channel: string, ...args: unknown[]): void
}

interface DazziContextGlobal {
  __dazziHostBridge?: DazziHostBridge
  __dazziOfficeContext?: DazziOfficeContextHandle
}

const ASIAN_CHAR_RE =
  /[ᄀ-ᇿ⺀-⿟、-〿぀-ヿ㄀-ㄯ㄰-㆏㇀-ㇿ㐀-䶿一-鿿가-힯豈-﫿！-｠￠-￦]|[\uD840-\uD87F][\uDC00-\uDFFF]/gu
const LATIN_WORD_RE = /[A-Za-z0-9À-ɏ]+(?:['-][A-Za-z0-9À-ɏ]+)*/gu

export const MAX_CONTEXT_TEXT_CHARS = 4000
const MAX_SHEET_PREVIEW_ROWS = 12
const MAX_SHEET_PREVIEW_COLS = 8
const MAX_SHEET_PREVIEW_CELL_CHARS = 48
const MAX_SHEET_PREVIEW_TOTAL_CHARS = 1200

export function dazziHostBridge(ipcRenderer: IpcSenderLike): DazziHostBridge {
  return {
    emitContext(payload: DazziOfficeContextSnapshot): void {
      ipcRenderer.send(DAZZI_OFFICE_CONTEXT_CHANNEL, payload)
    },
  }
}

export function countContextWords(text: string): number {
  const trimmed = text.trim()
  if (trimmed === '') return 0
  return (trimmed.match(ASIAN_CHAR_RE) ?? []).length + (trimmed.match(LATIN_WORD_RE) ?? []).length
}

export function truncateContextText(text: string, maxChars = MAX_CONTEXT_TEXT_CHARS): string {
  if (text.length <= maxChars) return text
  return `${text.slice(0, maxChars)}…`
}

export function columnLettersFromZeroIndex(index: number): string {
  let value = Math.max(0, Math.floor(index))
  let out = ''
  while (true) {
    out = String.fromCharCode(65 + (value % 26)) + out
    value = Math.floor(value / 26) - 1
    if (value < 0) return out
  }
}

export function buildSheetSelectionPreview(
  readCell: (rowZero: number, colZero: number) => string,
  startRowZero: number,
  endRowZero: number,
  startColZero: number,
  endColZero: number,
): string | undefined {
  const maxRow = Math.min(endRowZero, startRowZero + MAX_SHEET_PREVIEW_ROWS - 1)
  const maxCol = Math.min(endColZero, startColZero + MAX_SHEET_PREVIEW_COLS - 1)
  if (maxRow < startRowZero || maxCol < startColZero) return undefined
  const lines: string[] = []
  let totalChars = 0
  for (let row = startRowZero; row <= maxRow; row += 1) {
    const cells: string[] = []
    let hasValue = false
    for (let col = startColZero; col <= maxCol; col += 1) {
      let raw = ''
      try {
        raw = readCell(row, col) ?? ''
      } catch {
        raw = ''
      }
      const cleaned = raw.replace(/[\r\n\t]+/gu, ' ').trim()
      if (cleaned !== '') hasValue = true
      cells.push(
        cleaned.length > MAX_SHEET_PREVIEW_CELL_CHARS
          ? `${cleaned.slice(0, MAX_SHEET_PREVIEW_CELL_CHARS)}…`
          : cleaned,
      )
    }
    if (!hasValue) continue
    const line = `R${row + 1}: ${cells.join(' | ')}`
    if (lines.length > 0 && totalChars + line.length + 1 > MAX_SHEET_PREVIEW_TOTAL_CHARS) break
    lines.push(line)
    totalChars += line.length + 1
  }
  if (lines.length === 0) return undefined
  if (endRowZero > maxRow || endColZero > maxCol) {
    lines.push(`… (${endRowZero - startRowZero + 1}×${endColZero - startColZero + 1})`)
  }
  return lines.join('\n')
}

export function createDazziContextEmitter(
  kind: DazziOfficeKind,
  clearSelection: () => void,
  hostTarget: DazziContextGlobal = globalThis as unknown as DazziContextGlobal,
): DazziContextEmitter {
  let current: DazziOfficeContextSnapshot = { kind, hasSelection: false }
  let lastSerialized = ''
  const handle: DazziOfficeContextHandle = {
    kind,
    getContext: () => current,
    clearSelection,
  }
  hostTarget.__dazziOfficeContext = handle

  return {
    emit(snapshot: DazziOfficeContextSnapshot): void {
      current = snapshot
      const serialized = JSON.stringify(snapshot)
      if (serialized === lastSerialized) return
      lastSerialized = serialized
      try {
        hostTarget.__dazziHostBridge?.emitContext(snapshot)
      } catch {
        return
      }
    },
    getCurrent(): DazziOfficeContextSnapshot {
      return current
    },
    dispose(): void {
      if (hostTarget.__dazziOfficeContext === handle) {
        delete hostTarget.__dazziOfficeContext
      }
    },
  }
}
