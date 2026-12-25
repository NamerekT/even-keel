// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ChatFile } from './feedFiles.js'
import type { ChatTab } from './chatTabs.js'
import { tabWays, type TabHostState } from './liveTabs.js'
import { useOpenFile } from './useOpenFile.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

const HOST: TabHostState = { session: 's-1', chat: 'ABC/ABC-1', onHub: true }
const file = (name: string): ChatFile => ({ ref: `shared/s-1/call-1/0/${name}`, name, url: '/x', path: `/srv/repo/${name}`, sent: false })
const page: ChatTab = { kind: 'page', ref: 'report', title: 'report.html', file: { ref: file('report.html').ref, path: '/srv/repo/report.html' } }

let root: Root
let openFile: (file: ChatFile, at?: number) => Promise<void>
const opened = vi.fn<(tab: ChatTab, at?: number) => void>()
const browser = vi.spyOn(tabWays, 'open')

const draw = (tabs: ChatTab[] = [], host: TabHostState | null = HOST, chat = 'ABC/ABC-1') =>
  act(async () => root.render(createElement(Probe, { tabs, host, chat })))

function Probe({ tabs, host, chat }: { tabs: ChatTab[]; host: TabHostState | null; chat: string }) {
  openFile = useOpenFile({ chat, tabs, open: opened }, host)
  return null
}

beforeEach(() => {
  opened.mockReset()
  browser.mockReset()
  root = createRoot(document.createElement('div'))
})
afterEach(() => act(async () => root.unmount()))

it('opens a text as a tab of the page itself, with no browser asked', async () => {
  await draw()
  await openFile(file('order.ts'))
  expect(browser).not.toHaveBeenCalled()
  expect(opened).toHaveBeenCalledExactlyOnceWith({ kind: 'file', ref: 'shared/s-1/call-1/0/order.ts', title: 'order.ts', path: '/srv/repo/order.ts' })
})

it("opens HTML in the session's browser, the tab knowing its file", async () => {
  browser.mockResolvedValue('report')
  await draw()
  await openFile(file('report.html'))
  expect(browser).toHaveBeenCalledExactlyOnceWith('s-1', { file: '/srv/repo/report.html' })
  expect(opened).toHaveBeenCalledExactlyOnceWith(page)
})

it("shows HTML by itself without a browser, and in a transcript that is only read", async () => {
  browser.mockRejectedValue(new Error('no engine'))
  await draw()
  await openFile(file('report.html'))
  await draw([], null)
  await openFile(file('report.html'))
  expect(browser).toHaveBeenCalledTimes(1)
  expect(opened.mock.calls.map(([tab]) => tab.kind)).toEqual(['file', 'file'])
})

it('goes to the tab that shows the file already', async () => {
  await draw([page])
  await openFile(file('report.html'))
  expect(browser).not.toHaveBeenCalled()
  expect(opened).toHaveBeenCalledExactlyOnceWith(page)
})

it('gives the tab the place among the tabs it was dropped at (BTN-2387)', async () => {
  await draw()
  await openFile(file('order.ts'), 1)
  expect(opened).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ title: 'order.ts' }), 1)
})

it('opens nothing in the chat that took the place of its own', async () => {
  let come = (_name: string) => {}
  browser.mockReturnValue(new Promise((done) => { come = done }))
  await draw()
  const waits = openFile(file('report.html'))
  await draw([], HOST, 'ABC/ABC-2')
  come('report')
  await waits
  expect(opened).not.toHaveBeenCalled()
})
