import { useState, type ReactNode } from 'react'
import { IconImage, IconTable } from '../../../components/MobileIcons'
import { ActionList, Button, ChoiceGroup, Stepper, Swatch, iconPx } from '../../../ds'
import { useMobileLocale } from '../../../i18n'
import type { DocxEditorCommands, DocxSelectionState } from '../contract'
import { IconTableDelete, IconTableInsert } from './DocxTableIcons'

type Run = (action: () => void) => void

interface PanelProps {
  readonly commands: DocxEditorCommands
  readonly run: Run
}

function Group({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="docx-group" role="group" aria-label={label}>
      <h3 className="docx-group-title" aria-hidden="true">
        {label}
      </h3>
      {children}
    </div>
  )
}

const alignments = [
  ['left', 'alignLeft'],
  ['center', 'alignCenter'],
  ['right', 'alignRight'],
  ['justify', 'alignJustify'],
] as const

const BODY = 'body'
const headingLevels = [1, 2, 3, 4, 5, 6]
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
    <>
      <Group label={t('fmtGroupParagraph')}>
        <ChoiceGroup
          label={t('docxUiParagraphStyle')}
          value={selection.heading === null ? BODY : String(selection.heading)}
          options={[
            { value: BODY, label: t('docxUiBody') },
            ...headingLevels.map((level) => ({
              value: String(level),
              label: t('docxUiHeadingLevel', { level: number.format(level) }),
            })),
          ]}
          onChange={(value) =>
            run(() => commands.setHeading(value === BODY ? null : Number(value)))
          }
        />
        <ChoiceGroup
          label={t('docxUiAlignment')}
          value={selection.align}
          options={alignments.map(([value, label]) => ({ value, label: t(label) }))}
          onChange={(value) => run(() => commands.setAlign(value))}
        />
        <div className="docx-actions">
          <Button onClick={() => run(() => commands.indent())}>{t('docxUiIndent')}</Button>
          <Button onClick={() => run(() => commands.outdent())}>{t('docxUiOutdent')}</Button>
        </div>
      </Group>
      <Group label={t('fmtGroupText')}>
        <div className="docx-actions">
          <Button
            className="docx-toggle"
            aria-pressed={selection.strike}
            onClick={() => run(() => commands.toggleStrike())}
          >
            {t('strikethrough')}
          </Button>
          <Button onClick={() => run(() => commands.clearFormatting())}>
            {t('docxUiClearFormatting')}
          </Button>
        </div>
      </Group>
      <Group label={t('docxUiFontSize')}>
        <div className="docx-actions">
          <Button onClick={() => run(() => commands.setFontSize(null))}>
            {t('docxUiDefault')}
          </Button>
        </div>
        <div className="docx-sizes">
          <ChoiceGroup
            label={t('docxUiFontSize')}
            value={currentSize === null ? null : String(currentSize)}
            options={sizes.map((size) => ({
              value: String(size),
              label: <bdi>{number.format(size)} pt</bdi>,
            }))}
            onChange={(value) => run(() => commands.setFontSize(Number(value)))}
          />
        </div>
      </Group>
      <Group label={t('docxUiTextColor')}>
        <div className="docx-actions">
          <Button onClick={() => run(() => commands.setColor(null))}>{t('docxUiDefault')}</Button>
          {colors.map(([color, label]) => {
            colorStyle.color = color
            return (
              <Swatch
                key={color}
                label={t(label)}
                color={color}
                selected={currentColor === colorStyle.color}
                onSelect={() => run(() => commands.setColor(color))}
              />
            )
          })}
        </div>
      </Group>
    </>
  )
}

const MIN_TABLE_SIZE = 1

function TableSize({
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
    <div className="docx-table-size">
      <span className="docx-table-size-label" aria-hidden="true">
        {label}
      </span>
      <Stepper
        label={label}
        value={value}
        min={MIN_TABLE_SIZE}
        // the editor command caps the size
        max={Number.POSITIVE_INFINITY}
        onChange={setValue}
        decreaseLabel={less}
        increaseLabel={more}
        formatValue={(size) => new Intl.NumberFormat(lang).format(size)}
      />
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
    <div className="docx-panel" aria-busy={imageBusy}>
      <div className="docx-group">
        <TableSize
          label={t('docxUiRows')}
          less={t('docxUiFewerRows')}
          more={t('docxUiMoreRows')}
          value={rows}
          setValue={setRows}
        />
        <TableSize
          label={t('docxUiColumns')}
          less={t('docxUiFewerColumns')}
          more={t('docxUiMoreColumns')}
          value={columns}
          setValue={setColumns}
        />
      </div>
      <div className="docx-actions">
        <Button
          wide
          icon={<IconTable size={iconPx('m')} />}
          onClick={() => onTable(rows, columns)}
          disabled={imageBusy}
        >
          {t('insertTable')}
        </Button>
        <Button wide icon={<IconImage size={iconPx('m')} />} onClick={onImage} disabled={imageBusy}>
          {t('insertImage')}
        </Button>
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
    <ActionList
      items={[
        {
          id: 'docx-row-before',
          label: t('docxUiAddRowBefore'),
          icon: <IconTableInsert place="rowBefore" />,
          onSelect: () => run(() => commands.addRow('before')),
        },
        {
          id: 'docx-row-after',
          label: t('docxUiAddRowAfter'),
          icon: <IconTableInsert place="rowAfter" />,
          onSelect: () => run(() => commands.addRow('after')),
        },
        {
          id: 'docx-column-before',
          label: t('docxUiAddColumnBefore'),
          icon: <IconTableInsert place="columnBefore" />,
          onSelect: () => run(() => commands.addColumn('before')),
        },
        {
          id: 'docx-column-after',
          label: t('docxUiAddColumnAfter'),
          icon: <IconTableInsert place="columnAfter" />,
          onSelect: () => run(() => commands.addColumn('after')),
        },
        {
          id: 'docx-delete-row',
          label: t('docxUiDeleteRow'),
          icon: <IconTableDelete part="row" />,
          danger: true,
          onSelect: () => run(() => commands.deleteRow()),
        },
        {
          id: 'docx-delete-column',
          label: t('docxUiDeleteColumn'),
          icon: <IconTableDelete part="column" />,
          danger: true,
          onSelect: () => run(() => commands.deleteColumn()),
        },
        {
          id: 'docx-delete-table',
          label: t('docxUiDeleteTable'),
          icon: <IconTableDelete part="table" />,
          danger: true,
          onSelect: () => run(() => commands.deleteTable()),
        },
      ]}
    />
  )
}
