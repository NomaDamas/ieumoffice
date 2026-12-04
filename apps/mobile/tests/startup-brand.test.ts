import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { LANGS } from '../../../packages/i18n/src/index'
import { productName } from '../../../packages/i18n/src/product'
import { inlineStartupSplash } from '../config/startupSplash'
import { STARTUP_LANG_KEY } from '../src/renderer/startup'

const html = inlineStartupSplash(
  readFileSync(
    resolve(dirname(fileURLToPath(import.meta.url)), '../src/renderer/index.html'),
    'utf8',
  ),
)

function bootBrand(language: string, cachedLanguage: string | null, storageBlocked = false) {
  const document = new DOMParser().parseFromString(html, 'text/html')
  const localStorage = {
    getItem(key: string) {
      if (storageBlocked) throw new Error('Storage blocked')
      return key === STARTUP_LANG_KEY ? cachedLanguage : null
    },
  }
  for (const script of document.querySelectorAll('script:not([src])')) {
    const run = new Function('document', 'navigator', 'localStorage', script.textContent ?? '')
    run(document, { language }, localStorage)
  }
  const brand = document.querySelector<HTMLSpanElement>('#launch-product-name')
  return { name: brand?.textContent, lang: brand?.lang }
}

describe('startup product name before the app bundle loads', () => {
  it.each(LANGS)('uses the cached %s language ahead of the browser language', (lang) => {
    const browserLanguage = lang === 'ko' ? 'en-US' : 'ko-KR'
    expect(bootBrand(browserLanguage, lang)).toEqual({
      name: productName(lang),
      lang: lang === 'ko' ? 'ko' : 'en',
    })
  })

  it.each(['ko-KR', 'en-US', 'fr-FR', 'zz-ZZ'])(
    'uses the browser locale %s without a cache',
    (lang) => {
      expect(bootBrand(lang, null)).toEqual({
        name: productName(lang),
        lang: lang === 'ko-KR' ? 'ko' : 'en',
      })
    },
  )

  it('uses the browser language even when storage is blocked', () => {
    expect(bootBrand('ko-KR', 'en', true)).toEqual({ name: productName('ko'), lang: 'ko' })
  })
})
