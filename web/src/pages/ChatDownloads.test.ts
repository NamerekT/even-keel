// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { viewOf, type DownloadRow } from '../../../src/browser/download-list.js'
import type { AppDownloadsState } from '../desktop/bridge.js'
import { fakeAppDownloads } from '../desktop/downloads.fixture.js'
import { downloadWays } from '../live/downloadList.js'
import { ChatDownloads, SHOWN_MS } from './ChatDownloads.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

const file = (n: number, more: Partial<DownloadRow> = {}): DownloadRow => ({ id: `d${n}`, project: 'p', chat: 'c', name: `report-${n}.pdf`, site: 'example.com', by: 'agent', at: n, size: 2048, state: 'ready', ...more })

let host: HTMLElement
let root: Root
let files: DownloadRow[]
let acted: unknown[]
const real = { ...downloadWays }

const settle = (ms = 0) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
const show = async () => {
  await act(async () => root.render(createElement(ChatDownloads, { session: 's1', chat: 'c' })))
  await settle()
}
const button = () => host.querySelector<HTMLButtonElement>('.downloads__button')!
const press = async (element: Element) => {
  await act(async () => void (element as HTMLElement).click())
  await settle()
}
const names = (within: ParentNode) => [...within.querySelectorAll('.dl-row__name')].map((each) => each.textContent)

beforeEach(() => {
  vi.useFakeTimers()
  localStorage.clear()
  files = []
  acted = []
  downloadWays.list = async (_session, ask) => viewOf(files, ask)
  downloadWays.act = async (_session, id, how) => void acted.push([id, how])
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  HTMLElement.prototype.showPopover = () => {}
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  Object.assign(downloadWays, real)
  vi.useRealTimers()
})

describe('the downloads of a chat', () => {
  it('lists the last five under the button, newest first, and offers the rest', async () => {
    files = [1, 2, 3, 4, 5, 6, 7].map((n) => file(n))
    await show()
    await press(button())
    const list = host.querySelector('.dl')!
    expect(names(list)).toEqual([7, 6, 5, 4, 3].map((n) => `report-${n}.pdf`))
    expect(list.querySelector('.dl__all')!.textContent).toBe('Show all (7)')
    expect(list.querySelector('a.dl-row__act')!.getAttribute('href')).toBe('/api/tab/download?session=s1&id=d7')
  })

  it('shows every file in a window and finds by name or site', async () => {
    files = [1, 2, 3, 4, 5, 6].map((n) => file(n, n === 2 ? { site: 'other.test' } : {}))
    await show()
    await press(button())
    await press(host.querySelector('.dl__all')!)
    const window_ = document.querySelector('.dlw')!
    expect(names(window_)).toHaveLength(6)
    const input = window_.querySelector('input')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'other')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await settle()
    expect(names(window_)).toEqual(['report-2.pdf'])
  })

  it('opens by itself for a download of the person, and goes; the agent only marks the button', async () => {
    files = [file(1)]
    await show()
    files = [file(2), ...files]
    await settle(3000)
    expect(host.querySelector('.dl')).toBeNull()
    expect(button().querySelector('.downloads__dot')).not.toBeNull()
    files = [file(3, { by: 'person' }), ...files]
    await settle(3000)
    expect(host.querySelector('.dl')).not.toBeNull()
    await settle(SHOWN_MS)
    expect(host.querySelector('.dl')).toBeNull()
  })

  it('cancels a file on its way and takes a broken one again', async () => {
    files = [file(1, { state: 'broken', url: 'https://example.com/a' }), file(2, { state: 'coming', got: 1024 })]
    await show()
    expect(button().querySelector('.downloads__ring')).not.toBeNull()
    await press(button())
    const [coming, broken] = [...host.querySelectorAll('button.dl-row__act')]
    await press(coming!)
    await press(broken!)
    expect(acted).toEqual([['d2', 'cancel'], ['d1', 'retry']])
  })

  it('leaves the rows of a computer that is away, with the reason and nothing to save', async () => {
    files = [file(1, { away: 'machine' })]
    await show()
    await press(button())
    expect(host.querySelector('.dl__band')!.textContent).toContain('not connected')
    expect(host.querySelector('a.dl-row__act')).toBeNull()
    expect(host.querySelector('button.dl-row__act')!.getAttribute('aria-disabled')).toBe('true')
  })
})

describe('the downloads of a chat in the desktop app', () => {
  let app: ReturnType<typeof fakeAppDownloads>
  afterEach(() => void delete window.evenKeelApp)

  const answers = () => [...host.querySelectorAll<HTMLButtonElement>('.dl__ask button')]
  const open = async (state: Partial<AppDownloadsState>) => {
    app = fakeAppDownloads(state)
    files = [file(1, { by: 'person' })]
    await show()
  }

  it('asks of the folder with the two answers, and stays while it asks', async () => {
    await open({ ask: true })
    files = [file(2, { by: 'person' }), ...files]
    await settle(3000)
    expect(host.querySelector('.dl__ask')!.textContent).toContain('saved to “Downloads”')
    expect(answers().map((each) => each.textContent)).toEqual(['Choose another folder…', 'Keep “Downloads”'])
    await settle(SHOWN_MS * 3)
    expect(host.querySelector('.dl')).not.toBeNull()
    expect(app.calls).toEqual([])
  })

  it('takes each answer', async () => {
    await open({ ask: true })
    await press(button())
    await press(answers()[0]!)
    await press(answers()[1]!)
    expect(app.calls).toEqual(['choose', 'stay'])
  })

  it('keeps the folder when the list is closed without an answer', async () => {
    await open({ ask: true })
    await press(button())
    await press(button())
    expect(app.calls).toEqual(['stay'])
  })

  it('does not answer by going to the whole list', async () => {
    await open({ ask: true })
    files = [1, 2, 3, 4, 5, 6].map((n) => file(n))
    await settle(3000)
    await press(button())
    await press(host.querySelector('.dl__all')!)
    expect(app.calls).toEqual([])
  })

  it('shows a file of this computer in its folder, by the row and by the button', async () => {
    await open({ here: ['d1'] })
    await press(button())
    expect(host.querySelector('a[href]')).toBeNull()
    await press(host.querySelector('button.dl-row__open')!)
    await press(host.querySelector('button.dl-row__act')!)
    expect(host.querySelector('button.dl-row__act')!.getAttribute('title')).toBe('Show in folder')
    expect(app.calls).toEqual(['show d1', 'show d1'])
  })

  it('saves a file of another computer as a browser does', async () => {
    await open({ here: [] })
    await press(button())
    expect(host.querySelector('a.dl-row__open')!.getAttribute('href')).toBe('/api/tab/download?session=s1&id=d1')
  })

  it('asks nothing when there is nothing to ask', async () => {
    await open({})
    await press(button())
    expect(host.querySelector('.dl__ask')).toBeNull()
  })
})
