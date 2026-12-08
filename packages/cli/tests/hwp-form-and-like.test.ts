import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import JSZip from 'jszip'
import { describe, expect, it } from 'vitest'
import { run, tempDir } from './helpers'
import { auditHwpx, dumpHwpxText } from '../src/formats/hwp-audit'
import { fillHwpxForm, mapHwpxForm } from '../src/formats/hwp-form'
import { cloneHwpxStyle, inspectHwpxStyle } from '../src/formats/hwp-like'

const FORM_HEADER = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<hh:head xmlns:hh="http://www.hancom.co.kr/hwpml/2011/head" xmlns:hc="http://www.hancom.co.kr/hwpml/2011/core" secCnt="1">
  <hh:refList>
    <hh:fontfaces itemCnt="1">
      <hh:fontface lang="HANGUL" fontCnt="2">
        <hh:font id="0" face="함초롬돋움" type="TTF"/>
        <hh:font id="1" face="함초롬바탕" type="TTF"/>
      </hh:fontface>
    </hh:fontfaces>
    <hh:borderFills itemCnt="2">
      <hh:borderFill id="1">
        <hc:fillBrush><hc:winBrush faceColor="#FFFFFF"/></hc:fillBrush>
      </hh:borderFill>
      <hh:borderFill id="2">
        <hc:fillBrush><hc:winBrush faceColor="#E8EEF5"/></hc:fillBrush>
      </hh:borderFill>
    </hh:borderFills>
    <hh:charProperties itemCnt="4">
      <hh:charPr id="0" height="1000" textColor="#111111" shadeColor="none"><hh:fontRef hangul="0"/></hh:charPr>
      <hh:charPr id="1" height="1000" textColor="#1A56DB" shadeColor="none"><hh:fontRef hangul="0"/></hh:charPr>
      <hh:charPr id="2" height="1600" textColor="#111111" shadeColor="none"><hh:fontRef hangul="0"/><hh:bold/></hh:charPr>
      <hh:charPr id="3" height="1000" textColor="#111111" shadeColor="none"><hh:fontRef hangul="0"/><hh:bold/></hh:charPr>
    </hh:charProperties>
    <hh:paraProperties itemCnt="2">
      <hh:paraPr id="0"><hh:align horizontal="LEFT"/></hh:paraPr>
      <hh:paraPr id="1"><hh:align horizontal="RIGHT"/></hh:paraPr>
    </hh:paraProperties>
  </hh:refList>
</hh:head>`

function tcXml(r: number, c: number, wMm: number, text: string, bf = '1'): string {
  const w = Math.round(wMm * 283.465)
  return `<hp:tc borderFillIDRef="${bf}">
    <hp:subList><hp:p id="${100 + r * 10 + c}" paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t>${text}</hp:t></hp:run></hp:p></hp:subList>
    <hp:cellAddr colAddr="${c}" rowAddr="${r}"/>
    <hp:cellSpan colSpan="1" rowSpan="1"/>
    <hp:cellSz width="${w}" height="2400"/>
    <hp:cellMargin left="400" right="400" top="200" bottom="200"/>
  </hp:tc>`
}

async function makeZip(sectionXml: string): Promise<Uint8Array> {
  const zip = new JSZip()
  zip.file('mimetype', 'application/hwp+zip')
  zip.file('version.xml', '<?xml version="1.0" encoding="UTF-8"?><hv:HCFVersion xmlns:hv="http://www.hancom.co.kr/hwpml/2011/version" tagetApplication="WORDPROCESSOR" major="5" minor="1" micro="1" buildNumber="0" os="1" xmlVersion="1.5" application="Hancom Office Hangul" appVersion="12, 0, 0, 0"/>')
  zip.file('Contents/header.xml', FORM_HEADER)
  zip.file(
    'Contents/content.hpf',
    `<?xml version="1.0" encoding="UTF-8"?>
<opf:package xmlns:opf="http://www.idpf.org/2007/opf/">
  <opf:metadata><opf:title>샘플</opf:title></opf:metadata>
  <opf:manifest>
    <opf:item id="header" href="Contents/header.xml" media-type="application/xml"/>
    <opf:item id="section0" href="Contents/section0.xml" media-type="application/xml"/>
  </opf:manifest>
  <opf:spine><opf:itemref idref="header"/><opf:itemref idref="section0"/></opf:spine>
</opf:package>`,
  )
  zip.file(
    'Contents/section0.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<hs:sec xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section" xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph" xmlns:hc="http://www.hancom.co.kr/hwpml/2011/core">
${sectionXml}
</hs:sec>`,
  )
  return zip.generateAsync({ type: 'uint8array' })
}

async function makeFormFixture(): Promise<Uint8Array> {
  return makeZip(`
    <hp:p id="1" paraPrIDRef="0"><hp:run charPrIDRef="2"><hp:t>동아리 신청서 ({{학교명}})</hp:t></hp:run></hp:p>
    <hp:p id="2" paraPrIDRef="0"><hp:run charPrIDRef="1"><hp:t>※ 파란색 작성 안내는 제출 전 삭제하세요.</hp:t></hp:run></hp:p>
    <hp:p id="3" paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t>안녕하십</hp:t></hp:run><hp:run charPrIDRef="3"><hp:t>니가</hp:t></hp:run></hp:p>
    <hp:p id="4" paraPrIDRef="0"><hp:run charPrIDRef="0">
      <hp:tbl id="10" rowCnt="3" colCnt="2">
        <hp:sz width="45354" height="7200"/>
        <hp:tr>${tcXml(0, 0, 50, '동아리명', '2')}${tcXml(0, 1, 110, '')}</hp:tr>
        <hp:tr>${tcXml(1, 0, 50, '참여 인원', '2')}${tcXml(1, 1, 110, '명')}</hp:tr>
        <hp:tr>${tcXml(2, 0, 160, '운영 목표', '2')}</hp:tr>
      </hp:tbl>
    </hp:run></hp:p>
    <hp:p id="5" paraPrIDRef="0"><hp:run charPrIDRef="0">
      <hp:tbl id="20" rowCnt="3" colCnt="3">
        <hp:sz width="45354" height="7200"/>
        <hp:tr>${tcXml(0, 0, 30, '월', '2')}${tcXml(0, 1, 90, '활동 내용', '2')}${tcXml(0, 2, 40, '예산', '2')}</hp:tr>
        <hp:tr>${tcXml(1, 0, 30, '')}${tcXml(1, 1, 90, '')}${tcXml(1, 2, 40, '')}</hp:tr>
        <hp:tr>${tcXml(2, 0, 30, '합계', '2')}${tcXml(2, 1, 90, '')}${tcXml(2, 2, 40, '')}</hp:tr>
      </hp:tbl>
    </hp:run></hp:p>
    <hp:p id="6" paraPrIDRef="0"><hp:run charPrIDRef="3"><hp:t>1. 동아리 소개</hp:t></hp:run></hp:p>
    <hp:p id="7" paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t></hp:t></hp:run></hp:p>
  `)
}

async function makeExampleFixture(): Promise<Uint8Array> {
  return makeZip(`
    <hp:p id="1" paraPrIDRef="0"><hp:run charPrIDRef="2"><hp:t>2025년 독서 프로그램 결과 보고</hp:t></hp:run></hp:p>
    <hp:p id="2" paraPrIDRef="1"><hp:run charPrIDRef="0"><hp:t>2025. 12. 5. 평생학습과</hp:t></hp:run></hp:p>
    <hp:p id="3" paraPrIDRef="0"><hp:run charPrIDRef="3"><hp:t>Ⅰ. 추진 개요</hp:t></hp:run></hp:p>
    <hp:p id="4" paraPrIDRef="0"><hp:run charPrIDRef="3"><hp:t>□ (목적) </hp:t></hp:run><hp:run charPrIDRef="0"><hp:t>지역 주민의 독서 문화를 확산함</hp:t></hp:run></hp:p>
    <hp:p id="5" paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t>○ 세부 추진 내용은 다음과 같음</hp:t></hp:run></hp:p>
    <hp:p id="6" paraPrIDRef="0"><hp:run charPrIDRef="0">
      <hp:tbl id="30" rowCnt="2" colCnt="2">
        <hp:sz width="45354" height="4800"/>
        <hp:tr>${tcXml(0, 0, 80, '구분', '2')}${tcXml(0, 1, 80, '인원', '2')}</hp:tr>
        <hp:tr>${tcXml(1, 0, 80, '상반기')}${tcXml(1, 1, 80, '120명')}</hp:tr>
      </hp:tbl>
    </hp:run></hp:p>
    <hp:p id="7" paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t>※ 참고 사항은 별도 안내함</hp:t></hp:run></hp:p>
    <hp:p id="8" paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t>붙임 1. 세부 일정표 1부.</hp:t></hp:run></hp:p>
  `)
}

describe('hwp form map & fill', () => {
  it('maps form slots, fills with row expansion and colored guide removal, and preserves multi-run replace', async () => {
    const formBytes = await makeFormFixture()
    const mapped = await mapHwpxForm(formBytes)
    expect(mapped.skeleton.replace).toHaveProperty('{{학교명}}')
    expect(mapped.skeleton.cells).toHaveProperty('동아리명')
    expect(mapped.skeleton.cells).toHaveProperty('참여 인원')
    expect(mapped.skeleton.rows).toHaveProperty('월|활동 내용|예산')
    expect(mapped.skeleton.total).toHaveProperty('합계')
    expect(mapped.skeleton.after).toHaveProperty('1. 동아리 소개')
    expect(mapped.skeleton.drop_guides).toBe(true)

    const filled = await fillHwpxForm(formBytes, {
      replace: { '{{학교명}}': '한글초등학교', '안녕하십니가': '안녕하십니까' },
      cells: { 동아리명: '누리 코딩단', '참여 인원': '18' },
      rows: {
        '월|활동 내용|예산': [
          ['3월', '기초 교육', '300,000'],
          ['4월', '프로젝트 실습', '500,000'],
          ['5월', '발표회', '400,000'],
        ],
      },
      total: { 합계: '1,200,000' },
      after: { '1. 동아리 소개': '첫째 문단입니다.\n둘째 문단입니다.' },
      drop_guides: true,
    })

    expect(filled.unmatched).toEqual([])
    expect(filled.problems).toEqual([])
    expect(filled.dropped.length).toBe(1)

    const text = await dumpHwpxText(filled.bytes)
    expect(text).toContain('동아리 신청서 (한글초등학교)')
    expect(text).toContain('안녕하십니까')
    expect(text).toContain('누리 코딩단')
    expect(text).toContain('18명')
    expect(text).toContain('3월 | 기초 교육 | 300,000')
    expect(text).toContain('4월 | 프로젝트 실습 | 500,000')
    expect(text).toContain('5월 | 발표회 | 400,000')
    expect(text).toContain('합계 |  | 1,200,000')
    expect(text).toContain('첫째 문단입니다.')
    expect(text).toContain('둘째 문단입니다.')
    expect(text).not.toContain('파란색 작성 안내')

    const audit = await auditHwpx(filled.bytes)
    expect(audit.fixCount).toBe(0)
  })
})

describe('hwp like style cloner', () => {
  it('inspects example archetypes and clones exact styles into a new HWPX', async () => {
    const example = await makeExampleFixture()
    const inspected = await inspectHwpxStyle(example)
    expect(inspected.kinds.map((k) => k.kind)).toContain('title')
    expect(inspected.kinds.map((k) => k.kind)).toContain('meta')
    expect(inspected.kinds.map((k) => k.kind)).toContain('h1')
    expect(inspected.kinds.map((k) => k.kind)).toContain('b1')
    expect(inspected.hasTable).toBe(true)

    const content = [
      '# 2026년 시민 독서 마라톤 결과 보고',
      '> 2026. 12. 8. 평생학습과',
      'Ⅰ. 추진 개요',
      '□ (목적) 시민 독서 습관 형성',
      '○ 참여 현황은 아래와 같음',
      '| 구분 | 인원 |',
      '| --- | --- |',
      '| 하반기 | 240명 |',
      '※ 추후 결과 공유 예정',
      '붙임 1. 통계 자료 1부.',
    ].join('\n')

    const cloned = await cloneHwpxStyle(example, content)
    expect(cloned.paragraphCount).toBeGreaterThanOrEqual(8)
    expect(cloned.tableCount).toBe(1)

    const text = await dumpHwpxText(cloned.bytes)
    expect(text).toContain('2026년 시민 독서 마라톤 결과 보고')
    expect(text).toContain('하반기 | 240명')
    expect(text).not.toContain('2025년 독서 프로그램')
    expect(text).not.toContain('120명')

    const audit = await auditHwpx(cloned.bytes)
    expect(audit.fixCount).toBe(0)
  })
})

describe('CLI hwp form and hwp like commands', () => {
  it('runs hwp form map, form fill, form replace, like inspect, and like apply end-to-end', async () => {
    const dir = tempDir()
    const formPath = join(dir, 'form.hwpx')
    const dataPath = join(dir, 'data.json')
    const filledPath = join(dir, 'filled.hwpx')
    const replacedPath = join(dir, 'replaced.hwpx')
    const examplePath = join(dir, 'example.hwpx')
    const contentPath = join(dir, 'content.txt')
    const clonedPath = join(dir, 'cloned.hwpx')

    writeFileSync(formPath, await makeFormFixture())
    writeFileSync(
      dataPath,
      JSON.stringify({
        replace: { '{{학교명}}': '다찌초등학교' },
        cells: { 동아리명: '다찌 독서회', '참여 인원': '24' },
        drop_guides: true,
      }),
    )
    writeFileSync(examplePath, await makeExampleFixture())
    writeFileSync(
      contentPath,
      '# 2026년 보고서\n> 2026. 12. 8. 기획과\nⅠ. 개요\n□ (목적) 신규 사업 추진\n| 항목 | 수량 |\n| 도서 | 50권 |\n',
    )

    const mapRes = await run(['hwp', 'form', 'map', formPath, '--json'])
    expect(mapRes.code).toBe(0)
    expect(JSON.parse(mapRes.stdout).detail.skeleton.cells).toHaveProperty('동아리명')

    const fillRes = await run(['hwp', 'form', 'fill', formPath, '--data', dataPath, '--out', filledPath, '--json'])
    expect(fillRes.code).toBe(0)
    expect(JSON.parse(fillRes.stdout).detail.unmatched).toEqual([])

    const repRes = await run([
      'hwp',
      'form',
      'replace',
      filledPath,
      '--old',
      '안녕하십니가',
      '--new',
      '안녕하십니까',
      '--out',
      replacedPath,
      '--json',
    ])
    expect(repRes.code).toBe(0)
    expect(await dumpHwpxText(readFileSync(replacedPath))).toContain('안녕하십니까')

    const inspectRes = await run(['hwp', 'like', 'inspect', examplePath, '--json'])
    expect(inspectRes.code).toBe(0)
    expect(JSON.parse(inspectRes.stdout).detail.has_table).toBe(true)

    const likeRes = await run(['hwp', 'like', 'apply', examplePath, '--content', contentPath, '--out', clonedPath, '--json'])
    expect(likeRes.code).toBe(0)
    const clonedBytes = readFileSync(clonedPath)
    expect(await dumpHwpxText(clonedBytes)).toContain('2026년 보고서')

    const readBack = await run(['hwp', 'read', clonedPath, '--json'])
    expect(readBack.code).toBe(0)
    expect(JSON.parse(readBack.stdout).detail.text).toContain('2026년 보고서')
  })
})
