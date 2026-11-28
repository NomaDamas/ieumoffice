import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import JSZip from 'jszip'
import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join, relative, resolve } from 'node:path'
import type { TemplateSelection } from '../apps/slides/src/shared/template-selection'
import { launchShell, waitForPageWithUrl } from './helpers'

const BUILTINS = '[data-template-id]'
const PRECISION = 'design-diversity-ppt-consulting-precision-grid'
const PRISMATIC = 'design-diversity-ppt-prismatic-dark-deck'
const CHIP = '.ai-tpl-chip-main'
const INPUT = '[data-slides-ai-input]'
const SAVED = 'Research briefing'
const UNDO = process.platform === 'darwin' ? 'Meta+z' : 'Control+z'
const ADD_SLIDE = process.platform === 'darwin' ? 'Meta+m' : 'Control+m'
const PREVIEW_CHANNEL = 'slides:template-preview-render'

type Request = [id: string, lang: string, role: string]
type ProbeEvent = Request | 'send'

async function observeGallery(app: ElectronApplication, log: string, failOnce?: [string, string]) {
  await writeFile(log, '')
  await app.evaluate(
    ({ ipcMain }, { channel, logPath, fail }) => {
      type Handler = (event: Electron.IpcMainInvokeEvent, ...args: unknown[]) => unknown
      // Electron has no public getter for registered handlers. Forward the real request
      // after observing it, except for the one failure used to exercise Retry.
      const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, Handler> })
        ._invokeHandlers
      const preview = handlers?.get(channel)
      if (!preview) throw new Error('The local slide preview channel is missing')
      const fs = process.getBuiltinModule('node:fs') as typeof import('node:fs')
      const record = (event: ProbeEvent) => fs.appendFileSync(logPath, JSON.stringify(event) + '\n')
      let remainingFailure = fail
      ipcMain.removeHandler(channel)
      ipcMain.handle(channel, (event, id: string, lang: string, role: string) => {
        record([id, lang, role])
        if (remainingFailure?.[0] === id && remainingFailure?.[1] === role) {
          remainingFailure = undefined
          return null
        }
        return preview(event, id, lang, role)
      })
      ipcMain.removeHandler('ai:stream')
      ipcMain.handle('ai:stream', () => {
        record('send')
        throw new Error('This gallery test does not send AI requests')
      })
    },
    { channel: PREVIEW_CHANNEL, logPath: log, fail: failOnce },
  )
}

async function probe(log: string) {
  const lines = (await readFile(log, 'utf8')).split('\n')
  lines.pop()
  const events = lines.map((line) => JSON.parse(line) as ProbeEvent)
  return {
    requests: events.filter((event): event is Request => Array.isArray(event)),
    sends: events.filter((event) => event === 'send').length,
  }
}

function selection(page: Page) {
  return page.evaluate(() => {
    const { slidesApi } = window as unknown as {
      slidesApi: { getTemplateSelection(): Promise<TemplateSelection | null> }
    }
    return slidesApi.getTemplateSelection()
  })
}

async function existingDeck(dir: string): Promise<string> {
  const source = resolve(__dirname, 'assets/font-manager-rubik')
  const zip = new JSZip()
  async function addParts(current: string): Promise<void> {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const file = join(current, entry.name)
      if (entry.isDirectory()) await addParts(file)
      else zip.file(relative(source, file).replaceAll('\\', '/'), await readFile(file))
    }
  }
  await addParts(source)
  const output = join(dir, 'existing-gallery.pptx')
  await writeFile(output, await zip.generateAsync({ type: 'nodebuffer' }))
  return output
}

async function sha256(path: string) {
  return createHash('sha256')
    .update(await readFile(path))
    .digest('hex')
}

test('blank deck: browse, retry a real sample and explicitly apply while keeping the draft', async () => {
  const testInfo = test.info()
  const launched = await launchShell({
    lang: 'ko',
    onboardingSeen: true,
    recordVideo: false,
    videoDir: 'slides-template-gallery',
  })
  const { app } = launched
  try {
    await launched.page.evaluate(() =>
      (window as unknown as { aiOffice: { newSlide(): Promise<void> } }).aiOffice.newSlide(),
    )
    const page = await waitForPageWithUrl(app, '://slides/')
    const log = testInfo.outputPath('gallery-ipc.ndjson')
    await observeGallery(app, log, [PRISMATIC, 'analysis'])
    const browse = page.locator('[data-template-browse]')
    await expect(browse).toBeVisible()
    await browse.click()

    const dialog = page.getByRole('dialog', { name: '템플릿 고르기' })
    const search = dialog.locator('[data-template-search]')
    const apply = dialog.locator('[data-template-apply]')
    const detail = dialog.locator('[data-preview-template]')
    const activePreview = detail.locator('[data-preview-role]')
    await expect(dialog.locator(BUILTINS)).toHaveCount(72)
    await expect(dialog.getByRole('status')).toHaveText('템플릿 72개')
    await expect(search).toBeFocused()
    await expect(activePreview.locator('canvas')).toBeVisible()
    await expect
      .poll(async () => (await probe(log)).requests.filter(([, , role]) => role !== 'cover'))
      .toEqual(
        expect.arrayContaining([
          ['coral', 'ko', 'body'],
          ['coral', 'ko', 'analysis'],
        ]),
      )
    const initial = (await probe(log)).requests
    expect(
      new Set(initial.filter(([, , role]) => role === 'cover').map(([id]) => id)).size,
    ).toBeLessThan(72)
    await page.screenshot({ path: testInfo.outputPath('gallery-ko-wide.png') })

    const report = dialog.locator('[data-template-filter="report"]')
    await report.click()
    await expect(report).toHaveAttribute('aria-pressed', 'true')
    await expect(dialog.locator('[data-template-id="coral"]')).toBeVisible()
    await expect(dialog.locator('[data-template-id="' + PRECISION + '"]')).toBeAttached()
    const filteredCount = await dialog.locator(BUILTINS).count()
    expect(filteredCount).toBeGreaterThan(1)
    expect(filteredCount).toBeLessThan(72)

    await search.fill('no-such-gallery-template')
    await expect(dialog.locator(BUILTINS)).toHaveCount(0)
    await expect(apply).toBeDisabled()
    await dialog.getByRole('button', { name: '검색과 필터 지우기' }).click()
    await expect(dialog.locator(BUILTINS)).toHaveCount(72)
    await search.press('Escape')
    await expect(dialog).toBeHidden()
    await expect(browse).toBeFocused()
    expect(await selection(page)).toBeNull()

    const folder = testInfo.outputPath('fixtures')
    await mkdir(folder, { recursive: true })
    const note = join(folder, 'briefing.md')
    await writeFile(note, '# Local briefing\nFigures for the upcoming presentation.\n')
    await app.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] })
    }, note)
    const draft = 'Keep this local draft while comparing slide styles.'
    await page.locator(INPUT).fill(draft)
    await page.locator('.ai-attach-menu-btn').click()
    await page.locator('[data-source="pc"]').click()
    const attachment = page.locator('.ai-attachment-card-name')
    await expect(attachment).toHaveText('briefing.md')
    await page.locator(CHIP).click()
    await search.fill('Prismatic Dark')
    await expect(dialog.locator(BUILTINS)).toHaveCount(1)
    await expect(detail).toHaveAttribute('data-preview-template', PRISMATIC)
    await expect(activePreview).toHaveAttribute('data-preview-role', 'cover')
    await expect(activePreview.locator('canvas')).toBeVisible()

    const body = detail.locator('[data-template-role="body"]')
    await body.press('Enter')
    await expect(activePreview).toHaveAttribute('data-preview-role', 'body')
    await expect(activePreview.locator('canvas')).toBeVisible()
    const analysis = detail.locator('[data-template-role="analysis"]')
    await analysis.press('Enter')
    await expect(activePreview).toHaveAttribute('data-preview-role', 'analysis')
    await expect(activePreview.locator('[data-preview-state="error"]')).toBeVisible()
    await activePreview.getByRole('button', { name: '다시 시도' }).click()
    await expect(activePreview.locator('canvas')).toBeVisible()
    expect(
      (await probe(log)).requests.filter(
        (r) => r.join(':') === [PRISMATIC, 'ko', 'analysis'].join(':'),
      ),
    ).toHaveLength(2)
    expect(await selection(page)).toBeNull()
    await page.screenshot({ path: testInfo.outputPath('gallery-ko-analysis.png') })

    await apply.click()
    await expect(dialog).toBeHidden()
    await expect(page.locator(CHIP)).toHaveText('Prismatic Dark')
    await expect(page.locator(INPUT)).toBeFocused()
    await expect(page.locator(INPUT)).toHaveValue(draft)
    await expect(attachment).toHaveText('briefing.md')
    expect(await selection(page)).toMatchObject({ kind: 'builtin', key: PRISMATIC })
    expect((await probe(log)).sends).toBe(0)
  } finally {
    await app.close()
  }
})

test('existing deck: dark narrow gallery uses English samples for Japanese UI and keeps saved styles honest', async () => {
  const testInfo = test.info()
  const dir = testInfo.outputPath('fixtures')
  await mkdir(dir, { recursive: true })
  const deck = await existingDeck(dir)
  const original = await sha256(deck)
  const { app } = await launchShell({
    lang: 'ja',
    onboardingSeen: true,
    settings: { lang: 'ja', theme: 'dark' },
    openFile: deck,
    recordVideo: false,
    videoDir: 'slides-template-gallery-narrow',
  })
  try {
    const page = await waitForPageWithUrl(app, '://slides/')
    const log = testInfo.outputPath('gallery-ipc.ndjson')
    await observeGallery(app, log)
    const saved = await page.evaluate((name) => {
      const { slidesApi } = window as unknown as {
        slidesApi: {
          saveStyleTemplate(
            key: string,
            data: { topic: string; styleSkill: string; createdAt: string },
          ): Promise<{ ok: boolean }>
        }
      }
      return slidesApi.saveStyleTemplate(name, {
        topic: 'Saved research meeting',
        styleSkill: '# Local saved style\nUse understated teal headings.',
        createdAt: '2026-02-10T09:00:00Z',
      })
    }, SAVED)
    expect(saved.ok).toBe(true)
    await app.evaluate(({ BrowserWindow }) => {
      const [window] = BrowserWindow.getAllWindows()
      window.setMinimumSize(600, 560)
      window.setSize(660, 760)
    })
    await expect.poll(() => page.evaluate(() => innerWidth)).toBeLessThanOrEqual(680)
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
    await expect(page.locator('.thumb')).toHaveCount(1)

    const chip = page.locator(CHIP)
    await chip.click()
    const dialog = page.getByRole('dialog', { name: 'テンプレートを選ぶ' })
    await expect(dialog.locator(BUILTINS)).toHaveCount(72)
    await expect(dialog.getByRole('status')).toHaveText('テンプレート（73件）')
    const search = dialog.locator('[data-template-search]')
    const detail = dialog.locator('[data-preview-template]')
    await search.fill('Precision Briefing')
    await expect(detail).toHaveAttribute('data-preview-template', PRECISION)
    await expect(detail.locator('[data-preview-role] canvas')).toBeAttached()
    expect(
      (await probe(log)).requests.some(([id, lang]) => id === PRECISION && lang === 'en'),
    ).toBe(true)
    expect((await probe(log)).requests.every(([, lang]) => lang === 'en')).toBe(true)
    const layout = await dialog.locator('.ai-tpl-dialog-content').evaluate((content) => {
      const list = content.querySelector('.ai-tpl-list-pane')!.getBoundingClientRect()
      const detail = content.querySelector('.ai-tpl-detail')!.getBoundingClientRect()
      return {
        stacked: detail.top >= list.bottom - 1,
        overflows: content.scrollWidth > content.clientWidth + 1,
      }
    })
    expect(layout).toEqual({ stacked: true, overflows: false })
    await detail.scrollIntoViewIfNeeded()
    await page.screenshot({ path: testInfo.outputPath('gallery-ja-dark-narrow.png') })

    await search.fill(SAVED)
    await dialog.getByRole('button', { name: SAVED }).click()
    await expect(detail).toHaveAttribute('data-preview-kind', 'saved')
    await expect(detail).toContainText('Saved research meeting')
    await expect(detail).toContainText('この保存済みスタイルにプレビューはありません。')
    await expect(detail.locator('canvas')).toHaveCount(0)
    await search.focus()
    await page.keyboard.press(ADD_SLIDE)
    await expect(page.locator('.thumb')).toHaveCount(1)
    await dialog.getByRole('button', { name: SAVED }).focus()
    await page.keyboard.press(UNDO)
    await page.keyboard.press('Delete')
    await expect(page.locator('.thumb')).toHaveCount(1)
    expect(await selection(page)).toBeNull()
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await expect(chip).toBeFocused()
    expect(await selection(page)).toBeNull()
    const dirty = await page.evaluate(() => {
      const { slidesApi } = window as unknown as { slidesApi: { isDirty(): Promise<boolean> } }
      return slidesApi.isDirty()
    })
    expect(dirty).toBe(false)
    expect(await sha256(deck)).toBe(original)
    expect((await probe(log)).sends).toBe(0)
  } finally {
    await app.close()
  }
})
