import * as electron from 'electron'
import type { BeforeSendResponse, OnBeforeSendHeadersListenerDetails } from 'electron'

type Frame = { readonly url: string; readonly detached: boolean; readonly parent: Frame | null }
type Request = Pick<
  OnBeforeSendHeadersListenerDetails,
  'url' | 'method' | 'resourceType' | 'initiatorOrigin' | 'requestHeaders'
> & { readonly frame?: Frame | null }

export const youtubePlayerFilter = { urls: ['https://www.youtube-nocookie.com/embed/*'] }
const DEFAULT_REFERER_ORIGIN = 'https://io.github.pblsketch.ieumoffice/'

function isAllowedTopUrl(url: string): boolean {
  return url.startsWith('genoffice-app://') || url.startsWith('file:///')
}

function isAllowedInitiator(origin: string | undefined): boolean {
  if (origin === undefined) return true
  return (
    origin === 'file://' ||
    origin === 'null' ||
    origin.startsWith('genoffice-app://')
  )
}

export function youtubePlayerHeaders(
  request: Request,
  top: Frame | null,
  referer = DEFAULT_REFERER_ORIGIN,
): BeforeSendResponse {
  if (!top || request.resourceType !== 'subFrame' || request.method !== 'GET') return {}
  if (!/^https:\/\/www\.youtube-nocookie\.com\/embed\/[A-Za-z0-9_-]{11}$/.test(request.url)) return {}
  const frame = request.frame
  if (!frame || frame.detached || top.detached || !isAllowedTopUrl(top.url)) return {}
  if (!isAllowedInitiator(request.initiatorOrigin)) return {}
  if (frame !== top && (frame.parent !== top || (frame.url !== '' && frame.url !== 'about:blank'))) return {}
  const fields = Object.keys(request.requestHeaders).filter((name) => name.toLowerCase() === 'referer')
  if (fields.some((name) => request.requestHeaders[name] !== '')) return {}
  const headers = { ...request.requestHeaders }
  for (const name of fields) delete headers[name]
  headers.Referer = referer
  return { requestHeaders: headers }
}

let installed = false

export function installYoutubePlayerReferrer(referer = DEFAULT_REFERER_ORIGIN): void {
  if (installed) return
  let defaultSession: typeof electron.session.defaultSession | undefined
  try {
    defaultSession = electron.session?.defaultSession
  } catch {
    return
  }
  if (!defaultSession?.webRequest) return
  installed = true
  defaultSession.webRequest.onBeforeSendHeaders(youtubePlayerFilter, (details, respond) => {
    let wc: ReturnType<typeof electron.webContents.fromId> | null = null
    try {
      wc =
        typeof details.webContentsId === 'number'
          ? electron.webContents?.fromId(details.webContentsId)
          : null
    } catch {
      wc = null
    }
    const top = wc && !wc.isDestroyed() ? wc.mainFrame : null
    respond(youtubePlayerHeaders(details, top, referer))
  })
}
