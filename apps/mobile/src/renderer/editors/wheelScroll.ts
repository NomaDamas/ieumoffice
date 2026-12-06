/**
 * Shared wheel normalization and accumulation helpers for mobile editors and
 * readers (iPad Magic Keyboard trackpad, Bluetooth mice, and desktop preview).
 */

/** Standard CSS pixels per line when a browser emits `DOM_DELTA_LINE` (deltaMode = 1). */
export const WHEEL_LINE_PX = 40
/** Fallback viewport extent (px) when a browser emits `DOM_DELTA_PAGE` (deltaMode = 2). */
export const WHEEL_PAGE_FALLBACK_PX = 600

/** Default accumulated travel (px) required to turn a page or slide. */
export const WHEEL_TURN_THRESHOLD_PX = 48
/** Gap (ms) after which an unfinished small-delta trackpad gesture resets. */
export const WHEEL_IDLE_RESET_MS = 280
/** Minimum time (ms) after a turn before another turn can fire. */
export const WHEEL_TURN_COOLDOWN_MS = 280

export interface WheelDeltaLike {
  readonly deltaX: number
  readonly deltaY: number
  readonly deltaMode?: number
}

export interface WheelViewportSize {
  readonly width?: number
  readonly height?: number
}

/**
 * Converts a `WheelEvent`'s `(deltaX, deltaY)` into CSS pixels regardless of
 * `deltaMode` (`DOM_DELTA_PIXEL`, `DOM_DELTA_LINE`, or `DOM_DELTA_PAGE`).
 */
export function normalizeWheelDelta(
  event: WheelDeltaLike,
  viewport?: WheelViewportSize,
): { readonly dx: number; readonly dy: number } {
  const mode = event.deltaMode ?? 0
  if (mode === 1) {
    return { dx: event.deltaX * WHEEL_LINE_PX, dy: event.deltaY * WHEEL_LINE_PX }
  }
  if (mode === 2) {
    const w = viewport?.width && viewport.width > 0 ? viewport.width : WHEEL_PAGE_FALLBACK_PX
    const h = viewport?.height && viewport.height > 0 ? viewport.height : WHEEL_PAGE_FALLBACK_PX
    return { dx: event.deltaX * w, dy: event.deltaY * h }
  }
  return { dx: event.deltaX, dy: event.deltaY }
}

/**
 * Picks the dominant scroll delta for a page/slide-turning surface.
 * Vertical deltas always advance forward when positive; horizontal deltas invert in RTL.
 */
export function dominantTurnDelta(dx: number, dy: number, rtl = false): number {
  if (Math.abs(dy) >= Math.abs(dx)) return dy
  return rtl ? -dx : dx
}

export interface WheelTurnAccumulatorOptions {
  readonly threshold?: number
  readonly idleResetMs?: number
  readonly cooldownMs?: number
}

export interface WheelTurnAccumulator {
  /** Feeds one normalized pixel delta at timestamp `nowMs`. Returns +1 / -1 on turn, else 0. */
  feed(deltaPx: number, nowMs: number): -1 | 0 | 1
  /** Clears accumulated travel while optionally keeping the post-turn cooldown active. */
  reset(options?: { readonly keepCooldown?: boolean }): void
}

/**
 * Accumulates small high-frequency trackpad wheel deltas (e.g. 2-4 px every 16 ms)
 * into clean discrete page/slide turns while keeping single-notch mouse wheels
 * (`~100 px`) responsive in one event.
 *
 * - Resets accumulated travel after an idle gap or immediate direction reversal.
 * - Suppresses trailing trackpad inertia right after a turn via `cooldownMs`.
 */
export function createWheelTurnAccumulator(
  options: WheelTurnAccumulatorOptions = {},
): WheelTurnAccumulator {
  const threshold = options.threshold ?? WHEEL_TURN_THRESHOLD_PX
  const idleResetMs = options.idleResetMs ?? WHEEL_IDLE_RESET_MS
  const cooldownMs = options.cooldownMs ?? WHEEL_TURN_COOLDOWN_MS

  let sum = 0
  let lastEventAt = -Infinity
  let lastTurnAt = -Infinity

  return {
    feed(deltaPx: number, nowMs: number): -1 | 0 | 1 {
      if (!Number.isFinite(deltaPx) || deltaPx === 0) return 0
      if (nowMs - lastEventAt > idleResetMs) {
        sum = 0
      }
      lastEventAt = nowMs

      if (nowMs - lastTurnAt < cooldownMs) {
        return 0
      }

      // Direction reversal drops residual travel in the opposite direction immediately.
      if (sum !== 0 && Math.sign(deltaPx) !== Math.sign(sum)) {
        sum = 0
      }

      sum += deltaPx
      if (Math.abs(sum) < threshold) return 0

      const step: -1 | 1 = sum > 0 ? 1 : -1
      sum = 0
      lastTurnAt = nowMs
      return step
    },
    reset(resetOptions) {
      sum = 0
      if (!resetOptions?.keepCooldown) {
        lastEventAt = -Infinity
        lastTurnAt = -Infinity
      }
    },
  }
}

export interface FractionalScroller {
  /**
   * Applies a (possibly sub-pixel) scroll delta to `target`, preserving fractional
   * remainders so integer-quantized `scrollTop`/`scrollLeft` (as in WebKit) never
   * drops small trackpad deltas to 0.
   */
  scrollBy(target: { scrollLeft: number; scrollTop: number }, dx: number, dy: number): boolean
  reset(): void
}

export function createFractionalScroller(): FractionalScroller {
  let remX = 0
  let remY = 0
  let lastX: number | null = null
  let lastY: number | null = null

  return {
    scrollBy(target, dx, dy) {
      if (!Number.isFinite(dx) && !Number.isFinite(dy)) return false
      const curX = target.scrollLeft
      const curY = target.scrollTop
      // Clear stale remainders if the container was scrolled externally.
      if (lastX !== null && Math.abs(curX - lastX) > 1) remX = 0
      if (lastY !== null && Math.abs(curY - lastY) > 1) remY = 0

      const totalX = (Number.isFinite(dx) ? dx : 0) + remX
      const totalY = (Number.isFinite(dy) ? dy : 0) + remY
      const applyX = Math.trunc(totalX)
      const applyY = Math.trunc(totalY)
      remX = totalX - applyX
      remY = totalY - applyY

      if (applyX !== 0) target.scrollLeft = curX + applyX
      if (applyY !== 0) target.scrollTop = curY + applyY

      const nextX = target.scrollLeft
      const nextY = target.scrollTop
      // Drop remainder against a scroll boundary so reversing direction does not lag.
      if (applyX !== 0 && nextX === curX) remX = 0
      if (applyY !== 0 && nextY === curY) remY = 0
      lastX = nextX
      lastY = nextY
      return nextX !== curX || nextY !== curY
    },
    reset() {
      remX = 0
      remY = 0
      lastX = null
      lastY = null
    },
  }
}
