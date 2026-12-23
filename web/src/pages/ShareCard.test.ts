// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FeedLine } from '../../../src/sessions/transcript.js'
import { t } from '../i18n/index.js'
import { ShareCard } from './ShareCard.js'
import { transcriptMedia } from './transcriptMedia.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

let root: Root
let host: HTMLElement
const asked = vi.fn<typeof fetch>()
/** The downloads the browser started, by their addresses. */
let started: string[] = []

beforeEach(() => {
  started = []
  sessionStorage.clear()
  asked.mockReset()
  vi.stubGlobal('fetch', asked)
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    if (this.isConnected) this.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    else started.push(this.getAttribute('href')!)
  })
  // The browser's own download of a press the page let through.
  host.addEventListener('click', (event) => {
    const link = event.target as HTMLAnchorElement
    if (!event.defaultPrevented) started.push(link.getAttribute('href')!)
    event.preventDefault()
  })
})
afterEach(async () => {
  await act(async () => root.unmount())
  document.body.innerHTML = ''
  vi.restoreAllMocks()
  vi.useRealTimers()
})

const draw = (file: string, url: string) =>
  act(async () =>
    root.render(createElement(ShareCard, {
      tool: 'call-1', share: { caption: '', files: [file], cwd: '/work' } as never, url: () => url,
      media: transcriptMedia([], { image: () => '', file: () => '', shared: () => '', local: () => undefined }, 'Picture'), onOpen: () => {},
    })))
const press = () => act(async () => host.querySelector<HTMLAnchorElement>('a[download]')!.click())
const held = () => host.querySelector('[role=status]')!.textContent

it('downloads a file once however often it is pressed, says so, and again once it is over (EKR-237)', async () => {
  vi.useFakeTimers()
  const url = '/api/sessions/s-1/shared/call-1/0'
  await draw('build.zip', url)
  let running = true
  asked.mockImplementation(async () => Response.json({ running }))
  await press()
  expect(started).toHaveLength(1)
  expect(started[0]).toMatch(/^\/api\/sessions\/s-1\/shared\/call-1\/0\?download=[\w-]+$/)
  expect(held()).toBe('')
  vi.advanceTimersByTime(60_000)
  for (let again = 0; again < 9; again += 1) await press()
  expect(started).toHaveLength(1)
  expect(held()).toBe(t.session.chat.share.already)
  expect(asked.mock.lastCall![0]).toBe(`/api/downloads/${new URL(started[0]!, 'http://x').searchParams.get('download')}`)
  running = false
  await press()
  expect(started).toHaveLength(2)
  expect(started[1]).not.toBe(started[0])
  await act(async () => vi.advanceTimersByTime(10_000))
  expect(held()).toBe('')
})

it('crosses out only a file that is gone; one the machine did not give in time has Retry (EKR-237)', async () => {
  const notice = { code: 'machine.readLate', params: { seconds: 120 } }
  asked.mockImplementationOnce(async () => Response.json({ error: 'late', notice }, { status: 400 }))
  await draw('audit.md', '/api/sessions/s-1/shared/call-1/0')
  expect(host.querySelector('.thumb--gone')).toBeNull()
  expect(host.querySelector('[role=alert]')!.textContent).toContain('120')
  asked.mockImplementationOnce(async () => new Response('All green.'))
  await act(async () => host.querySelector<HTMLButtonElement>('.read-failure button')!.click())
  expect(host.querySelector('.read-failure')).toBeNull()
  await vi.waitFor(() => expect(host.textContent).toContain('All green.'))

  asked.mockImplementationOnce(async () => new Response(null, { status: 404 }))
  await draw('audit.md', '/api/sessions/s-1/shared/call-2/0')
  expect(host.querySelector('.thumb--gone')).not.toBeNull()
  expect(host.querySelector('.thumb-name--gone')?.textContent).toBe('audit.md')
  expect(host.querySelector('a[download]')).toBeNull()
})

it('draws a file as a tile with its extension and its name, the whole of it the download link (BTN-2215)', async () => {
  await draw('/srv/example/build.zip', '/api/sessions/s-1/shared/call-1/0')
  const link = host.querySelector<HTMLAnchorElement>('.share__files a[download]')!
  expect(link.getAttribute('aria-label')).toBe(t.session.chat.share.download('build.zip'))
  expect(link.getAttribute('download')).toBe('build.zip')
  expect(link.querySelector('.thumb--file')?.textContent).toBe('ZIP')
  expect(link.querySelector('.thumb--file svg')).not.toBeNull()
  expect(link.querySelector('.thumb-name')?.textContent).toBe('build.zip')
  expect(host.textContent).not.toContain('📎')
})

it('draws a markdown as its tile with the text under it (BTN-2215)', async () => {
  asked.mockImplementation(async () => new Response('All green.'))
  await draw('audit.md', '/api/sessions/s-1/shared/call-1/0')
  await vi.waitFor(() => expect(host.querySelector('.share__body')?.textContent).toContain('All green.'))
  const doc = host.querySelector('.share__doc')!
  expect(doc.querySelector('a[download] .thumb--file')?.textContent).toBe('MD')
  expect(doc.lastElementChild!.classList.contains('share__body')).toBe(true)
  expect(host.textContent).not.toContain('📎')
})

describe('a video a session sent (BTN-2203)', () => {
  const share = { caption: 'Demo', files: ['/srv/example/shot.png', '/srv/example/clip.mp4'], folder: '/srv/example' }
  const lines: FeedLine[] = [{ at: '2026-12-21T09:00:00.000Z', kind: 'tool', text: 'SendUserFile Demo', tool: 'toolu_s', share }]
  const shared = (tool: string, index: number) => `/api/sessions/s-2/shared/${tool}/${index}`
  const media = transcriptMedia(lines, { image: () => '', file: () => '', shared }, 'Picture')

  async function card(onOpen: (place: number) => void = () => {}) {
    await act(async () => root.render(createElement(ShareCard, { tool: 'toolu_s', share, url: (index: number) => shared('toolu_s', index), media, onOpen })))
    return host.querySelector<HTMLElement>('.share__files li:last-child')!
  }
  const broke = (row: HTMLElement) => act(async () => row.querySelector('video')!.dispatchEvent(new Event('error')))
  const link = (row: HTMLElement) => row.querySelector<HTMLAnchorElement>('a[download]')

  it('is its first frame with ▶, its name under it the download link, and opens the viewer at its place among the pictures', async () => {
    const onOpen = vi.fn()
    const row = await card(onOpen)
    expect(row.querySelector('.thumb video')?.getAttribute('src')).toBe(`${shared('toolu_s', 1)}#t=0.001`)
    expect(row.querySelector('.thumb .chat__play')).not.toBeNull()
    expect(link(row)?.textContent).toBe('clip.mp4')
    expect(link(row)?.getAttribute('href')).toBe(shared('toolu_s', 1))
    expect(link(row)?.getAttribute('aria-label')).toBe(t.session.chat.share.download('clip.mp4'))
    await act(async () => row.querySelector<HTMLButtonElement>('.thumb')!.click())
    expect(onOpen).toHaveBeenCalledWith(1)
  })

  it('downloads once by its name while the file is under way (EKR-237)', async () => {
    asked.mockImplementation(async () => Response.json({ running: true }))
    const row = await card()
    await act(async () => link(row)!.click())
    await act(async () => link(row)!.click())
    expect(started).toHaveLength(1)
    expect(row.querySelector('[role=status]')?.textContent).toBe(t.session.chat.share.already)
  })

  it('is a crossed-out tile with no player and no link when the file is gone', async () => {
    asked.mockImplementation(async () => new Response(null, { status: 404 }))
    const row = await card()
    await broke(row)
    expect(row.querySelector('video')).toBeNull()
    expect(link(row)).toBeNull()
    expect(row.querySelector('.thumb--gone')).not.toBeNull()
    expect(row.querySelector('.thumb-name--gone')?.textContent).toBe('clip.mp4')
  })

  it('keeps its tile while the page asks why the player failed', async () => {
    asked.mockImplementation(() => new Promise<Response>(() => {}))
    const row = await card()
    await broke(row)
    expect(row.querySelector('button.thumb .chat__play')).not.toBeNull()
  })

  it.each([
    ['the file is there and the browser cannot play it', async () => new Response('x', { status: 206 })],
    ['nothing answered, which does not say that the file is gone (EKR-237)', async () => Promise.reject(new TypeError('Failed to fetch'))],
  ])('is a file tile that downloads it when %s', async (_name, answer) => {
    asked.mockImplementation(answer)
    const row = await card()
    await broke(row)
    expect(asked).toHaveBeenCalledWith(shared('toolu_s', 1), expect.objectContaining({ headers: { range: 'bytes=0-0' } }))
    expect(row.querySelector('video')).toBeNull()
    expect(row.querySelector('button.thumb')).toBeNull()
    expect(link(row)?.querySelector('.thumb--file')?.textContent).toBe('MP4')
    expect(link(row)?.getAttribute('href')).toBe(shared('toolu_s', 1))
  })

  it('crosses out the tile of a picture that will not load', async () => {
    await card()
    const picture = host.querySelector<HTMLElement>('.share__files li')!
    await act(async () => picture.querySelector('img')!.dispatchEvent(new Event('error')))
    expect(picture.querySelector('.thumb--gone')).not.toBeNull()
    expect(picture.querySelector('.thumb-name--gone')?.textContent).toBe('shot.png')
  })
})
