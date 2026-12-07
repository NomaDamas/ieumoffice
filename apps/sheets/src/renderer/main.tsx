
/* dazzi-live-skill-bridge-helper */
;(function () {
  const g = globalThis as unknown as Record<string, unknown>;
  if (typeof g.__dazziRegisterOfficeSkill === "function") return;
  g.__dazziRegisterOfficeSkill = function (kind: string, skill: {
    systemPrompt?: string;
    tools?: Array<{ name: string; description?: string; inputSchema?: Record<string, unknown>; input_schema?: Record<string, unknown> }>;
    buildContext?: () => string;
    executeTool: (call: { id: string; name: string; input: Record<string, unknown> }) => Promise<unknown> | unknown;
  }) {
    g.__dazziOfficeSkill = {
      kind,
      getDescriptor() {
        return {
          kind,
          systemPrompt: typeof skill.systemPrompt === "string" ? skill.systemPrompt : "",
          context: typeof skill.buildContext === "function" ? String(skill.buildContext() ?? "") : "",
          tools: Array.isArray(skill.tools)
            ? skill.tools.map((t) => ({
                name: t.name,
                description: typeof t.description === "string" ? t.description : "",
                inputSchema: t.inputSchema ?? t.input_schema ?? { type: "object", properties: {} },
              }))
            : [],
        };
      },
      async executeTool(name: string, args: Record<string, unknown>) {
        const res = await skill.executeTool({ id: "dazzi-" + Date.now(), name, input: args ?? {} });
        if (typeof res === "string") return { content: res, isError: false };
        if (res && typeof res === "object") {
          const rec = res as { content?: unknown; isError?: boolean; is_error?: boolean; output?: unknown; error?: unknown };
          const text =
            typeof rec.content === "string"
              ? rec.content
              : typeof rec.output === "string"
                ? rec.output
                : JSON.stringify(rec.content ?? rec.output ?? rec);
          return { content: text, isError: Boolean(rec.isError || rec.is_error || rec.error) };
        }
        return { content: String(res ?? ""), isError: false };
      },
    };
  };
})();

import ReactDOM from 'react-dom/client'
import { htmlDir, htmlLang, type Lang } from '@genoffice/i18n'
import { applyAiPanelPrefs, installRibbonHorizontalScroll, installScreenTips } from '@genoffice/ui'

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
import '@genoffice/ui/image-viewer.css'
import '@univerjs/preset-sheets-core/lib/index.css'

import { App } from './App'
import {
  installCanvasFontFallback,
  registerTextDingbatsFace,
  untilCellFontsLoaded,
} from './cell-font-fallback'
import { LocaleProvider, setModuleLang } from './i18n/locale'
import { registerTemplateFonts } from './template-fonts'
import type { DocTheme, UiTheme } from '../shared/desktop-api'
import './styles.css'
import '@genoffice/ui/ai-panel.css'

if (import.meta.hot) {
  import.meta.hot.on('vite:beforeUpdate', ({ updates }) => {
    const replacesUniverRuntime = updates.some(
      ({ path }) => path.endsWith('/App.tsx') || path.endsWith('/univer-sync.ts'),
    )
    if (replacesUniverRuntime) window.location.reload()
  })
}

const root = document.getElementById('root')
if (!root) throw new Error('Missing application root.')

installScreenTips()
installRibbonHorizontalScroll()
installCanvasFontFallback()
// URL-backed faces: no file is read until text first uses its family
registerTemplateFonts()

function applyTheme(theme: UiTheme): void {
  if (theme === 'system') document.documentElement.removeAttribute('data-theme')
  else document.documentElement.setAttribute('data-theme', theme)
}

function applyDocumentTheme(theme: DocTheme): void {
  // data-doc-theme drives the canvas/paper (genoffice#1811); absent means 'follow' the UI theme
  if (theme === 'follow') document.documentElement.removeAttribute('data-doc-theme')
  else document.documentElement.setAttribute('data-doc-theme', theme)
}

// Canvas fillText never triggers @font-face downloads, so the bundled Carlito
// faces (Calibri/Aptos aliases in styles.css) must be loaded before Univer's
// first skeleton — MDW, wrap points, and #### overflow all measure with them.
// The Office-font aliases load with each workbook (openLazyWorkbook).
async function loadCellFonts(): Promise<void> {
  const loads: Promise<unknown>[] = [registerTextDingbatsFace()]
  for (const variant of ['', 'bold ', 'italic ', 'italic bold ']) {
    for (const family of ['Calibri', 'Aptos', "'Aptos Narrow'", 'Carlito']) {
      loads.push(document.fonts?.load?.(`${variant}16px ${family}`)?.catch(() => {}) ?? [])
    }
  }
  await untilCellFontsLoaded(Promise.all(loads))
}

async function bootstrap(): Promise<void> {
  let lang: Lang = 'zh'
  let theme: UiTheme = 'system'
  let docTheme: DocTheme = 'follow'
  try {
    // per-promise catch: standalone runs have no app:get-theme handler, and
    // that rejection must not drop a resolved language
    ;[lang, theme, docTheme] = await Promise.all([
      window.desktopApi.getLanguage().catch(() => 'zh' as const),
      window.desktopApi.getTheme().catch(() => 'system' as const),
      window.desktopApi.getDocumentTheme?.().catch(() => 'follow' as const),
    ])
  } catch {
    /* dev renderer without the preload bridge */
  }
  setModuleLang(lang)
  document.documentElement.lang = htmlLang(lang)
  document.documentElement.dir = htmlDir(lang)
  applyTheme(theme)
  applyDocumentTheme(docTheme ?? 'follow')
  await loadCellFonts()
  // A spare view can receive a file while its renderer is still booting.
  // Check the queued path before the first React paint so it never looks Ready.
  const queuedWorkbookAtBoot = await window.desktopApi?.hasQueuedWorkbook?.().catch(() => false)
  window.desktopApi?.onThemeChanged(applyTheme)
  window.desktopApi?.onDocumentThemeChanged?.(applyDocumentTheme)
  await window.desktopApi
    ?.getAiPanelPrefs?.()
    .then(applyAiPanelPrefs)
    .catch(() => {})
  window.desktopApi?.onAiPanelPrefsChanged?.(applyAiPanelPrefs)
  ReactDOM.createRoot(root!).render(
    <LocaleProvider initial={lang}>
      <App queuedWorkbookAtBoot={queuedWorkbookAtBoot === true} />
    </LocaleProvider>,
  )
}

void bootstrap()
