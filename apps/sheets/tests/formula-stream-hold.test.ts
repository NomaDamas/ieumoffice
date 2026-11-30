/**
 * The formula stream hold vetoes Univer's calculation kick-off while file
 * chunks land and releases one merged cycle afterwards; the flush must only
 * dispatch when the accumulated dirty data actually holds something.
 */
import { describe, expect, it, vi } from 'vitest'

import {
  disposeFormulaStreamHold,
  FORMULA_STREAM_HOLD_MS,
  hasDirtyData,
  installFormulaStreamHold,
  requestFullRecalcAfterStream,
} from '../src/renderer/formula-stream-hold'
import type { UniverRuntime } from '../src/renderer/univer-state'

describe('hasDirtyData', () => {
  it('treats empty maps and arrays as nothing to calculate', () => {
    expect(hasDirtyData(undefined)).toBe(false)
    expect(
      hasDirtyData({
        dirtyRanges: [],
        dirtyNameMap: {},
        dirtyDefinedNameMap: {},
        dirtyUnitFeatureMap: {},
        clearDependencyTreeCache: {},
        forceCalculation: false,
      }),
    ).toBe(false)
  })

  it('detects ranges, name maps and the force flag', () => {
    expect(hasDirtyData({ dirtyRanges: [{ unitId: 'u', sheetId: 's', range: {} }] })).toBe(true)
    expect(hasDirtyData({ dirtyNameMap: { u: { s: true } } })).toBe(true)
    expect(hasDirtyData({ forceCalculation: true })).toBe(true)
  })
})

it('clears a scheduled formula flush before the mobile runtime is disposed', async () => {
  vi.useFakeTimers()
  try {
    const disposeBefore = vi.fn()
    const disposeAfter = vi.fn()
    const get = vi.fn(() => ({
      beforeCommandExecuted: () => ({ dispose: disposeBefore }),
      onCommandExecuted: () => ({ dispose: disposeAfter }),
    }))
    const runtime = { univer: { __getInjector: () => ({ get }) } } as unknown as UniverRuntime
    installFormulaStreamHold(runtime)
    requestFullRecalcAfterStream()
    expect(vi.getTimerCount()).toBe(1)
    disposeFormulaStreamHold(runtime)
    await vi.advanceTimersByTimeAsync(FORMULA_STREAM_HOLD_MS + 20)
    expect(get).toHaveBeenCalledTimes(1)
    expect(disposeBefore).toHaveBeenCalledTimes(1)
    expect(disposeAfter).toHaveBeenCalledTimes(1)
  } finally {
    vi.useRealTimers()
  }
})
