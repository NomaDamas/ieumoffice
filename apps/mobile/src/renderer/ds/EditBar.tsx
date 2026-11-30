import type { PointerEvent, ReactNode } from 'react'

interface EditBarAction {
  readonly id: string
  /** Spoken name, and the shown text when there is no icon. */
  readonly label: string
  readonly icon?: ReactNode
  /** Show the text (`text`, else the label) beside the icon. */
  readonly showLabel?: boolean
  readonly text?: string
  readonly onPress: () => void
  readonly disabled?: boolean
  readonly tone?: 'default' | 'ai'
  readonly testId?: string
}

export type EditBarItem =
  | (EditBarAction & { readonly kind?: 'button' })
  | (EditBarAction & { readonly kind: 'toggle'; readonly pressed: boolean })
  | (EditBarAction & {
      readonly kind: 'disclosure'
      readonly expanded: boolean
      /** Id of the opened element, when it is in the document. */
      readonly controls?: string
    })
  | { readonly id: string; readonly kind: 'separator' }
  /** A slot for the caller's own control (an input, a color button). */
  | { readonly id: string; readonly kind: 'custom'; readonly content: ReactNode }

export type EditBarButtonItem = Extract<EditBarItem, EditBarAction>

/** One bar button, for bars that place their own inputs between the shared buttons. */
export function EditBarButton({ item }: { readonly item: EditBarButtonItem }) {
  const { id, label, icon, showLabel = false, text, onPress, disabled, tone, testId } = item
  const shown = showLabel || !icon
  const classes = ['ds-edit-bar-btn']
  if (shown) classes.push('ds-edit-bar-btn-text')
  if (tone === 'ai') classes.push('ds-edit-bar-btn-ai')
  return (
    <button
      type="button"
      className={classes.join(' ')}
      aria-label={label}
      title={label}
      aria-pressed={item.kind === 'toggle' ? item.pressed : undefined}
      aria-expanded={item.kind === 'disclosure' ? item.expanded : undefined}
      aria-controls={item.kind === 'disclosure' ? item.controls : undefined}
      disabled={disabled}
      onClick={onPress}
      data-item={id}
      data-testid={testId}
    >
      {icon}
      {shown && <span className="ds-edit-bar-label">{text ?? label}</span>}
    </button>
  )
}

function Items({ items }: { readonly items: readonly EditBarItem[] }) {
  return items.map((item) =>
    item.kind === 'separator' ? (
      <span
        key={item.id}
        className="ds-edit-bar-separator"
        role="separator"
        aria-orientation="vertical"
      />
    ) : item.kind === 'custom' ? (
      <span key={item.id} className="ds-edit-bar-slot">
        {item.content}
      </span>
    ) : (
      <EditBarButton key={item.id} item={item} />
    ),
  )
}

// The press must not move the focus (and the composing text) out of the document; inputs in
// a slot still take it.
function keepTextFocus(event: PointerEvent<HTMLElement>): void {
  if (event.target instanceof Element && event.target.closest('button')) event.preventDefault()
}

export interface EditBarProps {
  /** Spoken name of the bar. */
  readonly label: string
  /** The part that scrolls sideways. */
  readonly items: readonly EditBarItem[]
  /** Keeps its place at the end (insert, format, hide keyboard, AI). */
  readonly trailing?: readonly EditBarItem[]
  /** Keeps its place before the scrolling part (a formula input). */
  readonly leading?: ReactNode
  /** Sit above the on-screen keyboard (`--m-kb`). */
  readonly aboveKeyboard?: boolean
  readonly testId?: string
}

/** Editing bar at the bottom of the screen (or above the keyboard). */
export function EditBar({
  label,
  items,
  trailing,
  leading,
  aboveKeyboard = false,
  testId,
}: EditBarProps) {
  return (
    <div
      className={aboveKeyboard ? 'ds-edit-bar ds-edit-bar-above-keyboard' : 'ds-edit-bar'}
      role="toolbar"
      aria-label={label}
      onPointerDownCapture={keepTextFocus}
      data-testid={testId}
    >
      {leading}
      <div className="ds-edit-bar-scroll">
        <Items items={items} />
      </div>
      {trailing && <Items items={trailing} />}
    </div>
  )
}
