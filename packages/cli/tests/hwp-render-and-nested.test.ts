import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { applyHwpOps, blankHwpForEdit, closeHwpSession, renderHwpPages, saveHwpSession } from '../src/formats/hwp-edit'
import { hwpCommand } from '../src/commands/hwp'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

describe('nested table insertion and hwp render', () => {
  it('inserts a native nested table inside a cell and formats/merges it by returned table number', async () => {
    const session = await blankHwpForEdit()
    try {
      const outcome = await applyHwpOps(
        session,
        [
          {
            op: 'insert_table',
            where: 'end',
            rows: [
              ['일시', '2026. 12. 10.'],
              ['협의내용', '1. 세부 평가표'],
            ],
          },
          {
            op: 'insert_table',
            where: 'after',
            anchor: '1. 세부 평가표',
            rows: [
              ['구분', '정기시험', '수행평가'],
              ['비율', '60%', '40%'],
            ],
            header: true,
          },
          {
            op: 'merge_cells',
            table: 2,
            from_row: 2,
            from_col: 2,
            to_row: 2,
            to_col: 3,
          },
          {
            op: 'list_tables',
          },
        ],
        'atomic',
      )
      expect(outcome.failures).toEqual([])
      const listStep = outcome.results[3]
      expect(listStep?.output).toContain('2')

      const saved = await saveHwpSession(session, 'hwpx')
      const rendered = await renderHwpPages(saved.bytes, [1])
      expect(rendered.pageCount).toBeGreaterThanOrEqual(1)
      expect(rendered.pages).toHaveLength(1)
      const svgPlain = rendered.pages[0]!.svg.replace(/<[^>]+>/g, '').replace(/\s+/g, '')
      expect(rendered.pages[0]?.svg).toContain('<svg')
      expect(svgPlain).toContain('협의내용')
      expect(svgPlain).toContain('정기시험')
    } finally {
      closeHwpSession(session)
    }
  }, 30_000)

  it('exports page SVGs via hwp render CLI command', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ieumoffice-hwp-render-'))
    tempDirs.push(dir)
    const hwpxPath = join(dir, 'sample.hwpx')
    const outDir = join(dir, 'rendered')

    const session = await blankHwpForEdit()
    try {
      await applyHwpOps(
        session,
        [{ op: 'insert_paragraphs', where: 'end', paragraphs: ['시각 검수 테스트 문단'] }],
        'atomic',
      )
      const saved = await saveHwpSession(session, 'hwpx')
      writeFileSync(hwpxPath, saved.bytes)
    } finally {
      closeHwpSession(session)
    }

    const res = await hwpCommand.run(
      {
        positionals: ['render', hwpxPath],
        flags: { pages: '1', out: outDir },
      },
      { cwd: dir, env: process.env, log: () => {}, warn: () => {} },
    )
    const detail = res.detail as {
      page_count: number
      rendered_pages: Array<{ page: number; path: string; bytes: number }>
    }
    expect(detail.page_count).toBeGreaterThanOrEqual(1)
    expect(detail.rendered_pages).toHaveLength(1)
    const svgPath = detail.rendered_pages[0]!.path
    expect(existsSync(svgPath)).toBe(true)
    const svgText = readFileSync(svgPath, 'utf8')
    expect(svgText).toContain('<svg')
    expect(svgText.replace(/<[^>]+>/g, '').replace(/\s+/g, '')).toContain('시각검수테스트문단')
  }, 30_000)
})
