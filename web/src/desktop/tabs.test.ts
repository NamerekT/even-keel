import { describe, expect, it } from 'vitest'
import type { TabWatchState } from '../live/tab.js'
import type { AppTabNews, AppTabs } from './bridge.js'
import { hearAppTab, newAppTab, watchAppTab } from './tabs.js'

const PAGE = { url: 'https://example.com/', title: 'Example', label: null, back: false, forward: false, loading: false, driver: null, waits: false, cursor: null, selection: '', failed: null, picker: null, under: null, spots: [], tabs: [] }
const page: AppTabNews = { kind: 'page', page: PAGE, size: { width: 800, height: 600 } }

function app() {
  const did: string[] = []
  let news: (id: string, news: AppTabNews) => void = () => {}
  const note = (name: string) => (...args: unknown[]) => void did.push(`${name} ${JSON.stringify(args)}`)
  const tabs: AppTabs = {
    open: note('open'), input: note('input'), place: note('place'), cover: note('cover'), draw: note('draw'), close: note('close'), save: note('save'), signOut: async () => true,
    onNews: (listener) => {
      did.push('listens')
      news = listener
    },
  }
  return { tabs, did, tell: (id: string, what: AppTabNews) => news(id, what) }
}

function watched() {
  const { tabs, did, tell } = app()
  const told: unknown[] = []
  const states: TabWatchState[] = []
  const watch = watchAppTab(tabs, {
    project: 'p-1', url: 'https://example.com/', tab: 'app:1',
    onFrame: (frame) => void told.push(['frame', frame.info.width, frame.info.height]),
    onPage: (now) => void told.push(['page', now.title]),
    onFiles: ({ ask, saved }) => void told.push(['files', ask, ...saved.map(({ name }) => name)]),
    onPlace: (picked) => void told.push(['place', picked.id]),
    onState: (state) => void states.push(state),
  })
  return { watch, did, tell, told, states }
}

describe('watching a tab of the app', () => {
  it('opens it, and is live at once', () => {
    const { did, states } = watched()
    expect(did).toEqual(['listens', 'open [{"id":"app:1","project":"p-1","url":"https://example.com/"}]'])
    expect(states).toEqual([{ at: 'live' }])
  })

  it('tells its page and its size, and nothing of another tab', () => {
    const { tell, told } = watched()
    tell('app:2', page)
    tell('app:1', page)
    tell('app:1', { kind: 'place', picked: { id: 'x', place: null }, jpeg: new Uint8Array() })
    expect(told).toEqual([['frame', 800, 600], ['page', 'Example'], ['place', 'x']])
  })

  it('tells the files its page gave, and has the app save one', () => {
    const { watch, did, tell, told } = watched()
    tell('app:1', { kind: 'files', saved: [{ id: 'f-1', name: 'a.txt', size: 3 }] })
    expect(told).toEqual([['files', null, 'a.txt']])
    watch.save!('f-1')
    expect(did.at(-1)).toBe('save ["app:1","f-1"]')
  })

  it('has no files once the tab is gone: the app keeps them no longer', () => {
    const { tell, told } = watched()
    tell('app:1', { kind: 'gone', why: 'closed' })
    expect(told).toEqual([['files', null]])
  })

  it('says that the tab is closed or crashed, and opens it again', () => {
    const { watch, did, tell, states } = watched()
    tell('app:1', { kind: 'gone', why: 'crashed' })
    tell('app:1', { kind: 'gone', why: 'closed' })
    expect(states.slice(1)).toMatchObject([{ at: 'over', notice: { code: 'browser.tabCrashed' } }, { at: 'over', notice: { code: 'browser.tabClosed' } }])
    watch.retry()
    expect(did.at(-1)).toContain('open')
    expect(states.at(-1)).toEqual({ at: 'live' })
  })

  it('hears nothing once it is closed, and leaves the tab open', () => {
    const { watch, did, tell, told } = watched()
    watch.close()
    tell('app:1', page)
    expect(told).toEqual([])
    expect(did.some((each) => each.startsWith('close'))).toBe(false)
  })
})

it('listens to the app once, however many tabs there are', () => {
  const { tabs, did, tell } = app()
  const heard: string[] = []
  const stop = hearAppTab(tabs, 'app:1', () => heard.push('first'))
  hearAppTab(tabs, 'app:1', () => heard.push('second'))
  tell('app:1', { kind: 'leave' })
  stop()
  tell('app:1', { kind: 'leave' })
  expect(did).toEqual(['listens'])
  expect(heard).toEqual(['first', 'second', 'second'])
})

it('names every new tab anew, as the app takes it', () => {
  const [one, two] = [newAppTab(), newAppTab()]
  expect(one).toMatch(/^app:[\w-]{8,64}$/)
  expect(one).not.toBe(two)
})
