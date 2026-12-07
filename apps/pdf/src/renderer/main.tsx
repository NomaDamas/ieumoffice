;(function () {
  const g = globalThis as unknown as Record<string, unknown>
  if (typeof g.__dazziRegisterOfficeSkill === 'function') return
  g.__dazziRegisterOfficeSkill = function (
    kind: string,
    skill: {
      systemPrompt?: string
      tools?: Array<{
        name: string
        description?: string
        inputSchema?: Record<string, unknown>
        input_schema?: Record<string, unknown>
      }>
      buildContext?: () => string
      executeTool: (call: {
        id: string
        name: string
        input: Record<string, unknown>
      }) => Promise<unknown> | unknown
    },
  ) {
    g.__dazziOfficeSkill = {
      kind,
      getDescriptor() {
        return {
          kind,
          systemPrompt: typeof skill.systemPrompt === 'string' ? skill.systemPrompt : '',
          context: typeof skill.buildContext === 'function' ? String(skill.buildContext() ?? '') : '',
          tools: Array.isArray(skill.tools)
            ? skill.tools.map((t) => ({
                name: t.name,
                description: typeof t.description === 'string' ? t.description : '',
                inputSchema: t.inputSchema ?? t.input_schema ?? { type: 'object', properties: {} },
              }))
            : [],
        }
      },
      async executeTool(name: string, args: Record<string, unknown>) {
        const res = await skill.executeTool({
          id: 'dazzi-' + Date.now(),
          name,
          input: args ?? {},
        })
        if (typeof res === 'string') return { content: res, isError: false }
        if (res && typeof res === 'object') {
          const rec = res as {
            content?: unknown
            isError?: boolean
            is_error?: boolean
            output?: unknown
            error?: unknown
          }
          const text =
            typeof rec.content === 'string'
              ? rec.content
              : typeof rec.output === 'string'
                ? rec.output
                : JSON.stringify(rec.content ?? rec.output ?? rec)
          return { content: text, isError: Boolean(rec.isError || rec.is_error || rec.error) }
        }
        return { content: String(res ?? ''), isError: false }
      },
    }
  }
})()

import { createRoot } from 'react-dom/client'
import { htmlDir, htmlLang, type Lang } from '@genoffice/i18n'
import App from './App'
import { LocaleProvider } from './i18n/locale'
import type { UiTheme } from '../shared/ipc'
import '@genoffice/ui/tokens.css'
import '@genoffice/ui/screentip.css'
import '@genoffice/ui/ai-model-picker.css'
import '@genoffice/ui/ai-queue-strip.css'
import '@genoffice/ui/ai-usage.css'
import '@genoffice/ui/color-picker.css'
import '@genoffice/ui/dropdown.css'
import '@genoffice/ui/ribbon-collapse.css'
import '@genoffice/ui/markdown.css'
import '@genoffice/ui/ai-panel-prefs.css'
import '@genoffice/ui/ai-scope-quote.css'
import './styles.css'
import '@genoffice/ui/ai-panel.css'
import { applyAiPanelPrefs, installMiddleAutoscroll, installRibbonHorizontalScroll, installScreenTips } from '@genoffice/ui'

installScreenTips()
installRibbonHorizontalScroll()
// the middle button: a click autoscrolls, a drag grabs the page as it always has
installMiddleAutoscroll(window, { drag: 'pan' })

function applyTheme(theme: UiTheme): void {
  if (theme === 'system') document.documentElement.removeAttribute('data-theme')
  else document.documentElement.setAttribute('data-theme', theme)
}

void (async () => {
  const [lang, theme] = await Promise.all([
    window.pdfApi.getLanguage().catch(() => 'zh' as const),
    window.pdfApi.getTheme().catch(() => 'system' as const),
  ])
  document.documentElement.lang = htmlLang(lang as Lang)
  document.documentElement.dir = htmlDir(lang)
  applyTheme(theme)
  window.pdfApi.onThemeChanged(applyTheme)
  await window.pdfApi
    ?.getAiPanelPrefs?.()
    .then(applyAiPanelPrefs)
    .catch(() => {})
  window.pdfApi?.onAiPanelPrefsChanged?.(applyAiPanelPrefs)
  createRoot(document.getElementById('root')!).render(
    <LocaleProvider initial={lang}>
      <App />
    </LocaleProvider>,
  )
})()
