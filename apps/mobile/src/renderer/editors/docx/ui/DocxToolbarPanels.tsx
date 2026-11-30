import { useState, type CSSProperties, type ReactNode } from 'react'
import { IconImage, IconTable } from '../../../components/MobileIcons'
import { useMobileLocale } from '../../../i18n'
import type { DocxEditorCommands, DocxSelectionState } from '../contract'

type Run = (action: () => void) => void

interface PanelProps {
  readonly commands: DocxEditorCommands
  readonly run: Run
}

function Choice({
  children,
  onClick,
  pressed,
  disabled,
}: {
  readonly children: ReactNode
  readonly onClick: () => void
  readonly pressed?: boolean
  readonly disabled?: boolean
}) {
  return (
    <button
      type="button"
      className="mobile-format-btn"
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </button>
  )
}

function Group({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div role="group" aria-label={label}>
      <h3 className="mobile-format-group-title" aria-hidden="true">
        {label}
      </h3>
      <div className="mobile-format-grid">{children}</div>
    </div>
  )
}

const alignments = [
  ['left', 'alignLeft'],
  ['center', 'alignCenter'],
  ['right', 'alignRight'],
  ['justify', 'alignJustify'],
] as const

const fontSizes = [8, 10, 11, 12, 14, 16, 18, 24, 32, 48, 72]
const colors = [
  ['#000000', 'docxUiBlack'],
  ['#c62828', 'docxUiRed'],
  ['#2e7d32', 'docxUiGreen'],
  ['#1565c0', 'docxUiBlue'],
  ['#6a1b9a', 'docxUiPurple'],
] as const

export function FormatPanel({
  selection,
  commands,
  run,
}: PanelProps & { readonly selection: DocxSelectionState }) {
  const { t, lang } = useMobileLocale()
  const number = new Intl.NumberFormat(lang)
  const currentSize = selection.fontSizePt
  const sizes =
    currentSize !== null && !fontSizes.includes(currentSize)
      ? [...fontSizes, currentSize].sort((a, b) => a - b)
      : fontSizes
  // CSSOM compares the hex values used by the sheet with the editor's CSS colour.
  const colorStyle = document.createElement('span').style
  colorStyle.color = selection.color ?? ''
  const currentColor = colorStyle.color

  return (
    <div className="mobile-format-panel">
      <Group label={t('fmtGroupParagraph')}>
        <Choice
          onClick={() => run(() => commands.setHeading(null))}
          pressed={selection.heading === null}
        >
          {t('docxUiBody')}
        </Choice>
        {[1, 2, 3, 4, 5, 6].map((level) => (
          <Choice
            key={level}
            onClick={() => run(() => commands.setHeading(level))}
            pressed={selection.heading === level}
          >
            {t('docxUiHeadingLevel', { level: number.format(level) })}
          </Choice>
        ))}
        {alignments.map(([alignment, label]) => (
          <Choice
            key={alignment}
            onClick={() => run(() => commands.setAlign(alignment))}
            pressed={selection.align === alignment}
          >
            {t(label)}
          </Choice>
        ))}
        <Choice onClick={() => run(() => commands.indent())}>{t('docxUiIndent')}</Choice>
        <Choice onClick={() => run(() => commands.outdent())}>{t('docxUiOutdent')}</Choice>
      </Group>
      <Group label={t('fmtGroupText')}>
        <Choice onClick={() => run(() => commands.toggleStrike())} pressed={selection.strike}>
          {t('strikethrough')}
        </Choice>
        <Choice onClick={() => run(() => commands.clearFormatting())}>
          {t('docxUiClearFormatting')}
        </Choice>
      </Group>
      <Group label={t('docxUiFontSize')}>
        <Choice onClick={() => run(() => commands.setFontSize(null))}>{t('docxUiDefault')}</Choice>
        {sizes.map((size) => (
          <Choice
            key={size}
            pressed={currentSize === size}
            onClick={() => run(() => commands.setFontSize(size))}
          >
            <bdi>{number.format(size)} pt</bdi>
          </Choice>
        ))}
      </Group>
      <Group label={t('docxUiTextColor')}>
        <Choice onClick={() => run(() => commands.setColor(null))}>{t('docxUiDefault')}</Choice>
        {colors.map(([color, label]) => {
          colorStyle.color = color
          return (
            <Choice
              key={color}
              pressed={currentColor === colorStyle.color}
              onClick={() => run(() => commands.setColor(color))}
            >
              <span
                className="docx-color-sample"
                style={{ '--docx-color': color } as CSSProperties}
                aria-hidden="true"
              />
              {t(label)}
            </Choice>
          )
        })}
      </Group>
    </div>
  )
}

const MIN_TABLE_SIZE = 1

function TableStepper({
  label,
  less,
  more,
  value,
  setValue,
}: {
  readonly label: string
  readonly less: string
  readonly more: string
  readonly value: number
  readonly setValue: (value: number) => void
}) {
  const { lang } = useMobileLocale()
  return (
    <div className="docx-table-size" role="group" aria-label={label}>
      <span>{label}</span>
      <div className="docx-table-stepper">
        <button
          type="button"
          className="mobile-touch-btn mobile-btn-secondary"
          aria-label={less}
          disabled={value <= MIN_TABLE_SIZE}
          onClick={() => setValue(value - 1)}
        >
          −
        </button>
        <output aria-label={label}>{new Intl.NumberFormat(lang).format(value)}</output>
        <button
          type="button"
          className="mobile-touch-btn mobile-btn-secondary"
          aria-label={more}
          onClick={() => setValue(value + 1)}
        >
          +
        </button>
      </div>
    </div>
  )
}

export function InsertPanel({
  onTable,
  onImage,
  imageBusy,
  imageFailed,
}: {
  readonly onTable: (rows: number, columns: number) => void
  readonly onImage: () => void
  readonly imageBusy: boolean
  readonly imageFailed: boolean
}) {
  const { t } = useMobileLocale()
  const [rows, setRows] = useState(2)
  const [columns, setColumns] = useState(2)

  return (
    <div className="mobile-format-panel" aria-busy={imageBusy}>
      <TableStepper
        label={t('docxUiRows')}
        less={t('docxUiFewerRows')}
        more={t('docxUiMoreRows')}
        value={rows}
        setValue={setRows}
      />
      <TableStepper
        label={t('docxUiColumns')}
        less={t('docxUiFewerColumns')}
        more={t('docxUiMoreColumns')}
        value={columns}
        setValue={setColumns}
      />
      <div className="mobile-format-grid">
        <Choice onClick={() => onTable(rows, columns)} disabled={imageBusy}>
          <IconTable size={20} /> {t('insertTable')}
        </Choice>
        <Choice onClick={onImage} disabled={imageBusy}>
          <IconImage size={20} /> {t('insertImage')}
        </Choice>
      </div>
      {imageFailed && (
        <div className="docx-toolbar-error" role="alert">
          {t('docxUiImageFailed')}
        </div>
      )}
    </div>
  )
}

export function TablePanel({ commands, run }: PanelProps) {
  const { t } = useMobileLocale()
  return (
    <div className="mobile-format-grid">
      <Choice onClick={() => run(() => commands.addRow('before'))}>
        {t('docxUiAddRowBefore')}
      </Choice>
      <Choice onClick={() => run(() => commands.addRow('after'))}>{t('docxUiAddRowAfter')}</Choice>
      <Choice onClick={() => run(() => commands.addColumn('before'))}>
        {t('docxUiAddColumnBefore')}
      </Choice>
      <Choice onClick={() => run(() => commands.addColumn('after'))}>
        {t('docxUiAddColumnAfter')}
      </Choice>
      <Choice onClick={() => run(() => commands.deleteRow())}>{t('docxUiDeleteRow')}</Choice>
      <Choice onClick={() => run(() => commands.deleteColumn())}>{t('docxUiDeleteColumn')}</Choice>
      <Choice onClick={() => run(() => commands.deleteTable())}>{t('docxUiDeleteTable')}</Choice>
    </div>
  )
}
