import { dumpHwpxText } from './hwp-audit'

export interface HwpTextChange {
  readonly kind: 'added' | 'removed' | 'changed'
  readonly line: number
  readonly before?: string
  readonly after?: string
}

export interface HwpTextDiff {
  readonly identical: boolean
  readonly changedCount: number
  readonly beforeLines: number
  readonly afterLines: number
  readonly changes: readonly HwpTextChange[]
}

export async function diffHwpxText(
  beforeBytes: Uint8Array,
  afterBytes: Uint8Array,
): Promise<HwpTextDiff> {
  const [beforeText, afterText] = await Promise.all([
    dumpHwpxText(beforeBytes),
    dumpHwpxText(afterBytes),
  ])
  const before = beforeText ? beforeText.split('\n') : []
  const after = afterText ? afterText.split('\n') : []
  const changes: HwpTextChange[] = []

  const maxLen = Math.max(before.length, after.length)
  for (let i = 0; i < maxLen; i += 1) {
    const a = before[i]
    const b = after[i]
    if (a === b) continue
    if (a === undefined && b !== undefined) {
      changes.push({ kind: 'added', line: i + 1, after: b })
    } else if (a !== undefined && b === undefined) {
      changes.push({ kind: 'removed', line: i + 1, before: a })
    } else if (a !== undefined && b !== undefined) {
      changes.push({ kind: 'changed', line: i + 1, before: a, after: b })
    }
  }

  return {
    identical: changes.length === 0,
    changedCount: changes.length,
    beforeLines: before.length,
    afterLines: after.length,
    changes,
  }
}
