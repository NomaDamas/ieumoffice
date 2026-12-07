import { describe, expect, it } from 'vitest'
import { youtubePlayerHeaders } from '../src/main/youtube-player-referrer'

const validUrl = 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ'

describe('youtubePlayerHeaders', () => {
  it('adds a Referer header for YouTube nocookie subframes hosted by genoffice-app or file pages', () => {
    const top = { url: 'genoffice-app://markdown/index.html', detached: false, parent: null }
    const sub = { url: 'about:blank', detached: false, parent: top }
    const result = youtubePlayerHeaders(
      {
        url: validUrl,
        method: 'GET',
        resourceType: 'subFrame',
        initiatorOrigin: 'genoffice-app://markdown',
        requestHeaders: { Accept: 'text/html' },
        frame: sub,
      },
      top,
    )
    expect(result.requestHeaders?.Referer).toMatch(/^https:\/\//)
  })

  it('ignores non-YouTube URLs, non-GET methods, and requests with an existing Referer', () => {
    const top = { url: 'genoffice-app://markdown/index.html', detached: false, parent: null }
    const sub = { url: 'about:blank', detached: false, parent: top }
    expect(
      youtubePlayerHeaders(
        {
          url: 'https://www.youtube-nocookie.com/embed/short',
          method: 'GET',
          resourceType: 'subFrame',
          requestHeaders: {},
          frame: sub,
        },
        top,
      ),
    ).toEqual({})
    expect(
      youtubePlayerHeaders(
        {
          url: validUrl,
          method: 'POST',
          resourceType: 'subFrame',
          requestHeaders: {},
          frame: sub,
        },
        top,
      ),
    ).toEqual({})
    expect(
      youtubePlayerHeaders(
        {
          url: validUrl,
          method: 'GET',
          resourceType: 'subFrame',
          requestHeaders: { Referer: 'https://already.set/' },
          frame: sub,
        },
        top,
      ),
    ).toEqual({})
  })
})
