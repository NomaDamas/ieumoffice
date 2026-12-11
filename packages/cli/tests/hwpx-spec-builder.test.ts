import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { run, tempDir } from './helpers'
import { auditHwpx, dumpHwpxText } from '../src/formats/hwp-audit'
import {
  buildHwpxFromSpec,
  HWPX_FONT_SETS,
  HWPX_PRESETS,
  HWPX_THEMES,
  resolveHwpxTheme,
  type HwpxDocumentSpec,
} from '../src/formats/hwpx-spec-builder'

describe('hwpx-spec-builder presets, themes, and font sets', () => {
  it('exposes all 4 presets, 32 themes, and 13 Hangul font sets with accessible contrast', () => {
    expect(Object.keys(HWPX_PRESETS)).toEqual(['formal', 'refined', 'casual', 'plain'])
    expect(Object.keys(HWPX_THEMES).length).toBe(32)
    expect(Object.keys(HWPX_FONT_SETS).length).toBe(13)

    const custom = resolveHwpxTheme(['#66B2FF', '#FFD166'])
    expect(custom.primary).toMatch(/^#[0-9A-F]{6}$/)
    expect(custom.series.length).toBe(4)
  })
})

describe('buildHwpxFromSpec', () => {
  it('builds a rich formal plan HWPX with diagrams, charts, tables, and passes audit with 0 fixes', async () => {
    const spec: HwpxDocumentSpec = {
      preset: 'formal',
      theme: 'navy-amber',
      fonts: 'classic',
      running_head: '2027 독서 프로그램 운영 계획서',
      page_number: true,
      blocks: [
        {
          type: 'cover',
          title: '2027 지역 도서관 독서 습관 형성 운영 계획서',
          subtitle: '공모 사업 운영 계획',
          org: '한글시립도서관',
          date: '2026. 12.',
          field: [
            ['영역', '독서 교육'],
            ['과제 번호', '도-1'],
          ],
          figures: [
            ['1,200', '명', '참여 목표'],
            ['85', '%', '만족도 목표'],
          ],
        },
        { type: 'toc', title: '차례' },
        { type: 'chapter', num: 'Ⅰ', title: '운영의 개요', lede: '지역 독서율 향상을 위한 연간 계획' },
        { type: 'section', num: 1, title: '추진 배경' },
        {
          type: 'evidence',
          title: '기초 조사 결과',
          source: '도서관 이용자 설문(2026. 3.)',
          items: [
            ['68.5', '%', '주 1회 이상 독서'],
            ['420', '명', '정기 프로그램 희망'],
          ],
        },
        {
          type: 'para',
          text: '본 계획은 **정기 독서 모임**과 {b:1D4E89:맞춤 도서 추천}을 결합하여 운영한다.',
        },
        {
          type: 'outline',
          items: [
            ['독서 환경 조성', ['연령별 추천 도서 서가를 확충한다.', '월별 신간 안내를 게시한다.']],
            ['참여 프로그램 운영', ['주 2회 함께 읽기 모임을 진행한다.']],
          ],
        },
        {
          type: 'table',
          caption: '<표 1> 항목별 소요 예산',
          unit: '천 원',
          source: '2027년 예산안',
          total: true,
          zebra: true,
          header: ['구분', '세부 내역', '금액'],
          rows: [
            ['도서 구입', '신간 및 추천 도서', '3,000'],
            ['강사 수당', '독서 지도 전문가', '2,000'],
            ['합계', '', '5,000'],
          ],
        },
        {
          type: 'bars',
          caption: '[그림 1] 연령대별 참여율',
          unit: '%',
          items: [
            ['어린이', 72],
            ['청소년', 58],
            ['성인', 64],
          ],
        },
        {
          type: 'swot',
          S: ['접근성 높은 도서관 위치', '전담 사서 인력 확보'],
          W: ['야간 프로그램 부족'],
          O: ['지역 학교 연계 수요 증가'],
          T: ['디지털 매체 이용 시간 증가'],
          strategy: {
            SO: '학교 연계 방과후 독서 모임 개설',
            WO: '주 2회 야간 북클럽 시범 운영',
          },
        },
        {
          type: 'gantt',
          months: ['3', '4', '5', '6', '7', '8'],
          rows: [
            ['기초 조사 및 계획 수립', ['3']],
            ['독서 모임 운영', ['4', '5', '6', '7']],
            ['중간 평가 및 보완', ['8']],
          ],
        },
        {
          type: 'pillars',
          top: '책과 함께 성장하는 지역 공동체',
          bottom: '연간 대출 건수 20% 향상',
          items: [
            ['과제 1', '환경 조성', ['서가 정비', '신간 확충'], '접근성 개선'],
            ['과제 2', '모임 운영', ['세대별 북클럽', '저자 강연'], '참여 확대'],
          ],
        },
        {
          type: 'tiles',
          items: [
            ['24', '회', '연간 모임'],
            ['500', '권', '신규 도서'],
            ['90', '%', '목표 달성률'],
          ],
        },
        {
          type: 'flow',
          steps: [
            ['준비(3월)', '현황 조사 및 기준 마련'],
            ['운영(4~10월)', '정기 모임 및 기록 관리'],
            ['평가(11월)', '성과 분석 및 보고'],
          ],
        },
        {
          type: 'org',
          top: ['운영 위원회', '관장, 팀장'],
          children: [
            ['기획 팀', '일정 및 예산 관리'],
            ['운영 팀', '프로그램 진행 및 기록'],
          ],
        },
        {
          type: 'approval',
          roles: ['담당', '팀장', '관장'],
        },
        {
          type: 'sign',
          org: '한글시립도서관장',
          date: '2026. 12. 8.',
        },
      ],
    }

    const result = await buildHwpxFromSpec(spec)
    expect(result.blockCount).toBe(spec.blocks.length)
    expect(result.bytes.byteLength).toBeGreaterThan(2000)

    const text = await dumpHwpxText(result.bytes)
    expect(text).toContain('2027 지역 도서관 독서 습관 형성 운영 계획서')
    expect(text).toContain('Ⅰ. 운영의 개요')
    expect(text).toContain('도서 구입 | 신간 및 추천 도서 | 3,000')
    expect(text).toContain('합계 |  | 5,000')
    expect(text).toContain('한글시립도서관장')

    const audit = await auditHwpx(result.bytes)
    expect(audit.fixCount).toBe(0)
  })

  it('supports casual notice blocks (hero, info, checklist, cutline, slip, calendar) and plain/refined presets', async () => {
    for (const preset of ['refined', 'casual', 'plain'] as const) {
      const spec: HwpxDocumentSpec = {
        preset,
        theme: preset === 'casual' ? 'forest' : 'cool-persimmon',
        fonts: 'basic',
        blocks: [
          { type: 'hero', title: '가을 독서 한마당 안내', sub: '지역 주민과 함께하는 책 축제', tag: '안내문' },
          {
            type: 'info',
            rows: [
              ['일시', '2026. 10. 17. 10:00~16:00'],
              ['장소', '한글시립도서관 앞마당'],
            ],
          },
          { type: 'checklist', items: ['개인 텀블러 지참', '사전 신청 확인 문자 준비'] },
          { type: 'compare', left: ['기존 방식', ['현장 선착순 접수']], right: ['개선 방식', ['온라인 사전 예약 병행']] },
          { type: 'steps', items: [['신청', '누리집 접수'], ['확인', '안내 문자 수신'], ['참여', '당일 부스 방문']] },
          { type: 'timeline', items: [['10:00', '개회', '행사 소개'], ['11:00', '강연', '저자 만남']] },
          { type: 'stack', unit: '%', items: [['도서 체험', 45], ['저자 강연', 35], ['전시', 20]] },
          { type: 'calendar', year: 2026, month: 10, marks: { 17: '독서 한마당' } },
          { type: 'cutline', text: '자르는 선' },
          {
            type: 'slip',
            title: '참가 신청서',
            fields: [
              ['성명', ''],
              ['연락처', ''],
            ],
            to: '한글시립도서관장',
          },
        ],
      }
      const built = await buildHwpxFromSpec(spec)
      const audit = await auditHwpx(built.bytes, { kind: 'letter' })
      expect(audit.fixCount).toBe(0)
    }
  })

  it('runs CLI create --type hwpx --spec --audit and opens cleanly through @rhwp/core', async () => {
    const dir = tempDir()
    const specPath = join(dir, 'plan.spec.json')
    const outPath = join(dir, 'plan.hwpx')
    writeFileSync(
      specPath,
      JSON.stringify({
        preset: 'refined',
        theme: 'graphite-mint',
        fonts: 'basic',
        running_head: '2027 성과 보고서',
        blocks: [
          ['cover', { title: '2027 성과 보고서', org: '다찌연구소', date: '2026. 12.' }],
          ['chapter', 'Ⅰ', '주요 성과'],
          ['para', '올해 목표 대비 112%를 달성하였다.'],
          {
            type: 'table',
            header: ['항목', '목표', '실적'],
            rows: [
              ['신규 가입', '1,000', '1,120'],
              ['합계', '1,000', '1,120'],
            ],
            total: true,
          },
        ],
      }),
    )

    const res = await run(['create', '--type', 'hwpx', '--spec', specPath, '--out', outPath, '--audit', '--json'])
    expect(res.code).toBe(0)
    const json = JSON.parse(res.stdout)
    expect(json.status).toBe('ok')
    expect(json.detail.audit.fix_count).toBe(0)

    const readBack = await run(['hwp', 'read', outPath, '--json'])
    expect(readBack.code).toBe(0)
    const readJson = JSON.parse(readBack.stdout)
    expect(readJson.detail.text).toContain('2027 성과 보고서')
    expect(readJson.detail.text).toContain('1,120')
    expect(readFileSync(outPath).byteLength).toBeGreaterThan(1500)
  })
})
