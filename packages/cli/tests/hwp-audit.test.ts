import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import JSZip from 'jszip'
import { describe, expect, it } from 'vitest'
import { run, tempDir } from './helpers'
import { auditHwpx, dumpHwpxText } from '../src/formats/hwp-audit'
import { diffHwpxText } from '../src/formats/hwp-diff'
import { parseXml, serializeXml } from '../src/formats/hwp-xml'

const HEADER_BASE = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<hh:head xmlns:hh="http://www.hancom.co.kr/hwpml/2011/head" xmlns:hc="http://www.hancom.co.kr/hwpml/2011/core">
  <hh:refList>
    <hh:fontfaces itemCnt="1">
      <hh:fontface lang="HANGUL" fontCnt="2">
        <hh:font id="0" face="함초롬돋움" type="TTF"/>
        <hh:font id="1" face="맑은 고딕" type="TTF"/>
      </hh:fontface>
    </hh:fontfaces>
    <hh:borderFills itemCnt="4">
      <hh:borderFill id="1">
        <hc:fillBrush><hc:winBrush faceColor="#FFFFFF"/></hc:fillBrush>
      </hh:borderFill>
      <hh:borderFill id="2">
        <hc:fillBrush><hc:winBrush faceColor="#1F4E79"/></hc:fillBrush>
      </hh:borderFill>
      <hh:borderFill id="3">
        <hc:fillBrush><hc:winBrush faceColor="#2D6A4F"/></hc:fillBrush>
      </hh:borderFill>
      <hh:borderFill id="4">
        <hc:fillBrush><hc:winBrush faceColor="#804020"/></hc:fillBrush>
      </hh:borderFill>
    </hh:borderFills>
    <hh:charProperties itemCnt="4">
      <hh:charPr id="0" height="1000" textColor="#111111" shadeColor="none">
        <hh:fontRef hangul="0"/>
      </hh:charPr>
      <hh:charPr id="1" height="1000" textColor="#CCCCCC" shadeColor="none">
        <hh:fontRef hangul="0"/>
      </hh:charPr>
      <hh:charPr id="2" height="600" textColor="#111111" shadeColor="none">
        <hh:fontRef hangul="1"/>
      </hh:charPr>
      <hh:charPr id="3" height="1000" textColor="#FFFFFF" shadeColor="#1F4E79">
        <hh:fontRef hangul="0"/>
      </hh:charPr>
    </hh:charProperties>
  </hh:refList>
</hh:head>`

async function buildHwpx(sectionBody: string, extraFiles?: Record<string, string | Uint8Array>, headerXml = HEADER_BASE): Promise<Uint8Array> {
  const zip = new JSZip()
  zip.file('mimetype', 'application/hwp+zip')
  zip.file('Contents/header.xml', headerXml)
  zip.file(
    'Contents/content.hpf',
    `<?xml version="1.0" encoding="UTF-8"?>
<opf:package xmlns:opf="http://www.idpf.org/2007/opf/">
  <opf:manifest>
    <opf:item id="header" href="Contents/header.xml"/>
    <opf:item id="section0" href="Contents/section0.xml"/>
  </opf:manifest>
</opf:package>`,
  )
  zip.file(
    'Contents/section0.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<hs:sec xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section" xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph" xmlns:hc="http://www.hancom.co.kr/hwpml/2011/core">
${sectionBody}
</hs:sec>`,
  )
  if (extraFiles) {
    for (const [name, content] of Object.entries(extraFiles)) {
      zip.file(name, content)
    }
  }
  return zip.generateAsync({ type: 'uint8array' })
}

function para(text: string, charPr = '0'): string {
  const escaped = text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
  return `<hp:p id="1" paraPrIDRef="0"><hp:run charPrIDRef="${charPr}"><hp:t>${escaped}</hp:t></hp:run></hp:p>`
}

function cell(row: number, col: number, widthMm: number, text: string, opts?: { borderFill?: string; marginLeftMm?: number; marginRightMm?: number; rowSpan?: number; colSpan?: number; innerXml?: string }): string {
  const U = 283.465
  const w = Math.round(widthMm * U)
  const ml = Math.round((opts?.marginLeftMm ?? 1.5) * U)
  const mr = Math.round((opts?.marginRightMm ?? 1.5) * U)
  const bf = opts?.borderFill ?? '1'
  const rs = opts?.rowSpan ?? 1
  const cs = opts?.colSpan ?? 1
  return `<hp:tc borderFillIDRef="${bf}">
    <hp:subList>${opts?.innerXml ?? para(text)}</hp:subList>
    <hp:cellAddr colAddr="${col}" rowAddr="${row}"/>
    <hp:cellSpan colSpan="${cs}" rowSpan="${rs}"/>
    <hp:cellSz width="${w}" height="2400"/>
    <hp:cellMargin left="${ml}" right="${mr}" top="283" bottom="283"/>
  </hp:tc>`
}

describe('hwp-xml round-trip', () => {
  it('preserves namespaces, attributes, entities, and element order', () => {
    const src = `<?xml version="1.0" encoding="UTF-8"?><hs:sec xmlns:hs="urn:s" xmlns:hp="urn:p"><hp:p id="1"><hp:run charPrIDRef="0"><hp:t>A &amp; B &lt;C&gt;</hp:t></hp:run></hp:p></hs:sec>`
    const parsed = parseXml(src)
    const out = serializeXml(parsed)
    expect(out).toContain('xmlns:hs="urn:s"')
    expect(out).toContain('A &amp; B &lt;C&gt;')
    expect(parseXml(out).root.localName).toBe('sec')
  })
})

describe('auditHwpx quality suite', () => {
  it('passes cleanly on a well-formed Korean report HWPX', async () => {
    const bytes = await buildHwpx(
      [
        para('2026. 12. 8. 운영 결과 보고'),
        para('1. 추진 개요'),
        para('가. 운영 목적'),
        para('본 사업은 지역 도서관 이용자를 대상으로 독서 프로그램을 운영하였다.'),
        `<hp:p id="2" paraPrIDRef="0"><hp:run charPrIDRef="0">
          <hp:tbl rowCnt="3" colCnt="2">
            <hp:tr>${cell(0, 0, 80, '구분')}${cell(0, 1, 80, '금액')}</hp:tr>
            <hp:tr>${cell(1, 0, 80, '도서 구입')}${cell(1, 1, 80, '1,000')}</hp:tr>
            <hp:tr>${cell(2, 0, 80, '합계')}${cell(2, 1, 80, '1,000')}</hp:tr>
          </hp:tbl>
        </hp:run></hp:p>`,
      ].join('\n'),
    )
    const report = await auditHwpx(bytes)
    expect(report.fixCount).toBe(0)
    expect(report.passed).toBe(true)
    expect(report.checks.length).toBeGreaterThanOrEqual(10)
  })

  it('catches structural XML defects: nested table, narrow cell, missing-cell row, margin overflow, shaded tab', async () => {
    const nestedTable = `<hp:tbl rowCnt="1" colCnt="1"><hp:tr>${cell(0, 0, 30, '내부')}</hp:tr></hp:tbl>`
    const bytes = await buildHwpx(
      [
        `<hp:p id="1" paraPrIDRef="0">
          <hp:run charPrIDRef="3"><hp:t>배지</hp:t></hp:run>
          <hp:run charPrIDRef="0"><hp:t><hp:tab/>본문</hp:t></hp:run>
        </hp:p>`,
        `<hp:p id="2" paraPrIDRef="0"><hp:run charPrIDRef="0">
          <hp:tbl rowCnt="3" colCnt="2">
            <hp:tr>${cell(0, 0, 4, '좁음')}${cell(0, 1, 10, '여백초과', { marginLeftMm: 6, marginRightMm: 6 })}</hp:tr>
            <hp:tr>${cell(1, 0, 50, '', { innerXml: `<hp:p><hp:run charPrIDRef="0">${nestedTable}</hp:run></hp:p>` })}${cell(1, 1, 50, '정상')}</hp:tr>
            <hp:tr></hp:tr>
          </hp:tbl>
        </hp:run></hp:p>`,
      ].join('\n'),
    )
    const report = await auditHwpx(bytes)
    const structure = report.checks.find((c) => c.id === 'structure')!
    expect(structure.fix).toBeGreaterThan(0)
    expect(structure.findings.some((f) => f.includes('표 안의 표'))).toBe(true)
    expect(structure.findings.some((f) => f.includes('좁은 칸'))).toBe(true)
    expect(structure.findings.some((f) => f.includes('칸 없는 표 줄'))).toBe(true)
    expect(structure.findings.some((f) => f.includes('여백보다 좁은 칸'))).toBe(true)
    expect(structure.findings.some((f) => f.includes('색 꼬리표 뒤 탭'))).toBe(true)
  })

  it('catches near-miss misaligned table vertical grid lines (0.3-4.0mm)', async () => {
    const bytes = await buildHwpx(
      `<hp:p id="1" paraPrIDRef="0"><hp:run charPrIDRef="0">
        <hp:tbl rowCnt="2" colCnt="2">
          <hp:tr>${cell(0, 0, 50, 'A')}${cell(0, 1, 100, 'B')}</hp:tr>
          <hp:tr>${cell(1, 0, 52, 'C')}${cell(1, 1, 98, 'D')}</hp:tr>
        </hp:tbl>
      </hp:run></hp:p>`,
    )
    const report = await auditHwpx(bytes)
    const lines = report.checks.find((c) => c.id === 'table-lines')!
    expect(lines.fix).toBeGreaterThan(0)
  })

  it('catches AI prose clichés, translationese, forbidden punctuation, and respects --kind letter', async () => {
    const bytes = await buildHwpx(
      [
        para('이 사업은 결을 같이 하는 여정이며 촘촘한 계획이 되어진 결과이다 — 놀랍다!'),
        para('향후 성과 확산이 기대된다.'),
      ].join('\n'),
    )
    const planReport = await auditHwpx(bytes, { kind: 'plan' })
    const stylePlan = planReport.checks.find((c) => c.id === 'style')!
    expect(stylePlan.fix).toBeGreaterThanOrEqual(5)
    expect(stylePlan.findings.some((f) => f.includes('기대된다'))).toBe(true)

    const letterReport = await auditHwpx(bytes, { kind: 'letter' })
    const styleLetter = letterReport.checks.find((c) => c.id === 'style')!
    expect(styleLetter.findings.some((f) => f.includes('기대된다'))).toBe(false)
  })

  it('catches PII leaks including resident IDs as fix and phone/email/student names as warn', async () => {
    const bytes = await buildHwpx(
      [
        para('담당자 주민등록번호: 900101-1234567'),
        para('연락처: 010-1234-5678 / test@example.go.kr'),
        para('참가 학생: 3학년 2반 김철수'),
      ].join('\n'),
    )
    const report = await auditHwpx(bytes)
    const privacy = report.checks.find((c) => c.id === 'privacy')!
    expect(privacy.fix).toBe(1)
    expect(privacy.warn).toBeGreaterThanOrEqual(3)
  })

  it('catches table total mismatches, person-ratio mismatches, and unfilled placeholders', async () => {
    const bytes = await buildHwpx(
      [
        para('전체 20명 중 15명, 80.0%가 응답하였다.'),
        para('담당 기관은 ○○초등학교이며 [확인]이 필요하다.'),
        `<hp:p id="3" paraPrIDRef="0"><hp:run charPrIDRef="0">
          <hp:tbl rowCnt="4" colCnt="2">
            <hp:tr>${cell(0, 0, 80, '항목')}${cell(0, 1, 80, '금액')}</hp:tr>
            <hp:tr>${cell(1, 0, 80, '교재')}${cell(1, 1, 80, '100')}</hp:tr>
            <hp:tr>${cell(2, 0, 80, '강사')}${cell(2, 1, 80, '200')}</hp:tr>
            <hp:tr>${cell(3, 0, 80, '합계')}${cell(3, 1, 80, '350')}</hp:tr>
          </hp:tbl>
        </hp:run></hp:p>`,
      ].join('\n'),
    )
    const report = await auditHwpx(bytes)
    const numbers = report.checks.find((c) => c.id === 'numbers')!
    expect(numbers.warn).toBeGreaterThanOrEqual(2)
    expect(numbers.note).toContain('채우지 않은 자리')
  })

  it('catches citation/reference mismatches, locked text drift, official notation, and low print contrast', async () => {
    const bytes = await buildHwpx(
      [
        para('1. 개요'),
        para('1) 세부 항목은 2026.12.8 오전 9시 30분에 진행한다.'),
        para('선행 연구에 따르면 효과가 크다(홍길동, 2024; 미등록, 2025).', '1'),
        para('아주 작은 글자입니다.', '2'),
        para('참고문헌'),
        para('홍길동(2023). 독서 교육 연구. 교육출판사.'),
        para('김미인용(2022). 미사용 문헌. 출판사.'),
      ].join('\n'),
    )
    const report = await auditHwpx(bytes, {
      letter: true,
      lockedParagraphs: ['반드시 유지되어야 하는 확정 문구입니다.'],
      requiredTerms: ['추진 일정'],
    })
    expect(report.checks.find((c) => c.id === 'refs')!.warn).toBeGreaterThanOrEqual(2)
    expect(report.checks.find((c) => c.id === 'locked')!.fix).toBe(1)
    expect(report.checks.find((c) => c.id === 'required')!.fix).toBe(1)
    expect(report.checks.find((c) => c.id === 'official')!.warn).toBeGreaterThanOrEqual(3)
    expect(report.checks.find((c) => c.id === 'print')!.fix).toBeGreaterThanOrEqual(1)
    expect(report.checks.find((c) => c.id === 'print')!.warn).toBeGreaterThanOrEqual(1)
  })
})

describe('diffHwpxText and CLI hwp check / diff', () => {
  it('computes exact paragraph diffs and runs CLI hwp check & hwp diff', async () => {
    const dir = tempDir()
    const v1Path = join(dir, 'v1.hwpx')
    const v2Path = join(dir, 'v2.hwpx')
    const v1 = await buildHwpx([para('첫째 문단입니다.'), para('안녕하십니가 반갑습니다.')].join('\n'))
    const v2 = await buildHwpx([para('첫째 문단입니다.'), para('안녕하십니까 반갑습니다.')].join('\n'))
    writeFileSync(v1Path, v1)
    writeFileSync(v2Path, v2)

    expect(await dumpHwpxText(v1)).toContain('안녕하십니가')
    const diff = await diffHwpxText(v1, v2)
    expect(diff.changedCount).toBe(1)
    expect(diff.changes[0]?.before).toContain('안녕하십니가')
    expect(diff.changes[0]?.after).toContain('안녕하십니까')

    const checkRes = await run(['hwp', 'check', v2Path, '--json'])
    expect(checkRes.code).toBe(0)
    const checkJson = JSON.parse(checkRes.stdout)
    expect(checkJson.status).toBe('ok')
    expect(checkJson.detail.fix_count).toBe(0)

    const diffRes = await run(['hwp', 'diff', v1Path, v2Path, '--json'])
    expect(diffRes.code).toBe(0)
    const diffJson = JSON.parse(diffRes.stdout)
    expect(diffJson.status).toBe('ok')
    expect(diffJson.detail.changed_count).toBe(1)
  })
})
