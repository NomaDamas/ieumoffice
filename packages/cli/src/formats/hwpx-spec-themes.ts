export type HwpxPresetName = 'formal' | 'refined' | 'casual' | 'plain'

export interface HwpxPreset {
  readonly name: HwpxPresetName
  readonly widthMm: number
  readonly color: {
    readonly ink: string
    readonly text: string
    readonly muted: string
    readonly accent: string
    readonly accent2: string
    readonly line: string
    readonly headFill: string
    readonly tint: string
    readonly plate: string
  }
  readonly size: {
    readonly body: number
    readonly table: number
    readonly chapter: number
    readonly section: number
    readonly sub: number
  }
  readonly line: {
    readonly body: number
    readonly bullet: number
    readonly table: number
  }
  readonly font: {
    readonly body: string
    readonly head: string
    readonly display: string
    readonly num: string
    readonly table: string
  }
  readonly bullet: string
  readonly outlineMarks: readonly [string, string, string, string]
  readonly defaultTheme: string | null
  readonly coverStyle: 'classic' | 'editorial' | 'art' | 'band'
  readonly tableStyle: 'grid' | 'open' | 'band'
}

export interface HwpxFontSet {
  readonly body: string
  readonly head: string
  readonly display: string
  readonly num: string
  readonly table: string
}

export interface ResolvedHwpxTheme {
  readonly primary: string
  readonly accent: string
  readonly series: readonly [string, string, string, string]
  readonly headFill: string
  readonly tint: string
  readonly line: string
  readonly plate: string
}

export const HWPX_THEMES: Readonly<Record<string, readonly [string, string, string, string]>> = {
  'navy-amber': ['#1D4E89', '#C8651B', '#2F8560', '#7B4C9C'],
  'indigo-vermilion': ['#33407A', '#D2462F', '#2B8579', '#B0507A'],
  'slate-lime': ['#334E5C', '#7A9A2E', '#D08A2E', '#4C78B0'],
  'teal-coral': ['#0F6E6E', '#D2593F', '#7C4F9A', '#3F64A8'],
  'monochrome-blue': ['#1E3A68', '#3F6FB0', '#2E8BB8', '#5C7A99'],
  'emerald-gold': ['#0F7A5C', '#C49A2C', '#2B4A7A', '#9C3A4E'],
  'graphite-mint': ['#3A4048', '#2FA187', '#4E7DB8', '#D29A2A'],
  'nordic-sand': ['#3D5A80', '#B98B54', '#6A8B5B', '#B5614A'],
  clubroom: ['#2B2F36', '#B8862B', '#8C2F39', '#2F6670'],
  'hidden-gem': ['#3C6E64', '#A65060', '#B98A2E', '#34507A'],
  'plum-gold': ['#5B3A6E', '#C9962B', '#2E7A8A', '#BC5468'],
  'cool-persimmon': ['#2F6DB5', '#E0573A', '#3E9C82', '#6B3A6E'],
  'wasabi-plum': ['#5E2D6B', '#8DB33A', '#3E6E8E', '#D9634A'],
  mermaid: ['#12807C', '#2A9DBF', '#8A6BC0', '#D9637E'],
  'tangerine-disco': ['#5B3FA0', '#F07C24', '#C2407A', '#1E8C86'],
  'mocha-mousse': ['#8A5A44', '#6E8B6A', '#5D7CA0', '#C06C73'],
  'warm-mahogany': ['#7A2E24', '#C08A3E', '#6C7A3A', '#3C6E72'],
  'cobalt-tangerine': ['#2A55C8', '#EA7A1E', '#23A08A', '#C2407A'],
  'lavender-lime': ['#7357C4', '#7CA824', '#2B8BC8', '#E2795A'],
  'mint-coral': ['#139A85', '#EE6352', '#D9A21B', '#4A55B5'],
  'berry-sky': ['#B4366E', '#2C86C9', '#E0A21A', '#3D9A54'],
  'citrus-pop': ['#5DA12F', '#F08A1C', '#1F9CC0', '#D23F6A'],
  'peach-fuzz': ['#E07F60', '#44556E', '#7A9A6E', '#9A7CB8'],
  'neo-mint': ['#24375F', '#3CB79A', '#F06B5B', '#7B5CC9'],
  winter: ['#2C5F8A', '#D9822B', '#3C8C83', '#B5507A'],
  autumn: ['#B04A2C', '#2F6F5E', '#6A7425', '#55679E'],
  forest: ['#2E7D5B', '#D99A2B', '#3A72AE', '#C25A47'],
  'terracotta-sage': ['#B5573A', '#6E8B6A', '#C9962B', '#4F6E8E'],
  dancheong: ['#1F7A6E', '#C8452F', '#D2A12E', '#2D4A8A'],
  obangsaek: ['#1F5AA6', '#C8372D', '#D9A520', '#2B2B2B'],
  'hanji-seal': ['#2E3136', '#B52F2A', '#4F9A8C', '#2F4E7A'],
  'celadon-clay': ['#2F7A6E', '#A65B3A', '#4A6A9A', '#8E6AA8'],
}

export const HWPX_FONT_SETS: Readonly<Record<string, HwpxFontSet>> = {
  classic: {
    body: '함초롬바탕',
    head: '한컴 윤고딕 250',
    display: 'HY헤드라인M',
    num: 'HY헤드라인M',
    table: '한컴 윤고딕 230',
  },
  modern: {
    body: '한컴 윤고딕 230',
    head: '한컴 윤고딕 250',
    display: '한컴 윤고딕 250',
    num: '한컴 윤고딕 250',
    table: '한컴 윤고딕 230',
  },
  impact: {
    body: '한컴 윤고딕 230',
    head: '한컴 윤고딕 760',
    display: '한컴 윤고딕 760',
    num: '한컴 윤고딕 760',
    table: '한컴 윤고딕 230',
  },
  friendly: {
    body: '한컴산뜻돋움',
    head: '한컴 말랑말랑 Bold',
    display: '한컴 말랑말랑 Bold',
    num: '한컴 말랑말랑 Bold',
    table: '한컴산뜻돋움',
  },
  humanist: {
    body: '한컴 윤체 L',
    head: '한컴 윤체 B',
    display: '한컴 윤체 B',
    num: '한컴 윤체 B',
    table: '한컴 윤체 L',
  },
  myeongjo: {
    body: '휴먼명조',
    head: 'HY견명조',
    display: 'HY견명조',
    num: 'HY견명조',
    table: '함초롬바탕',
  },
  press: {
    body: 'HY신명조',
    head: 'HY견고딕',
    display: 'HY헤드라인M',
    num: 'HY헤드라인M',
    table: 'HY중고딕',
  },
  round: {
    body: '한컴산뜻돋움',
    head: '휴먼둥근헤드라인',
    display: '휴먼둥근헤드라인',
    num: '휴먼둥근헤드라인',
    table: '한컴산뜻돋움',
  },
  poster: {
    body: '함초롬돋움',
    head: 'HY견고딕',
    display: '휴먼엑스포',
    num: '휴먼엑스포',
    table: '함초롬돋움',
  },
  sturdy: {
    body: '한컴산뜻돋움',
    head: '양재튼튼체B',
    display: '양재튼튼체B',
    num: '양재튼튼체B',
    table: '한컴산뜻돋움',
  },
  handwrite: {
    body: '한컴산뜻돋움',
    head: 'HY엽서M',
    display: 'HY엽서M',
    num: 'HY엽서M',
    table: '한컴산뜻돋움',
  },
  heritage: {
    body: '함초롬바탕',
    head: 'HY견명조',
    display: 'HY궁서B',
    num: 'HY견명조',
    table: '함초롬바탕',
  },
  basic: {
    body: '함초롬바탕',
    head: '함초롬돋움',
    display: '함초롬돋움',
    num: '함초롬돋움',
    table: '함초롬돋움',
  },
}

export const HWPX_PRESETS: Readonly<Record<HwpxPresetName, HwpxPreset>> = {
  formal: {
    name: 'formal',
    widthMm: 180,
    color: {
      ink: '#16233B',
      text: '#222222',
      muted: '#5A6577',
      accent: '#17396B',
      accent2: '#3F5F8C',
      line: '#98A8C0',
      headFill: '#E3E7ED',
      tint: '#F1F3F6',
      plate: '#E3E7ED',
    },
    size: { body: 9.8, table: 9.0, chapter: 14.5, section: 11.5, sub: 10.0 },
    line: { body: 155, bullet: 150, table: 135 },
    font: HWPX_FONT_SETS.classic!,
    bullet: '▸',
    outlineMarks: ['□', '○', '-', '·'],
    defaultTheme: 'navy-amber',
    coverStyle: 'classic',
    tableStyle: 'grid',
  },
  refined: {
    name: 'refined',
    widthMm: 180,
    color: {
      ink: '#1A1A1A',
      text: '#262626',
      muted: '#595959',
      accent: '#0B5C6B',
      accent2: '#0B5C6B',
      line: '#9A9A9A',
      headFill: '#F2F2F2',
      tint: '#F4F6F6',
      plate: '#F2F2F2',
    },
    size: { body: 10.0, table: 9.2, chapter: 17.0, section: 12.8, sub: 10.8 },
    line: { body: 162, bullet: 156, table: 140 },
    font: HWPX_FONT_SETS.modern!,
    bullet: '▪',
    outlineMarks: ['■', '-', '·', '·'],
    defaultTheme: 'teal-coral',
    coverStyle: 'editorial',
    tableStyle: 'open',
  },
  casual: {
    name: 'casual',
    widthMm: 180,
    color: {
      ink: '#1F2D2A',
      text: '#262B2A',
      muted: '#4F5A56',
      accent: '#1E7A5A',
      accent2: '#C4541A',
      line: '#BFCBC5',
      headFill: '#E3F1EA',
      tint: '#F1F7F3',
      plate: '#E3F1EA',
    },
    size: { body: 10.0, table: 9.2, chapter: 15.0, section: 11.8, sub: 10.2 },
    line: { body: 160, bullet: 154, table: 140 },
    font: HWPX_FONT_SETS.friendly!,
    bullet: '●',
    outlineMarks: ['●', '○', '-', '·'],
    defaultTheme: 'forest',
    coverStyle: 'art',
    tableStyle: 'band',
  },
  plain: {
    name: 'plain',
    widthMm: 180,
    color: {
      ink: '#111111',
      text: '#111111',
      muted: '#4D4D4D',
      accent: '#222222',
      accent2: '#444444',
      line: '#888888',
      headFill: '#E6E6E6',
      tint: '#F2F2F2',
      plate: '#E6E6E6',
    },
    size: { body: 9.8, table: 9.0, chapter: 14.0, section: 11.5, sub: 10.0 },
    line: { body: 155, bullet: 150, table: 135 },
    font: HWPX_FONT_SETS.basic!,
    bullet: '-',
    outlineMarks: ['○', '-', '·', '·'],
    defaultTheme: null,
    coverStyle: 'band',
    tableStyle: 'grid',
  },
}

function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)))
}

function parseHex(hex: string): [number, number, number] {
  const clean = hex.replace(/^#/, '').trim()
  if (clean.length !== 6) return [29, 78, 137]
  return [
    Number.parseInt(clean.slice(0, 2), 16),
    Number.parseInt(clean.slice(2, 4), 16),
    Number.parseInt(clean.slice(4, 6), 16),
  ]
}

function toHex(r: number, g: number, b: number): string {
  return `#${clampByte(r).toString(16).padStart(2, '0')}${clampByte(g).toString(16).padStart(2, '0')}${clampByte(b).toString(16).padStart(2, '0')}`.toUpperCase()
}

export function tintHex(hex: string, amount: number): string {
  const [r, g, b] = parseHex(hex)
  return toHex(r + (255 - r) * amount, g + (255 - g) * amount, b + (255 - b) * amount)
}

function relativeLum(hex: string): number {
  const [r, g, b] = parseHex(hex)
  const lin = (c: number) => {
    const v = c / 255
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}

export function contrastOnWhite(hex: string): number {
  return 1.05 / (relativeLum(hex) + 0.05)
}

export function deepenForWhiteText(hex: string, minContrast = 4.8): string {
  let [r, g, b] = parseHex(hex)
  let current = toHex(r, g, b)
  for (let step = 0; step < 32 && contrastOnWhite(current) < minContrast; step += 1) {
    r *= 0.9
    g *= 0.9
    b *= 0.9
    current = toHex(r, g, b)
  }
  return current
}

export function resolveHwpxTheme(
  theme: string | readonly [string, string] | null | undefined,
  preset: HwpxPreset = HWPX_PRESETS.formal,
): ResolvedHwpxTheme {
  let raw: readonly [string, string, string, string]
  if (Array.isArray(theme) && theme.length >= 2) {
    const p = theme[0]!
    const a = theme[1]!
    raw = [p, a, tintHex(p, 0.22), tintHex(a, 0.22)]
  } else if (typeof theme === 'string' && theme in HWPX_THEMES) {
    raw = HWPX_THEMES[theme]!
  } else if (preset.defaultTheme && preset.defaultTheme in HWPX_THEMES) {
    raw = HWPX_THEMES[preset.defaultTheme]!
  } else {
    raw = [preset.color.accent, preset.color.accent2, '#555555', '#777777']
  }

  const primary = deepenForWhiteText(raw[0], 4.8)
  const accent = deepenForWhiteText(raw[1], 4.6)
  const s3 = deepenForWhiteText(raw[2], 4.6)
  const s4 = deepenForWhiteText(raw[3], 4.6)

  return {
    primary,
    accent,
    series: [primary, accent, s3, s4],
    headFill: tintHex(primary, 0.86),
    tint: tintHex(primary, 0.93),
    line: tintHex(primary, 0.58),
    plate: tintHex(primary, 0.88),
  }
}
