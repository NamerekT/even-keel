// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { FeedLine } from '../../../src/sessions/transcript.js'
import { t } from '../i18n/index.js'
import { ShareCard } from './ShareCard.js'
import { transcriptMedia } from './transcriptMedia.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

let root: Root
afterEach(async () => {
  await act(async () => root?.unmount())
  document.body.innerHTML = ''
  vi.unstubAllGlobals()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
})

describe('a video a session sent (BTN-2203)', () => {
  const share = { caption: 'Demo', files: ['/srv/example/shot.png', '/srv/example/clip.mp4'], folder: '/srv/example' }
  const lines: FeedLine[] = [{ at: '2026-12-21T09:00:00.000Z', kind: 'tool', text: 'SendUserFile Demo', tool: 'toolu_s', share }]
  const shared = (tool: string, index: number) => `/shared/${tool}/${index}`
  const media = transcriptMedia(lines, { image: () => '', file: () => '', shared }, 'Picture')

  async function card(onOpen: (place: number) => void = () => {}) {
    const host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    await act(async () => root.render(createElement(ShareCard, { tool: 'toolu_s', share, url: (index: number) => shared('toolu_s', index), media, onOpen })))
    return host.querySelector<HTMLElement>('.share__files li:last-child')!
  }
  const answer = (fetched: () => Promise<Response>) => {
    const fetching = vi.fn(fetched)
    vi.stubGlobal('fetch', fetching)
    return fetching
  }
  const broke = (row: HTMLElement) => act(async () => row.querySelector('video')!.dispatchEvent(new Event('error')))
  const link = (row: HTMLElement) => row.querySelector<HTMLAnchorElement>('a[download]')

  it('is its first frame with ▶, its name under it the download link, and opens the viewer at its place among the pictures', async () => {
    const onOpen = vi.fn()
    const row = await card(onOpen)
    expect(row.querySelector('.thumb video')?.getAttribute('src')).toBe('/shared/toolu_s/1#t=0.001')
    expect(row.querySelector('.thumb .chat__play')).not.toBeNull()
    expect(link(row)?.textContent).toBe('clip.mp4')
    expect(link(row)?.getAttribute('href')).toBe('/shared/toolu_s/1')
    expect(link(row)?.getAttribute('aria-label')).toBe(t.session.chat.share.download('clip.mp4'))
    await act(async () => row.querySelector<HTMLButtonElement>('.thumb')!.click())
    expect(onOpen).toHaveBeenCalledWith(1)
  })

  it('is a crossed-out tile with no player and no link when the file is gone', async () => {
    answer(async () => new Response(null, { status: 404 }))
    const row = await card()
    await broke(row)
    expect(row.querySelector('video')).toBeNull()
    expect(link(row)).toBeNull()
    expect(row.querySelector('.thumb--gone')).not.toBeNull()
    expect(row.querySelector('.thumb-name--gone')?.textContent).toBe('clip.mp4')
  })

  it('keeps its tile while the page asks why the player failed', async () => {
    answer(() => new Promise<Response>(() => {}))
    const row = await card()
    await broke(row)
    expect(row.querySelector('button.thumb .chat__play')).not.toBeNull()
  })

  it('keeps only the download link when the file is there and the browser cannot play it', async () => {
    const fetching = answer(async () => new Response('x', { status: 206 }))
    const row = await card()
    await broke(row)
    expect(fetching).toHaveBeenCalledWith('/shared/toolu_s/1', expect.objectContaining({ headers: { range: 'bytes=0-0' } }))
    expect(row.querySelector('video')).toBeNull()
    expect(row.querySelector('.thumb')).toBeNull()
    expect(link(row)).not.toBeNull()
  })

  it('crosses out the tile of a picture that will not load', async () => {
    await card()
    const picture = document.querySelector<HTMLElement>('.share__files li')!
    await act(async () => picture.querySelector('img')!.dispatchEvent(new Event('error')))
    expect(picture.querySelector('.thumb--gone')).not.toBeNull()
    expect(picture.querySelector('.thumb-name--gone')?.textContent).toBe('shot.png')
  })
})
