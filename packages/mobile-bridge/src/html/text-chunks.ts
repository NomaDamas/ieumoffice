import { decodeUtf32, detectTextEncodingHeader } from './text-envelope'

/** Nominal byte size of one virtualized chunk (multiple of 4 so UTF-16/UTF-32 align cleanly). */
export const DEFAULT_TEXT_CHUNK_BYTES = 16 * 1024

/** Files up to this byte size open inline (editable + rich Markdown); larger ones open chunked. */
export const DEFAULT_INLINE_TEXT_MAX_BYTES = 256 * 1024

const DBCS_ENCODINGS = new Set(['euc-kr', 'gb18030', 'shift_jis', 'big5'])
const DBCS_LOOKBACK_BYTES = 256

export interface TextChunkHeader {
  readonly encoding: string
  readonly bomBytes: number
  readonly utf8: boolean
}

export interface ChunkFetchPlan {
  readonly chunkIndex: number
  readonly nomStart: number
  readonly nomEnd: number
  readonly fetchStart: number
  readonly fetchLength: number
}

export interface MobileTextChunkSource {
  readonly totalBytes: number
  readonly encoding: string
  readonly utf8: boolean
  readonly chunkBytes: number
  readonly chunkCount: number
  readChunk(chunkIndex: number): Promise<string>
}

export function detectTextChunkHeader(
  prefixBytes: Uint8Array,
  totalBytes: number,
  preferredCharset?: string,
): TextChunkHeader {
  return detectTextEncodingHeader(prefixBytes, {
    truncated: totalBytes > prefixBytes.byteLength,
    preferredCharset,
  })
}

export function chunkCountFor(
  totalBytes: number,
  bomBytes: number,
  chunkBytes: number = DEFAULT_TEXT_CHUNK_BYTES,
): number {
  const payload = Math.max(0, totalBytes - bomBytes)
  return Math.max(1, Math.ceil(payload / chunkBytes))
}

/**
 * Computes the nominal chunk interval and minimal overlap padding needed to decode chunk
 * `chunkIndex` cleanly without splitting multi-byte characters or CRLF pairs across neighbors.
 */
export function planChunkFetch(
  chunkIndex: number,
  chunkBytes: number,
  totalBytes: number,
  header: TextChunkHeader,
): ChunkFetchPlan {
  const dataStart = header.bomBytes
  const nomStart = Math.min(totalBytes, dataStart + chunkIndex * chunkBytes)
  const nomEnd = Math.min(totalBytes, nomStart + chunkBytes)

  let lookback: number
  let lookahead: number
  const enc = header.encoding
  if (enc === 'utf-8') {
    lookback = nomStart > dataStart ? 1 : 0
    lookahead = 4
  } else if (enc === 'utf-16le' || enc === 'utf-16be') {
    lookback = nomStart > dataStart ? 3 : 0
    lookahead = 5
  } else if (enc === 'utf-32le' || enc === 'utf-32be') {
    lookback = nomStart > dataStart ? 4 : 0
    lookahead = 8
  } else if (DBCS_ENCODINGS.has(enc)) {
    lookback = nomStart > dataStart ? DBCS_LOOKBACK_BYTES : 0
    lookahead = 6
  } else {
    lookback = nomStart > dataStart ? 1 : 0
    lookahead = 1
  }

  const fetchStart = Math.max(dataStart, nomStart - lookback)
  const fetchEnd = Math.min(totalBytes, nomEnd + lookahead)
  return {
    chunkIndex,
    nomStart,
    nomEnd,
    fetchStart,
    fetchLength: Math.max(0, fetchEnd - fetchStart),
  }
}

function readU16(bytes: Uint8Array, offset: number, littleEndian: boolean): number {
  const b0 = bytes[offset]!
  const b1 = bytes[offset + 1]!
  return littleEndian ? b0 | (b1 << 8) : (b0 << 8) | b1
}

function readU32(bytes: Uint8Array, offset: number, littleEndian: boolean): number {
  const view = new DataView(bytes.buffer, bytes.byteOffset + offset, 4)
  return view.getUint32(0, littleEndian)
}

function isHighSurrogate(unit: number): boolean {
  return unit >= 0xd800 && unit <= 0xdbff
}

function isLowSurrogate(unit: number): boolean {
  return unit >= 0xdc00 && unit <= 0xdfff
}

/**
 * Deterministic multi-byte step width for DBCS legacy encodings starting at `pos`.
 * Both chunk `i - 1`'s end and chunk `i`'s start execute this exact walk from the nearest
 * preceding ASCII byte, guaranteeing that adjacent chunks partition the byte stream cleanly.
 */
function dbcsCharWidth(bytes: Uint8Array, pos: number, encoding: string): number {
  const b0 = bytes[pos]!
  if (b0 < 0x80) return 1
  if (encoding === 'shift_jis' && b0 >= 0xa1 && b0 <= 0xdf) return 1
  if (pos + 1 >= bytes.byteLength) return 1
  if (encoding === 'gb18030') {
    const b1 = bytes[pos + 1]!
    if (b1 >= 0x30 && b1 <= 0x39 && pos + 3 < bytes.byteLength) return 4
  }
  return 2
}

/** Finds the first character start at or after `relTarget` inside `bytes` for a DBCS encoding. */
function alignDbcsBoundary(bytes: Uint8Array, relTarget: number, encoding: string): number {
  if (relTarget <= 0) return 0
  if (relTarget >= bytes.byteLength) return bytes.byteLength
  // Walk back to the nearest ASCII byte (< 0x80) to re-synchronize character pairs.
  let anchor = relTarget - 1
  while (anchor > 0 && bytes[anchor]! >= 0x80) {
    anchor -= 1
  }
  let cursor = bytes[anchor]! < 0x80 ? anchor + 1 : anchor
  while (cursor < relTarget && cursor < bytes.byteLength) {
    cursor += dbcsCharWidth(bytes, cursor, encoding)
  }
  return Math.min(cursor, bytes.byteLength)
}

/**
 * Aligns a nominal boundary inside `fetchedBytes` to a character boundary using a symmetric
 * rule: any multi-byte character whose lead byte sits strictly before `relPos` belongs to the
 * preceding chunk, so both neighbors agree on the exact split byte.
 */
function alignBoundary(
  bytes: Uint8Array,
  relPos: number,
  absPos: number,
  header: TextChunkHeader,
  totalBytes: number,
): number {
  if (absPos <= header.bomBytes) return Math.max(0, relPos)
  if (absPos >= totalBytes) return Math.min(bytes.byteLength, relPos)

  const enc = header.encoding
  if (enc === 'utf-8') {
    let pos = relPos
    let skipped = 0
    while (pos < bytes.byteLength && skipped < 3 && (bytes[pos]! & 0xc0) === 0x80) {
      pos += 1
      skipped += 1
    }
    return pos
  }
  if (enc === 'utf-16le' || enc === 'utf-16be') {
    const littleEndian = enc === 'utf-16le'
    const odd = (absPos - header.bomBytes) % 2
    const pos = Math.min(bytes.byteLength, relPos + odd)
    if (pos >= 2 && pos + 1 < bytes.byteLength) {
      const prevUnit = readU16(bytes, pos - 2, littleEndian)
      const nextUnit = readU16(bytes, pos, littleEndian)
      if (isHighSurrogate(prevUnit) && isLowSurrogate(nextUnit)) {
        return pos + 2
      }
    }
    return pos
  }
  if (enc === 'utf-32le' || enc === 'utf-32be') {
    const rem = (absPos - header.bomBytes) % 4
    const advance = rem === 0 ? 0 : 4 - rem
    return Math.min(bytes.byteLength, relPos + advance)
  }
  if (DBCS_ENCODINGS.has(enc)) {
    return alignDbcsBoundary(bytes, relPos, enc)
  }
  return relPos
}

/** True when a CRLF pair was split right at `relPos` (`\r` immediately before, `\n` right at `relPos`). */
function isSplitCrlfAt(bytes: Uint8Array, relPos: number, encoding: string): boolean {
  if (encoding === 'utf-16le' || encoding === 'utf-16be') {
    const le = encoding === 'utf-16le'
    if (relPos < 2 || relPos + 1 >= bytes.byteLength) return false
    return readU16(bytes, relPos - 2, le) === 0x0d && readU16(bytes, relPos, le) === 0x0a
  }
  if (encoding === 'utf-32le' || encoding === 'utf-32be') {
    const le = encoding === 'utf-32le'
    if (relPos < 4 || relPos + 3 >= bytes.byteLength) return false
    return readU32(bytes, relPos - 4, le) === 0x0d && readU32(bytes, relPos, le) === 0x0a
  }
  if (relPos < 1 || relPos >= bytes.byteLength) return false
  return bytes[relPos - 1] === 0x0d && bytes[relPos] === 0x0a
}

function crlfLfWidth(encoding: string): number {
  if (encoding === 'utf-16le' || encoding === 'utf-16be') return 2
  if (encoding === 'utf-32le' || encoding === 'utf-32be') return 4
  return 1
}

function decodeByteSpan(bytes: Uint8Array, encoding: string): string {
  if (bytes.byteLength === 0) return ''
  if (encoding === 'utf-32le') return decodeUtf32(bytes, true)
  if (encoding === 'utf-32be') return decodeUtf32(bytes, false)
  try {
    return new TextDecoder(encoding, { ignoreBOM: true }).decode(bytes)
  } catch {
    return new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes)
  }
}

/**
 * Decodes the exact character-aligned slice owned by `plan.chunkIndex` from `fetchedBytes`
 * (which starts at `plan.fetchStart`). Concatenating all chunks reproduces the normalized text
 * of the whole file with no split characters, duplicates, or drops.
 */
export function decodeChunkSlice(
  fetchedBytes: Uint8Array,
  plan: ChunkFetchPlan,
  header: TextChunkHeader,
  totalBytes: number,
): string {
  const relNomStart = plan.nomStart - plan.fetchStart
  const relNomEnd = plan.nomEnd - plan.fetchStart

  let start = alignBoundary(fetchedBytes, relNomStart, plan.nomStart, header, totalBytes)
  let end = alignBoundary(fetchedBytes, relNomEnd, plan.nomEnd, header, totalBytes)

  // Keep a CRLF pair together in the chunk that owns the leading CR so no extra newline appears.
  const lfWidth = crlfLfWidth(header.encoding)
  if (plan.nomStart > header.bomBytes && isSplitCrlfAt(fetchedBytes, start, header.encoding)) {
    start += lfWidth
  }
  if (plan.nomEnd < totalBytes && isSplitCrlfAt(fetchedBytes, end, header.encoding)) {
    end += lfWidth
  }

  if (end <= start) return ''
  const span = fetchedBytes.subarray(start, Math.min(end, fetchedBytes.byteLength))
  const text = decodeByteSpan(span, header.encoding)
  return text.includes('\r') ? text.replace(/\r\n?/g, '\n') : text
}

/** Builds a random-access chunk reader backed by a byte-range fetcher. */
export function createTextChunkSource(options: {
  readonly header: TextChunkHeader
  readonly totalBytes: number
  readonly chunkBytes?: number
  readonly readRange: (offset: number, length: number) => Promise<Uint8Array>
}): MobileTextChunkSource {
  const chunkBytes = options.chunkBytes ?? DEFAULT_TEXT_CHUNK_BYTES
  const chunkCount = chunkCountFor(options.totalBytes, options.header.bomBytes, chunkBytes)
  return {
    totalBytes: options.totalBytes,
    encoding: options.header.encoding,
    utf8: options.header.utf8,
    chunkBytes,
    chunkCount,
    async readChunk(chunkIndex: number): Promise<string> {
      if (chunkIndex < 0 || chunkIndex >= chunkCount) return ''
      const plan = planChunkFetch(chunkIndex, chunkBytes, options.totalBytes, options.header)
      if (plan.fetchLength === 0) return ''
      const bytes = await options.readRange(plan.fetchStart, plan.fetchLength)
      return decodeChunkSlice(bytes, plan, options.header, options.totalBytes)
    },
  }
}
