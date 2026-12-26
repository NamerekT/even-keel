// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ChatFile } from './feedFiles.js'
import type { ChatTab } from './chatTabs.js'
import { tabWays } from './liveTabs.js'
import { useOpenFile } from './useOpenFile.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

const file = (name: string): ChatFile => ({ ref: `shared/s-1/call-1/0/${name}`, name, url: '/x', path: `/srv/repo/${name}`, sent: false })
const REPORT = { ref: file('report.html').ref, path: '/srv/repo/report.html' }

let root: Root
let openFile: (file: ChatFile, at?: number) => void
const opened = vi.fn<(tab: ChatTab, at?: number) => void>()
const browser = vi.spyOn(tabWays, 'open')

const draw = (tabs: ChatTab[] = []) => act(async () => root.render(createElement(Probe, { tabs })))

function Probe({ tabs }: { tabs: ChatTab[] }) {
  openFile = useOpenFile({ tabs, open: opened })
  return null
}

beforeEach(() => {
  opened.mockReset()
  browser.mockReset()
  root = createRoot(document.createElement('div'))
})
afterEach(() => act(async () => root.unmount()))

it('opens a text as a tab that knows where the file lies', async () => {
  await draw()
  openFile(file('order.ts'))
  expect(opened).toHaveBeenCalledExactlyOnceWith({ kind: 'file', ref: 'shared/s-1/call-1/0/order.ts', title: 'order.ts', path: '/srv/repo/order.ts' })
})

it('opens HTML as a tab at once, before any browser is asked (BTN-2476)', async () => {
  await draw()
  openFile(file('report.html'))
  expect(opened).toHaveBeenCalledExactlyOnceWith({ kind: 'file', ref: REPORT.ref, title: 'report.html', file: REPORT })
  expect(browser).not.toHaveBeenCalled()
})

it.each<ChatTab>([
  { kind: 'file', ref: REPORT.ref, title: 'report.html', file: REPORT },
  { kind: 'page', ref: 'report', title: 'report.html', file: REPORT },
])('goes to the tab that shows the file already: $kind', async (tab) => {
  await draw([tab])
  openFile(file('report.html'))
  expect(opened).toHaveBeenCalledExactlyOnceWith(tab)
})

it('gives the tab the place among the tabs it was dropped at (BTN-2387)', async () => {
  await draw()
  openFile(file('order.ts'), 1)
  expect(opened).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ title: 'order.ts' }), 1)
})
