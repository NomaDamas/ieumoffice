/**
 * Which validation rules refuse invalid entries when the file says nothing.
 *
 * errorStyle and operator are optional in OOXML, with the defaults "stop"
 * and "between"; Excel leaves both out when they hold the default. The
 * renderer fills them in (toUniverDvRule) so a rule works as Excel defines
 * it; the save writes neither default back (xlsx-dv.ts), so the file keeps
 * its attributes. Pure functions: the renderer's file mapping imports this
 * without pulling Univer's validation plugins in.
 */

/// An absolute A1 reference (`$A$1:$A$9`, `'My Sheet'!$B$2`, `$A:$A`) — the
/// only list source Excel evaluates the same way for every validated cell.
const ABSOLUTE_SOURCE_RE =
  /^=?(?:('(?:[^']|'')+'|[^'![\]]+)!)?\$([A-Z]{1,3})(?:\$(\d+))?(?::\$([A-Z]{1,3})(?:\$(\d+))?)?$/i

export interface ListSource {
  readonly sheetName: string | undefined
  readonly startRow: number
  readonly endRow: number
  readonly startColumn: number
  readonly endColumn: number
}

function columnNumber(letters: string): number {
  let column = 0
  for (const letter of letters.toUpperCase()) column = column * 26 + letter.charCodeAt(0) - 64
  return column - 1
}

/** An absolute list source, or null for anything Excel resolves per cell or by name. */
export function absoluteListSource(formula: string | undefined): ListSource | null {
  const match = ABSOLUTE_SOURCE_RE.exec(formula?.trim() ?? '')
  if (!match) return null
  const [, sheet, firstColumn = 'A', firstRow, lastColumn, lastRow] = match
  const wholeColumns = firstRow === undefined
  // `$A$1:$B` and `$A:$A$1` mix cell and whole-column forms; Excel has neither.
  if (
    wholeColumns
      ? lastColumn === undefined || lastRow !== undefined
      : lastColumn !== undefined && lastRow === undefined
  ) {
    return null
  }
  return {
    sheetName: sheet?.startsWith("'") ? sheet.slice(1, -1).replaceAll("''", "'") : sheet,
    startRow: wholeColumns ? 0 : Number(firstRow) - 1,
    endRow: wholeColumns ? Number.POSITIVE_INFINITY : Number(lastRow ?? firstRow) - 1,
    startColumn: columnNumber(firstColumn),
    endColumn: columnNumber(lastColumn ?? firstColumn),
  }
}

export function isNumericLiteral(formula: string | undefined): boolean {
  const text = formula?.trim() ?? ''
  return text !== '' && Number.isFinite(Number(text))
}

/**
 * Whether Excel refuses invalid entries under a rule whose file left out
 * errorStyle (its default is "stop") — and this app can tell valid from
 * invalid the way Excel does. Rules that fail the second half keep no
 * errorStyle in Univer's model, as before: their formulas (custom, bounds
 * from cells, named or per-cell list sources) or their type (time) are
 * judged by Univer in ways Excel does not share, and refusing a value Excel
 * accepts is worse than letting one through.
 */
export function stopsByDefault(
  type: string,
  operator: string | undefined,
  formulas: readonly (string | undefined)[],
  file?: { readonly date1904?: boolean | undefined },
): boolean {
  switch (type) {
    case 'whole':
    case 'decimal':
    case 'textLength':
    case 'date': {
      // Typed dates are 1900-system serials; a 1904 workbook's bounds are not.
      if (type === 'date' && file?.date1904) return false
      const twoBounds = operator === 'between' || operator === 'notBetween'
      return isNumericLiteral(formulas[0]) && (!twoBounds || isNumericLiteral(formulas[1]))
    }
    case 'list': {
      const source = formulas[0]?.trim() ?? ''
      if (source.startsWith('"')) return source.length > 2
      return absoluteListSource(source) !== null
    }
    default:
      return false
  }
}
