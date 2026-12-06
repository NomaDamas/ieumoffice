import { describe, expect, it } from 'vitest'
import { createTextChunkSource, detectTextChunkHeader, detectTextEncodingHeader } from '../src/html'

function readAllChunks(
  fullBytes: Uint8Array,
  chunkBytes: number,
  probeBytes = Math.min(fullBytes.byteLength, 64 * 1024),
) {
  const probe = fullBytes.subarray(0, probeBytes)
  const header = detectTextChunkHeader(probe, fullBytes.byteLength)
  const source = createTextChunkSource({
    header,
    totalBytes: fullBytes.byteLength,
    chunkBytes,
    readRange: async (offset, length) =>
      fullBytes.subarray(offset, Math.min(fullBytes.byteLength, offset + length)),
  })
  return { header, source }
}

async function joinChunks(
  fullBytes: Uint8Array,
  chunkBytes: number,
  probeBytes?: number,
): Promise<{ encoding: string; chunkCount: number; chunks: string[]; joined: string }> {
  const { source } = readAllChunks(fullBytes, chunkBytes, probeBytes)
  const chunks: string[] = []
  for (let i = 0; i < source.chunkCount; i += 1) {
    chunks.push(await source.readChunk(i))
  }
  return {
    encoding: source.encoding,
    chunkCount: source.chunkCount,
    chunks,
    joined: chunks.join(''),
  }
}

describe('byte-range chunked text reader', () => {
  it('reassembles UTF-8 Korean, 4-byte emoji, and split CRLF across narrow chunk boundaries without loss', async () => {
    const text =
      '# 제목 테스트 🎉\r\n첫째 줄입니다 🚀\r\n둘째 줄 한글과 ASCII mixed 12345 😀\r\n셋째 줄 끝!\r\n'
    const bytes = new TextEncoder().encode(text)
    const expected = text.replace(/\r\n/g, '\n')

    for (const chunkBytes of [16, 17, 19, 23, 32]) {
      const result = await joinChunks(bytes, chunkBytes)
      expect(result.encoding).toBe('utf-8')
      expect(result.chunkCount).toBeGreaterThan(2)
      expect(result.joined).toBe(expected)
      expect(result.joined.includes('\uFFFD')).toBe(false)
    }
  })

  it('does not misclassify valid UTF-8 when the probe prefix truncates mid-character', () => {
    const text = '한글 문서입니다. '.repeat(20)
    const bytes = new TextEncoder().encode(text)
    // Cut right inside a 3-byte Korean UTF-8 character (not on a code-point boundary).
    const cut = 17
    const header = detectTextEncodingHeader(bytes.subarray(0, cut), { truncated: true })
    expect(header.encoding).toBe('utf-8')
    expect(header.utf8).toBe(true)
  })

  it('reassembles EUC-KR Korean prose across arbitrary odd and even chunk boundaries', async () => {
    // EUC-KR bytes for a Korean sentence repeated so chunks split mid-character
    const sentence = [
      0xbe, 0xc8, 0xb3, 0xe7, 0xc7, 0xcf, 0xbc, 0xbc, 0xbf, 0xe4, 0x2e, 0x20, 0xc7, 0xd1, 0xb1,
      0xb9, 0xbe, 0xee, 0x20, 0xb9, 0xae, 0xbc, 0xad, 0xc0, 0xd4, 0xb4, 0xcf, 0xb4, 0xd9, 0x2e,
      0x0d, 0x0a,
    ]
    const bytes = new Uint8Array([...sentence, ...sentence, ...sentence, ...sentence])
    const expected = '안녕하세요. 한국어 문서입니다.\n'.repeat(4)

    for (const chunkBytes of [15, 16, 19, 25]) {
      const result = await joinChunks(bytes, chunkBytes)
      expect(result.encoding).toBe('euc-kr')
      expect(result.joined).toBe(expected)
      expect(result.joined.includes('\uFFFD')).toBe(false)
    }
  })

  it('reassembles UTF-16LE and UTF-16BE with BOM and surrogate-pair emoji across chunk boundaries', async () => {
    const text = 'UTF-16 한글 테스트 🎉🚀\r\nSecond line 😀\r\nThird line 끝!\r\n'
    const expected = text.replace(/\r\n/g, '\n')
    const leBody = Buffer.from(text, 'utf16le')
    const leWithBom = new Uint8Array([0xff, 0xfe, ...leBody])

    const beBody = Buffer.alloc(leBody.length)
    for (let i = 0; i < leBody.length; i += 2) {
      beBody[i] = leBody[i + 1]!
      beBody[i + 1] = leBody[i]!
    }
    const beWithBom = new Uint8Array([0xfe, 0xff, ...beBody])

    for (const chunkBytes of [15, 16, 18, 21]) {
      const le = await joinChunks(leWithBom, chunkBytes)
      expect(le.encoding).toBe('utf-16le')
      expect(le.joined).toBe(expected)

      const be = await joinChunks(beWithBom, chunkBytes)
      expect(be.encoding).toBe('utf-16be')
      expect(be.joined).toBe(expected)
    }
  })

  it('reassembles UTF-32LE and UTF-32BE with BOM across non-multiple-of-4 chunk boundaries', async () => {
    const cps = Array.from('한글A🎉\r\n끝!\n', (ch) => ch.codePointAt(0)!)
    const le = new Uint8Array(4 + cps.length * 4)
    le.set([0xff, 0xfe, 0x00, 0x00], 0)
    const leView = new DataView(le.buffer)
    cps.forEach((cp, i) => leView.setUint32(4 + i * 4, cp, true))

    const be = new Uint8Array(4 + cps.length * 4)
    be.set([0x00, 0x00, 0xfe, 0xff], 0)
    const beView = new DataView(be.buffer)
    cps.forEach((cp, i) => beView.setUint32(4 + i * 4, cp, false))

    const expected = '한글A🎉\n끝!\n'
    for (const chunkBytes of [10, 13, 16]) {
      const resLe = await joinChunks(le, chunkBytes)
      expect(resLe.encoding).toBe('utf-32le')
      expect(resLe.joined).toBe(expected)

      const resBe = await joinChunks(be, chunkBytes)
      expect(resBe.encoding).toBe('utf-32be')
      expect(resBe.joined).toBe(expected)
    }
  })

  it('splits a long single-line file into bounded chunks without merging into one node', async () => {
    const longLine = 'A'.repeat(100_000)
    const bytes = new TextEncoder().encode(longLine)
    const result = await joinChunks(bytes, 16 * 1024)
    expect(result.chunkCount).toBe(Math.ceil(100_000 / (16 * 1024)))
    expect(result.chunks.every((c) => c.length <= 16 * 1024)).toBe(true)
    expect(result.joined).toBe(longLine)
  })
})
