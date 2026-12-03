/**
 * An opened PowerPoint deck for the mobile reader: the PC engine's model plus what a
 * reading screen asks of it (render data per slide, notes, hidden flag, plain text) and
 * the `blob:` URLs of the media those slides show. No UI here.
 *
 * The engine keeps every inflated zip part in its archive; this module keeps no reference
 * to the input bytes. Render data is cached per slide until `releaseSlide`, which also lets
 * go of that slide's media URLs. Load this module with a dynamic import: it pulls in the
 * engine.
 */
import {
  getSlideHidden,
  getSlideNotes,
  notesPathForSlide,
  openPptx,
  savePptx,
  setSlideNotes,
  type OpenedPptx,
} from '@genoffice/pptx-engine'
import { buildRenderSlide, type RenderSlide } from '@genoffice/pptx-render'
import { createSlideMediaStore, type SlideMediaStore } from './media'
import { hasPptxRedactionTrace } from './pptxRedaction'
import { slideText } from './text'

/** Why a deck did not open: over the engine's zip limits, or not a readable deck */
export type PptxOpenFailure = 'too-large' | 'damaged'

/** Thrown by `openDeck`; the screen shows its "cannot open" message for both reasons */
export class PptxOpenError extends Error {
  readonly reason: PptxOpenFailure
  constructor(reason: PptxOpenFailure, cause: unknown) {
    super(
      `pptx open failed (${reason}): ${cause instanceof Error ? cause.message : String(cause)}`,
      {
        cause,
      },
    )
    this.name = 'PptxOpenError'
    this.reason = reason
  }
}

/** Diff of package archive entries changed by one speaker-note write (null = absent part). */
export interface PptxArchivePatch {
  readonly before: ReadonlyMap<string, Uint8Array | null>
  readonly after: ReadonlyMap<string, Uint8Array | null>
}

export interface PptxDeck {
  readonly slideCount: number
  /** Slide size in EMU */
  readonly size: { readonly cx: number; readonly cy: number }
  /** Part path of a slide (ppt/slides/slideN.xml): the saved reading position's identity */
  slidePath(index: number): string
  /** Index of the slide with that part path, or -1 */
  indexOfPath(partPath: string): number
  /** Render data at that width (cached until released or asked at another width) */
  renderSlide(index: number, fitWidthPx: number): RenderSlide
  /** Drops the slide's render data and the media URLs only it holds */
  releaseSlide(index: number): void
  /** Speaker notes, lines separated by LF ('' when none) */
  slideNotes(index: number): string
  /**
   * Writes speaker notes for one slide (plain text, lines separated by LF). Refused (false)
   * for notes that carried a hidden-text mark when opened: see `marksAtOpen`.
   */
  setSlideNotes(index: number, text: string): boolean
  /**
   * Writes speaker notes and returns the exact archive entry diff (null if unchanged, failed,
   * or refused for notes that carried a hidden-text mark when opened)
   */
  editSlideNotes(index: number, text: string): PptxArchivePatch | null
  /** Applies a previously captured archive entry snapshot (null deletes a created part) */
  applyArchiveSnapshot(snapshot: ReadonlyMap<string, Uint8Array | null>): void
  /** Serializes the deck to .pptx bytes with the PC engine */
  saveBytes(): Promise<Uint8Array>
  /** Hidden in slide shows (<p:sld show="0">) */
  isHidden(index: number): boolean
  /** Text of the slide's boxes, tables and groups, one paragraph per line */
  slideText(index: number): string
  /** Raw XML of the slide part and of its notes part (null when absent), for the AI's redaction check */
  partXml(index: number): { readonly slide: string | null; readonly notes: string | null }
  /**
   * Hidden-text marks as the deck was opened, for the AI: whether the slide's notes part carried
   * any trace of a mark, and whether a part (slide or notes) that carried one has changed since.
   * The engine's notes writer drops the marks, so a changed part's words are no longer known
   * to be safe to send; for that reason notes marked when opened are never written here.
   */
  marksAtOpen(index: number): { readonly notesMarked: boolean; readonly markedPartChanged: boolean }
  /** Revokes every URL and drops the deck; later calls throw */
  dispose(): void
}

function openFailure(err: unknown): PptxOpenError {
  const message = err instanceof Error ? err.message : String(err)
  // The zip gates (engine and @genoffice/zip-gate) reject over-limit packages with this prefix
  return new PptxOpenError(/^zip rejected\b/.test(message) ? 'too-large' : 'damaged', err)
}

/** Opens a deck. Rejects with `PptxOpenError` when the engine refuses the bytes. */
export async function openDeck(bytes: Uint8Array): Promise<PptxDeck> {
  let opened: OpenedPptx
  try {
    opened = await openPptx(bytes)
  } catch (err) {
    throw openFailure(err)
  }
  return wrapDeck(opened)
}

function wrapDeck(source: OpenedPptx): PptxDeck {
  let opened: OpenedPptx | null = source
  let media: SlideMediaStore | null = createSlideMediaStore(source.archive)
  const renders = new Map<number, { widthPx: number; slide: RenderSlide }>()
  const texts = new Map<number, string>()
  // the parts as opened (references only: the engine replaces an entry's bytes when it writes it)
  const openedEntries = new Map(source.archive.entries)
  const openedTrace = new Map<string, boolean>()
  const markedAtOpen = (path: string | null): boolean => {
    if (path === null) return false
    let traced = openedTrace.get(path)
    if (traced === undefined) {
      const bytes = openedEntries.get(path)
      traced = bytes ? hasPptxRedactionTrace(new TextDecoder().decode(bytes)) : false
      openedTrace.set(path, traced)
    }
    return traced
  }
  const sameBytes = (a: Uint8Array | undefined, b: Uint8Array | undefined): boolean => {
    if (a === b) return true
    if (!a || !b || a.length !== b.length) return false
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
    return true
  }
  const slideCount = source.deck.slides.length
  const size = { cx: source.deck.size.cx, cy: source.deck.size.cy }

  const live = (): { opened: OpenedPptx; media: SlideMediaStore } => {
    if (!opened || !media) throw new Error('pptx deck is disposed')
    return { opened, media }
  }
  const slideAt = (index: number) => {
    const { opened } = live()
    const slide = Number.isInteger(index) ? opened.deck.slides[index] : undefined
    if (!slide) throw new RangeError(`slide index ${index} is outside 0..${slideCount - 1}`)
    return slide
  }

  // The engine rewrites a notes body with one run style and drops the hidden-text marks, so
  // notes that carried a mark when opened stay as they are on mobile
  const notesMarkedAtOpen = (slidePath: string): boolean =>
    markedAtOpen(notesPathForSlide(live().opened.archive, slidePath))

  return {
    slideCount,
    size,
    slidePath: (index) => slideAt(index).path,
    indexOfPath: (partPath) => live().opened.deck.slides.findIndex((s) => s.path === partPath),
    renderSlide(index, fitWidthPx) {
      const slide = slideAt(index)
      const cached = renders.get(index)
      if (cached && cached.widthPx === fitWidthPx) return cached.slide
      const { opened, media } = live()
      try {
        const render = buildRenderSlide(slide, opened.deck.size, {
          fitWidthPx,
          media: media.resolverFor(index),
          slideNo: index + 1,
        })
        renders.set(index, { widthPx: fitWidthPx, slide: render })
        return render
      } catch (err) {
        // A slide that cannot be drawn keeps nothing alive
        renders.delete(index)
        media.release(index)
        throw err
      }
    },
    releaseSlide(index) {
      renders.delete(index)
      media?.release(index)
    },
    slideNotes(index) {
      const slide = slideAt(index)
      // Some writers keep CR LF inside a note paragraph; lines are LF for display and search
      return getSlideNotes(live().opened.archive, slide.path).replace(/\r\n?/g, '\n')
    },
    setSlideNotes(index, text) {
      const slide = slideAt(index)
      if (notesMarkedAtOpen(slide.path)) return false
      return setSlideNotes(live().opened, index, text)
    },
    editSlideNotes(index, text) {
      const slide = slideAt(index)
      if (notesMarkedAtOpen(slide.path)) return null
      const { opened } = live()
      const prev = new Map(opened.archive.entries)
      if (!setSlideNotes(opened, index, text)) return null
      const before = new Map<string, Uint8Array | null>()
      const after = new Map<string, Uint8Array | null>()
      for (const [path, nextBytes] of opened.archive.entries) {
        const prevBytes = prev.get(path)
        if (prevBytes !== nextBytes) {
          before.set(path, prevBytes ?? null)
          after.set(path, nextBytes)
        }
      }
      for (const [path, prevBytes] of prev) {
        if (!opened.archive.entries.has(path)) {
          before.set(path, prevBytes)
          after.set(path, null)
        }
      }
      return before.size > 0 ? { before, after } : null
    },
    applyArchiveSnapshot(snapshot) {
      const { entries } = live().opened.archive
      for (const [path, bytes] of snapshot) {
        if (bytes === null) entries.delete(path)
        else entries.set(path, bytes)
      }
    },
    saveBytes() {
      return savePptx(live().opened)
    },
    isHidden: (index) => getSlideHidden(slideAt(index)),
    slideText(index) {
      const slide = slideAt(index)
      let text = texts.get(index)
      if (text === undefined) texts.set(index, (text = slideText(slide)))
      return text
    },
    partXml(index) {
      const slide = slideAt(index)
      const { archive } = live().opened
      const notesPath = notesPathForSlide(archive, slide.path)
      return {
        slide: archive.readText(slide.path),
        notes: notesPath ? archive.readText(notesPath) : null,
      }
    },
    marksAtOpen(index) {
      const slide = slideAt(index)
      const { archive } = live().opened
      const notesPath = notesPathForSlide(archive, slide.path)
      const changed = (path: string | null): boolean =>
        path !== null &&
        markedAtOpen(path) &&
        !sameBytes(openedEntries.get(path), archive.entries.get(path))
      // every notes part that was marked when opened counts, whichever slide points at it now
      let notesChanged = false
      for (const path of openedEntries.keys()) {
        if (/^ppt\/notesSlides\/[^/]+\.xml$/.test(path) && changed(path)) notesChanged = true
      }
      return {
        notesMarked: markedAtOpen(notesPath),
        markedPartChanged: changed(slide.path) || changed(notesPath) || notesChanged,
      }
    },
    dispose() {
      media?.dispose()
      media = null
      opened = null
      openedEntries.clear()
      renders.clear()
      texts.clear()
    },
  }
}
