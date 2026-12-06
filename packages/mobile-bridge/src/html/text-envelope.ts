/**
 * The file-level facts of a text file (HTML, Markdown, plain text) that must survive
 * open -> edit -> save untouched: a leading UTF-8 BOM and the line ending. Editors only see the
 * body without a BOM and with LF line ends; the trailing newline stays in the body.
 * Same rule as the desktop HTML editor's `document/envelope.ts`, minus the trailing newline.
 */
export interface TextEnvelope {
  readonly bom: boolean
  readonly eol: '\n' | '\r\n'
}

/** The envelope of a new document or a session whose bytes were never read: body bytes as is. */
export const IDENTITY_TEXT_ENVELOPE: TextEnvelope = Object.freeze({ bom: false, eol: '\n' })

export interface ParsedTextEnvelope {
  /** No BOM, LF line ends. When `utf8` is false: decoded from the detected charset, view-only. */
  readonly body: string
  readonly envelope: TextEnvelope
  /** false: the bytes are not valid UTF-8; writing an edited body would change the encoding. */
  readonly utf8: boolean
  /** Detected encoding label (e.g. 'utf-8', 'euc-kr', 'utf-16le', 'utf-32le'). */
  readonly encoding: string
}

const BOM = '\uFEFF'

/** Maximum bytes inspected when scoring candidate legacy encodings on large files. */
const LEGACY_SAMPLE_BYTES = 64 * 1024

const LEGACY_CHARSETS = ['euc-kr', 'gb18030', 'shift_jis', 'big5', 'windows-1252'] as const

// The 700 most frequent Hangul syllables in general Korean prose (aligned with
// packages/xlsx-gateway/src/gateway/csv-import.ts); they cover >99% of syllables in real
// Korean text while GBK/Shift_JIS bytes misread as EUC-KR land mostly on hanja or rare syllables.
const COMMON_HANGUL = new Set(
  '이다는의에한로을하가서기은대지고사어으국를인도시년과적수자정구제있부리학교전나일주되해스장역경라었화들원아중만공상계와며성관문동등여그보개선' +
    '유식용세비영민위조명회했게터산분치연소면방반거통된울미발음생업재행법월단진육체간드러운우포피종요것였양르할차무당강모신데실작커후오마심프현료' +
    '물내트따병표설특남외초야점같른력각타축건권함본또술형출안천립많때준려두류별더래바예록카급입호평금매태근능임크향불추최레목환결약파독루및군노까' +
    '합말북속않광배석론열격니직히처았언품판컴퓨달험증키받악활령규곳철디련접질편알존람높메족든확집청복습량늘없감변헌승저졌필던율총토난새항채택럽져' +
    '골쓰버팀름측순페코란쟁네박송림탄올날범번린칙참션볼베줄퍼브온창책투견백맞뒤균쳐황패글겨절색쪽농랑담티플효누억객칭넘픽왔득너뜻워께징률왕써갈찰' +
    '얻협밀낮탐츠획례앙암벌돌탈테랜념램충큰났검논망혁취응착친밖삼층융잡될완곡궁즈김락갖휘폐킥극널걸넓컵애살럼블침클못맥훈탕꾸케머앞움길찾먹링센떤' +
    '므막롯텔잔맹빈잠폭닌런털엔혼봉빌옮손슬잘찬허륙팅몇숙압킨템좌뿐염좋떻풍즉렸빠겼핵촉갔놓느잉웨넷끝희켰덕첫틴볶익윤욱켜먼녹턴잇춘씨팔째퇴긴흐둘' +
    '낸홍힘괄둔흔흥몰맛풋휴척릴맡톤렵슈헤렇괴섭쇄혹씩끼콩뉴캐넣섰릉웃뀌렌븐쳤몽밍벨즘벽떨엄섬냉콘돈옥액읍혈떠묘옛헐눈텍숫덜킹렀붙략귀뉘쿠겪촌녀쓴' +
    '읽푸틀밝앗랐웠싸값롭뉜갑왜졸랫콜셈킬잎혀룬혜곤슷텐욕랍컨릭큼홈칼얼듬헬셀끌엑님델폴놀십몸칠짓짧춰셔빛좁촬낱삶땅붕맺엇힌빼낙됨썼멘궐죄핑즐돕핸' +
    '윈뢰짐룹멸탁겸답뤄싱봄켓굴춤롤곽죽흑쇼냈닥낳핀혔섞샤멀꽃흡듣쉬폰뜨쿨굽뛰옐곧맨됐벗돼빚섯늦컬꼽풀칸밤꺼멈팬앤즌튜낼짜깔렬낀눌깊뚜싼찍빨젠뽑톨',
)

function tryDecode(
  bytes: Uint8Array,
  charset: string,
  options: { fatal?: boolean; ignoreBOM?: boolean } = {},
): string | null {
  try {
    return new TextDecoder(charset, options).decode(bytes)
  } catch {
    return null
  }
}

/** Decodes UTF-32LE or UTF-32BE bytes (after BOM removal) into a JS string. */
function decodeUtf32(bytes: Uint8Array, littleEndian: boolean): string {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const parts: string[] = []
  const chunk: number[] = []
  const flush = () => {
    if (chunk.length > 0) {
      parts.push(String.fromCodePoint(...chunk))
      chunk.length = 0
    }
  }
  const usable = bytes.byteLength - (bytes.byteLength % 4)
  for (let i = 0; i < usable; i += 4) {
    const cp = view.getUint32(i, littleEndian)
    const valid = cp <= 0x10ffff && (cp < 0xd800 || cp > 0xdfff)
    chunk.push(valid ? cp : 0xfffd)
    if (chunk.length >= 4096) flush()
  }
  if (bytes.byteLength % 4 !== 0) chunk.push(0xfffd)
  flush()
  return parts.join('')
}

/**
 * Detects BOM-less ASCII/Latin UTF-16LE or UTF-16BE before strict UTF-8 runs, because NUL bytes
 * are valid UTF-8 and would otherwise open as editable text interleaved with `\0`.
 * All-NUL or balanced binary buffers return null so they are not misread as UTF-16.
 */
function sniffUtf16WithoutBom(bytes: Uint8Array): 'utf-16le' | 'utf-16be' | null {
  if (bytes.byteLength < 4 || bytes.byteLength % 2 !== 0) return null
  const limit = Math.min(bytes.byteLength, 2048)
  const pairs = Math.floor(limit / 2)
  let evenNul = 0
  let oddNul = 0
  let bothNul = 0
  let printableLe = 0
  let printableBe = 0
  for (let i = 0; i + 1 < limit; i += 2) {
    const b0 = bytes[i]!
    const b1 = bytes[i + 1]!
    if (b0 === 0 && b1 === 0) {
      bothNul += 1
      evenNul += 1
      oddNul += 1
      continue
    }
    if (b0 === 0) {
      evenNul += 1
      if (isAsciiTextByte(b1)) printableBe += 1
    } else if (b1 === 0) {
      oddNul += 1
      if (isAsciiTextByte(b0)) printableLe += 1
    }
  }
  if (bothNul === pairs) return null
  if (oddNul >= 2 && oddNul >= evenNul * 4 && printableLe / pairs >= 0.25) return 'utf-16le'
  if (evenNul >= 2 && evenNul >= oddNul * 4 && printableBe / pairs >= 0.25) return 'utf-16be'
  return null
}

function isAsciiTextByte(byte: number): boolean {
  return (byte >= 0x20 && byte <= 0x7e) || byte === 0x09 || byte === 0x0a || byte === 0x0d
}

/**
 * Slices a bounded window around the first non-ASCII byte so legacy encoding detection stays fast
 * on multi-megabyte files even when the file begins with a long ASCII header.
 */
function legacySampleWindow(bytes: Uint8Array): { slice: Uint8Array; truncated: boolean } {
  if (bytes.byteLength <= LEGACY_SAMPLE_BYTES) {
    return { slice: bytes, truncated: false }
  }
  let firstHigh = -1
  for (let i = 0; i < bytes.byteLength; i++) {
    if (bytes[i]! >= 0x80) {
      firstHigh = i
      break
    }
  }
  let start = 0
  if (firstHigh > 0) {
    // Walk back to the nearest ASCII boundary so a multi-byte character is never split at start.
    start = firstHigh
    while (start > 0 && bytes[start - 1]! >= 0x80) start -= 1
    // Keep up to 1 KiB of leading ASCII context if available.
    start = Math.max(0, start - 1024)
    while (start > 0 && bytes[start - 1]! >= 0x80) start -= 1
  }
  const end = Math.min(bytes.byteLength, start + LEGACY_SAMPLE_BYTES)
  return { slice: bytes.subarray(start, end), truncated: end < bytes.byteLength }
}

/**
 * Whether decoded text is clearly Korean: non-ASCII characters are overwhelmingly everyday Hangul
 * syllables with no C1 control garbage. Handles both full prose and short Korean titles/notes.
 */
function looksKorean(text: string, allowTrailingReplacement: boolean): boolean {
  let nonAscii = 0
  let hangul = 0
  let common = 0
  let replacements = 0
  let c1Controls = 0
  const chars = Array.from(text)
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i]!
    const code = ch.codePointAt(0) ?? 0
    if (code < 0x80) continue
    if (ch === '\uFFFD') {
      if (allowTrailingReplacement && i === chars.length - 1) continue
      replacements += 1
      continue
    }
    if (code >= 0x80 && code <= 0x9f) {
      c1Controls += 1
      continue
    }
    nonAscii += 1
    if (code < 0xac00 || code > 0xd7a3) continue
    hangul += 1
    if (COMMON_HANGUL.has(ch)) common += 1
  }
  if (replacements > 0 || c1Controls > 0 || nonAscii === 0) return false
  if (hangul >= 6) return hangul / nonAscii >= 0.8 && common / hangul >= 0.75
  // Short Korean files (e.g. a 2-character title) require every non-ASCII character to be common Hangul.
  return hangul >= 1 && hangul === nonAscii && common === hangul
}

/** Scores a decoded sample: valid CJK/ASCII rises; replacement and control bytes drop sharply. */
function scoreDecodedSample(text: string): number {
  let value = 0
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0
    if (ch === '\uFFFD') value -= 20
    else if (
      (code < 0x20 && ch !== '\n' && ch !== '\r' && ch !== '\t') ||
      (code >= 0x80 && code <= 0x9f)
    )
      value -= 10
    else if (code < 0x7f) value += 1
    // Half-width katakana is the signature of double-byte text misread as Shift_JIS.
    else if (code >= 0xff61 && code <= 0xff9f) value -= 2
    else if (
      (code >= 0x3000 && code <= 0x9fff) ||
      (code >= 0xac00 && code <= 0xd7af) ||
      (code >= 0xff00 && code <= 0xffef)
    )
      value += 2
  }
  return value
}

function decodeTextBytes(
  bytes: Uint8Array,
  preferredCharset?: string,
): { text: string; utf8: boolean; encoding: string } {
  if (bytes.byteLength === 0) return { text: '', utf8: true, encoding: 'utf-8' }

  // 1. UTF-8 BOM: keep leading U+FEFF so the envelope round-trips byte for byte.
  if (bytes.byteLength >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    const strict = tryDecode(bytes, 'utf-8', { fatal: true, ignoreBOM: true })
    if (strict !== null) return { text: strict, utf8: true, encoding: 'utf-8' }
  }

  // 2. UTF-32 BOMs must be checked before UTF-16LE (FF FE 00 00 starts with FF FE).
  if (
    bytes.byteLength >= 4 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xfe &&
    bytes[2] === 0x00 &&
    bytes[3] === 0x00
  ) {
    return { text: decodeUtf32(bytes.subarray(4), true), utf8: false, encoding: 'utf-32le' }
  }
  if (
    bytes.byteLength >= 4 &&
    bytes[0] === 0x00 &&
    bytes[1] === 0x00 &&
    bytes[2] === 0xfe &&
    bytes[3] === 0xff
  ) {
    return { text: decodeUtf32(bytes.subarray(4), false), utf8: false, encoding: 'utf-32be' }
  }

  // 3. UTF-16 BOMs.
  if (bytes.byteLength >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    const text = tryDecode(bytes.subarray(2), 'utf-16le')
    if (text !== null) return { text, utf8: false, encoding: 'utf-16le' }
  }
  if (bytes.byteLength >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    const text = tryDecode(bytes.subarray(2), 'utf-16be')
    if (text !== null) return { text, utf8: false, encoding: 'utf-16be' }
  }

  // 4. BOM-less UTF-16LE/BE (must run before strict UTF-8, which accepts NUL bytes).
  const bomlessUtf16 = sniffUtf16WithoutBom(bytes)
  if (bomlessUtf16 !== null) {
    const text = tryDecode(bytes, bomlessUtf16)
    if (text !== null) return { text, utf8: false, encoding: bomlessUtf16 }
  }

  // 5. Strict UTF-8 (editable path).
  const strictUtf8 = tryDecode(bytes, 'utf-8', { fatal: true, ignoreBOM: true })
  if (strictUtf8 !== null) return { text: strictUtf8, utf8: true, encoding: 'utf-8' }

  // 6. Legacy non-UTF-8 detection on a bounded sample window, then decode the full buffer once.
  const { slice, truncated } = legacySampleWindow(bytes)
  const preferred = preferredCharset?.trim().toLowerCase()

  if (
    !preferred ||
    preferred === 'euc-kr' ||
    tryDecode(slice, preferred, { fatal: true }) === null
  ) {
    const koreanSample = tryDecode(slice, 'euc-kr', { fatal: !truncated })
    if (koreanSample !== null && looksKorean(koreanSample, truncated)) {
      const full = tryDecode(bytes, 'euc-kr')
      if (full !== null) return { text: full, utf8: false, encoding: 'euc-kr' }
    }
  }

  const lossyUtf8Sample = tryDecode(slice, 'utf-8', { ignoreBOM: true }) ?? ''
  let bestCharset = 'utf-8'
  let bestScore = scoreDecodedSample(lossyUtf8Sample)

  const candidates: string[] = []
  if (preferred) candidates.push(preferred)
  if (bytes.byteLength >= 4 && bytes.byteLength % 2 === 0) {
    candidates.push('utf-16le', 'utf-16be')
  }
  for (const charset of LEGACY_CHARSETS) {
    if (!candidates.includes(charset)) candidates.push(charset)
  }

  for (const charset of candidates) {
    const sampleText = tryDecode(slice, charset)
    if (sampleText === null) continue
    const candidateScore = scoreDecodedSample(sampleText)
    if (candidateScore > bestScore) {
      bestScore = candidateScore
      bestCharset = charset
    }
  }

  if (bestCharset === 'utf-8') {
    return {
      text: tryDecode(bytes, 'utf-8', { ignoreBOM: true }) ?? '',
      utf8: false,
      encoding: 'utf-8',
    }
  }
  return {
    text: tryDecode(bytes, bestCharset) ?? '',
    utf8: false,
    encoding: bestCharset,
  }
}

function detectEol(raw: string): '\n' | '\r\n' {
  let crlf = 0
  let lf = 0
  for (let i = 0; i < raw.length; i++) {
    if (raw.charCodeAt(i) === 10) {
      if (i > 0 && raw.charCodeAt(i - 1) === 13) crlf += 1
      else lf += 1
    }
  }
  return crlf > lf ? '\r\n' : '\n'
}

export function parseTextEnvelope(
  bytes: Uint8Array,
  preferredCharset?: string,
): ParsedTextEnvelope {
  const { text, utf8, encoding } = decodeTextBytes(bytes, preferredCharset)
  const bom = text.startsWith(BOM)
  const raw = bom ? text.slice(1) : text
  const eol = detectEol(raw)
  const body = raw.includes('\r') ? raw.replace(/\r\n?/g, '\n') : raw
  return {
    body,
    envelope: { bom, eol },
    utf8,
    encoding,
  }
}

/** The bytes of `body` (LF line ends) in `envelope`: line ends re-applied, BOM put back. */
export function serializeTextEnvelope(body: string, envelope: TextEnvelope): Uint8Array {
  const lf = body.includes('\r') ? body.replace(/\r\n?/g, '\n') : body
  const withEol = envelope.eol === '\n' ? lf : lf.replace(/\n/g, envelope.eol)
  return new TextEncoder().encode(envelope.bom ? BOM + withEol : withEol)
}
