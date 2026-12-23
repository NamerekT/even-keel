// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { LiveSource } from '../live/connection.js'
import { LiveProvider } from '../live/context.js'
import { fileRef } from './feedFiles.js'
import { FileTab } from './FileTab.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))

const snapshot = { state: null, link: 'live' }
const source = { subscribe: () => () => {}, snapshot: () => snapshot, sharedUrl: (session: string, tool: string, index: number) => `/api/shared/${session}/${tool}/${index}` } as unknown as LiveSource
const asked = vi.fn<typeof fetch>()
let host: HTMLElement
let root: Root

const settle = async () => {
  for (let phase = 0; phase < 4; phase++) await act(async () => vi.advanceTimersByTimeAsync(1_000))
}
const show = async (name: string, ref = fileRef({ session: 's-1', tool: 'call-1', index: 0, name })) => {
  await act(async () => root.render(createElement(LiveProvider, { source, children: createElement(FileTab, { tab: { kind: 'file', ref, title: name }, onClose: () => {} }) })))
  await settle()
}
const answers = (body: string, init?: ResponseInit) => asked.mockImplementation(async () => new Response(body, init))
const button = (name: string) => [...host.querySelectorAll('button')].find((each) => each.textContent === name || each.getAttribute('aria-label') === name)
const press = async (name: string) => {
  await act(async () => button(name)!.click())
  await settle()
}

beforeEach(() => {
  vi.useFakeTimers()
  asked.mockReset()
  vi.stubGlobal('fetch', asked)
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => {} } })
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.useRealTimers()
})

it('shows code by numbered lines, with the download and the copy but no second look', async () => {
  answers('const a = 1\nconst b = 2\n')
  await show('order.ts')
  expect(host.querySelector('.file-view__lines')?.textContent).toBe('const a = 1\nconst b = 2\n')
  expect(host.querySelector('.file-view__numbers')?.textContent).toBe('1\n2')
  expect(button('Source')).toBeUndefined()
  expect(button('Copy the text')).toBeDefined()
  expect(host.querySelector('a[download]')?.getAttribute('href')).toBe('/api/shared/s-1/call-1/0')
  expect(host.querySelector('.file-view__cut')).toBeNull()
})

it('shows a log as a text of its own, with no numbers', async () => {
  answers('one\ntwo')
  await show('service.log')
  expect(host.querySelector('.file-view--text')?.textContent).toBe('one\ntwo')
  expect(button('Source')).toBeUndefined()
})

it('shows a markdown laid out, and its source', async () => {
  answers('All **green**.')
  await show('audit.md')
  expect(host.querySelector('.file-view--markdown strong')?.textContent).toBe('green')
  await press('Source')
  expect(host.querySelector('.file-view__lines')?.textContent).toBe('All **green**.')
  expect(asked).toHaveBeenCalledTimes(1)
})

it("gives HTML to a frame with scripts and no origin, never an address of the session's file", async () => {
  answers('<h1>Report</h1>')
  await show('report.html')
  const frame = host.querySelector('iframe')!
  expect(frame.getAttribute('sandbox')).toBe('allow-scripts')
  expect(frame.getAttribute('src')).toBe('/file-frame.html')
  expect(frame.hasAttribute('srcdoc')).toBe(false)
  await press('Source')
  expect(host.querySelector('iframe')).toBeNull()
  expect(host.querySelector('.file-view__lines')?.textContent).toBe('<h1>Report</h1>')
})

it('reads the start of a big file alone and says so', async () => {
  answers('x'.repeat(524_288), { status: 206, headers: { 'content-range': 'bytes 0-524287/3000000' } })
  await show('service.log')
  expect(asked.mock.lastCall![1]).toMatchObject({ headers: { range: 'bytes=0-524287' } })
  expect(host.querySelector('.file-view__cut')?.textContent).toContain('Only the start of the file is shown')
  expect(button('Copy the text shown')).toBeDefined()
  expect(host.querySelector('a[download]')).not.toBeNull()
})

it('says that the file is empty', async () => {
  answers('')
  await show('notes.txt')
  expect(host.textContent).toContain('The file is empty')
  expect(button('Copy the text')).toBeUndefined()
})

it('says that the file is gone, and that a tab it cannot read is too', async () => {
  answers('', { status: 404 })
  await show('order.ts')
  expect(host.querySelector('.tab-frame__gone')).not.toBeNull()
  expect(host.querySelector('a[download]')).toBeNull()
  await show('order.ts', 'nonsense')
  expect(host.querySelector('.tab-frame__gone')).not.toBeNull()
})

it('has Retry for a file that did not come in time (EKR-237)', async () => {
  asked.mockImplementation(async () => Response.json({ error: 'late', notice: { code: 'machine.readLate', params: { seconds: 120 } } }, { status: 400 }))
  await show('audit.md')
  expect(host.querySelector('[role=alert]')?.textContent).toContain('120')
  answers('All green.')
  await act(async () => host.querySelector<HTMLButtonElement>('.read-failure button')!.click())
  await settle()
  expect(host.querySelector('.read-failure')).toBeNull()
  expect(host.textContent).toContain('All green.')
})
