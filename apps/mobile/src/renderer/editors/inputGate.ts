/** Input of a frame that is closed for a while. */
export interface ClosedInput {
  /** Nothing has been let in since it was closed. */
  held(): boolean
  release(): void
}

/** Keeps input out of an editor's frame while its bytes are made and it is taken down. */
export interface InputGate {
  /** The frame is loaded (anew): what was closed before counts no more. */
  attach(frameWindow: Window): () => void
  isClosed(): boolean
  /** Lets a composition end, then closes; null when it does not end. */
  close(): Promise<ClosedInput | null>
  /** Opens, whoever closed it. */
  open(): void
}

const COMPOSITION_END_MS = 1000

const INPUT_EVENTS = [
  'beforeinput',
  'input',
  'change',
  'keydown',
  'keypress',
  'compositionstart',
  'compositionupdate',
  'compositionend',
  'paste',
  'cut',
  'drop',
  'mousedown',
  'pointerdown',
  'dblclick',
  'contextmenu',
] as const

export function createInputGate(): InputGate {
  let closed: object | null = null
  let composing = false
  let compositionEnded: (() => void) | null = null
  let frame: Window | null = null

  const blur = () => {
    const focused = frame?.document.activeElement as { blur?: () => void } | null | undefined
    focused?.blur?.()
  }
  const onInput = (event: Event) => {
    if (!closed) return
    event.preventDefault()
    event.stopImmediatePropagation()
  }
  const onFocus = () => {
    if (closed) blur()
  }
  const onCompositionStart = () => {
    if (!closed) composing = true
  }
  const onCompositionEnd = () => {
    composing = false
    compositionEnded?.()
  }
  const reset = () => {
    closed = null
    composing = false
    compositionEnded?.()
  }

  return {
    attach(frameWindow) {
      frame = frameWindow
      reset()
      // on the window: ahead of the editor's own listeners
      frameWindow.addEventListener('compositionstart', onCompositionStart, true)
      frameWindow.addEventListener('compositionend', onCompositionEnd, true)
      frameWindow.addEventListener('focusin', onFocus, true)
      for (const name of INPUT_EVENTS) frameWindow.addEventListener(name, onInput, true)
      return () => {
        frameWindow.removeEventListener('compositionstart', onCompositionStart, true)
        frameWindow.removeEventListener('compositionend', onCompositionEnd, true)
        frameWindow.removeEventListener('focusin', onFocus, true)
        for (const name of INPUT_EVENTS) frameWindow.removeEventListener(name, onInput, true)
        if (frame !== frameWindow) return
        frame = null
        reset()
      }
    },
    isClosed: () => closed !== null,
    async close() {
      if (composing) {
        let timer: ReturnType<typeof setTimeout> | undefined
        const ended = new Promise<void>((resolve) => {
          compositionEnded = resolve
          timer = setTimeout(resolve, COMPOSITION_END_MS)
        })
        blur()
        await ended
        clearTimeout(timer)
        compositionEnded = null
        // its last input event comes right after it
        await new Promise((resolve) => setTimeout(resolve, 0))
        if (composing) return null
      }
      const own = {}
      closed = own
      blur()
      return {
        held: () => closed === own,
        release: () => {
          if (closed === own) closed = null
        },
      }
    },
    open() {
      closed = null
    },
  }
}
