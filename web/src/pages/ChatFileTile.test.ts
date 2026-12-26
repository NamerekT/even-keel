// @vitest-environment happy-dom
import { act, createElement, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { t } from '../i18n/index.js'
import type { LiveSource } from '../live/connection.js'
import { LiveProvider } from '../live/context.js'
import { ChatFiles, sentFile, sharedFile, type ChatFile, type ChatFilesState } from './feedFiles.js'
import { SentFiles } from './SentFiles.js'
import { ShareCard } from './ShareCard.js'
import { transcriptMedia } from './transcriptMedia.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

const URLS = { sharedUrl: (session: string, tool: string, index: number) => `/api/shared/${session}/${tool}/${index}`, sentFileUrl: (session: string, name: string) => `/api/sent/${session}/${name}` }
const MEDIA = transcriptMedia([], { image: () => '', file: () => '', shared: () => '', local: () => undefined }, 'Picture')

const snapshot = { state: null, link: 'live' }
const source = { subscribe: () => () => {}, snapshot: () => snapshot } as unknown as LiveSource
const draw = (children: ReactNode) => root.render(createElement(LiveProvider, { source, children: createElement(ChatFiles.Provider, { value: chat }, children) }))

let host: HTMLElement
let root: Root
/** Brings every tile near the view. */
let near: (() => void)[]
const asked = vi.fn<typeof fetch>()
const open = vi.fn<(file: ChatFile) => void>()
const chat: ChatFilesState = {
  shared: (share, tool, index) => sharedFile(share, tool, index, 's-1', URLS),
  sent: (path) => sentFile(path, 's-1', URLS),
  open,
}

beforeEach(() => {
  near = []
  asked.mockReset()
  open.mockReset()
  vi.stubGlobal('fetch', asked)
  vi.stubGlobal('IntersectionObserver', class {
    constructor(told: (entries: { isIntersecting: boolean }[]) => void) {
      near.push(() => told([{ isIntersecting: true }]))
    }
    observe() {}
    disconnect() {}
  })
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.useRealTimers()
})

const card = (files: string[]) =>
  act(async () =>
    draw(createElement(ShareCard, {
      tool: 'call-1', share: { caption: '', files, folder: '/srv/repo' }, url: (index: number) => URLS.sharedUrl('s-1', 'call-1', index), media: MEDIA, onOpen: () => {},
    })),
  )
const sent = (files: string[]) =>
  act(async () => draw(createElement(SentFiles, { files, media: MEDIA, onOpen: () => {} })))
const see = () => act(async () => { for (const step of near) step() })
const answers = (text: string) => asked.mockImplementation(async () => new Response(text))
const glance = () => host.querySelector('.file-glance')
const button = () => host.querySelector<HTMLButtonElement>('button.thumb-open')

it('is the same tile before and after its content came, and reads nothing out of sight', async () => {
  answers('one\ntwo')
  await card(['order.ts'])
  expect(asked).not.toHaveBeenCalled()
  expect(button()?.querySelector('.thumb--file')?.textContent).toBe('TS')
  await see()
  expect(asked).toHaveBeenCalledWith('/api/shared/s-1/call-1/0', expect.objectContaining({ headers: { range: 'bytes=0-4095' } }))
  await vi.waitFor(() => expect(glance()?.textContent).toBe('one\ntwo'))
  expect(button()?.querySelector('.thumb--file')?.contains(glance())).toBe(true)
  expect(button()?.querySelector('.thumb-name')?.textContent).toBe('order.ts')
})

it('shows a markdown laid out, and never its text in the feed', async () => {
  answers('# Report\n\nAll **green**.')
  await card(['audit.md'])
  await see()
  await vi.waitFor(() => expect(glance()?.querySelector('strong')?.textContent).toBe('green'))
  expect(host.querySelectorAll('.markdown')).toHaveLength(1)
})

it('shows HTML small, in a frame where nothing runs or takes a press', async () => {
  answers('<script>parent.hacked = 1</script><h1>Report</h1>')
  await card(['report.html'])
  await see()
  await vi.waitFor(() => expect(glance()?.querySelector('iframe')).not.toBeNull())
  expect(glance()!.querySelector('iframe')!.getAttribute('sandbox')).toBe('')
  // A picture of it would otherwise ask Even Keel's own addresses.
  expect(glance()!.querySelector('iframe')!.getAttribute('srcdoc')).toContain("default-src 'none'")
  expect(glance()!.hasAttribute('inert')).toBe(true)
})

it('opens beside the chat on a press', async () => {
  answers('one')
  await card(['order.ts'])
  expect(button()?.getAttribute('aria-label')).toBe(t.session.chat.file.open('order.ts'))
  await act(async () => button()!.click())
  expect(open).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ name: 'order.ts', path: '/srv/repo/order.ts' }))
})

it.each(['build.zip', 'budget.xlsx', 'contract.pdf'])('downloads %s, which the page cannot show', async (name) => {
  answers('P')
  await card([name])
  await see()
  expect(button()).toBeNull()
  expect(glance()).toBeNull()
  expect(host.querySelector('a[download]')?.getAttribute('href')).toBe('/api/shared/s-1/call-1/0')
})

it('crosses out only a file that is gone; one that did not come in time keeps its tile (EKR-237)', async () => {
  asked.mockImplementation(async () => Response.json({ error: 'late', notice: { code: 'machine.readLate', params: { seconds: 120 } } }, { status: 400 }))
  await card(['audit.md'])
  await see()
  expect(host.querySelector('.thumb--gone')).toBeNull()
  expect(button()).not.toBeNull()

  asked.mockImplementation(async () => new Response(null, { status: 404 }))
  await card(['late.md'])
  await see()
  await vi.waitFor(() => expect(host.querySelector('.thumb-name--gone')?.textContent).toBe('late.md'))
  expect(button()).toBeNull()
  expect(host.querySelector('a[download]')).toBeNull()
})

it('a file of the user opens as one of the session, asked again while the service has not got it yet', async () => {
  vi.useFakeTimers()
  asked.mockImplementationOnce(async () => new Response(null, { status: 404 }))
  answers('level=info')
  await sent(['/srv/repo/.temp/inbox/service.log', '/srv/repo/.temp/inbox/site/'])
  await see()
  expect(host.querySelector('.thumb--gone')).toBeNull()
  await act(async () => vi.advanceTimersByTimeAsync(60_000))
  expect(asked).toHaveBeenLastCalledWith('/api/sent/s-1/service.log', expect.anything())
  expect(glance()?.textContent).toBe('level=info')
  await act(async () => button()!.click())
  expect(open).toHaveBeenCalledWith(expect.objectContaining({ name: 'service.log', sent: true }))
  // An unpacked archive is a folder: there is nothing to open.
  expect(host.querySelectorAll('.bubble__files button')).toHaveLength(1)
})
