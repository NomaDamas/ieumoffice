import type { Lang } from '@genoffice/i18n'
import type { MobileTheme } from '@genoffice/mobile-bridge/transport'

export const STARTUP_TIMEOUT_MS = 2500
export const STARTUP_THEME_KEY = 'ieum-mobile:startup-theme'
export const STARTUP_LANG_KEY = 'ieum-mobile:startup-lang'

export function readStartupValue<T>(read: Promise<T>): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), STARTUP_TIMEOUT_MS)
    const finish = (value: T | null) => {
      clearTimeout(timer)
      resolve(value)
    }
    read.then(finish, () => finish(null))
  })
}

export function rememberStartupPrefs(theme: MobileTheme, lang: Lang): void {
  try {
    localStorage.setItem(STARTUP_THEME_KEY, theme)
    localStorage.setItem(STARTUP_LANG_KEY, lang)
  } catch {
    // A blocked WebView cache must not interfere with the saved settings.
  }
}

export function dismissStartupSplash(doc: Document): void {
  const splash = doc.getElementById('launch-splash')
  if (!splash || splash.classList.contains('is-leaving')) return
  const remove = () => {
    splash.remove()
    delete doc.documentElement.dataset.launching
    delete doc.documentElement.dataset.launchTheme
  }
  if (doc.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
    remove()
    return
  }
  const timer = setTimeout(remove, 250)
  splash.addEventListener(
    'transitionend',
    () => {
      clearTimeout(timer)
      remove()
    },
    { once: true },
  )
  splash.setAttribute('aria-hidden', 'true')
  splash.classList.add('is-leaving')
}
