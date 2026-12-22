// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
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
const press = () => act(async () => host.querySelector<HTMLAnchorElement>('a.share__file')!.click())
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
  expect(host.querySelector('.share__gone')).toBeNull()
  expect(host.querySelector('[role=alert]')!.textContent).toContain('120')
  asked.mockImplementationOnce(async () => new Response('All green.'))
  await act(async () => host.querySelector<HTMLButtonElement>('.read-failure button')!.click())
  expect(host.querySelector('.read-failure')).toBeNull()
  await vi.waitFor(() => expect(host.textContent).toContain('All green.'))

  asked.mockImplementationOnce(async () => new Response(null, { status: 404 }))
  await draw('audit.md', '/api/sessions/s-1/shared/call-2/0')
  expect(host.querySelector('.share__gone')).not.toBeNull()
})
