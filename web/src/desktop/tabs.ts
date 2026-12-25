import { notice } from '../../../src/notice/notice.js'
import type { TabWatch, TabWatchOptions } from '../live/tab.js'
import { appThat } from './app.js'
import type { AppTabNews, AppTabs } from './bridge.js'

/** The tabs of the desktop app this page is open in; `null` — a browser, or an app older than them. */
export const appTabs = (): AppTabs | null => appThat('tabs', window.evenKeelApp)?.tabs ?? null

/** Not `randomUUID`: the page of a hub reached over plain HTTP has none. */
export const newAppTab = (): string => `app:${[...crypto.getRandomValues(new Uint8Array(12))].map((each) => each.toString(16).padStart(2, '0')).join('')}`

type Listener = (news: AppTabNews) => void

const listeners = new Map<string, Set<Listener>>()
let heard: AppTabs | null = null

/** What the app tells of one tab; the returned function ends it. */
export function hearAppTab(tabs: AppTabs, id: string, listener: Listener): () => void {
  // The app has no way to stop listening: once for the page.
  if (heard !== tabs) {
    heard = tabs
    tabs.onNews((from, news) => {
      for (const each of [...(listeners.get(from) ?? [])]) each(news)
    })
  }
  const all = listeners.get(id) ?? new Set()
  listeners.set(id, all.add(listener))
  return () => {
    all.delete(listener)
    if (all.size === 0 && listeners.get(id) === all) listeners.delete(id)
  }
}

interface Options extends Pick<TabWatchOptions, 'tab' | 'onFrame' | 'onFiles' | 'onPage' | 'onPlace' | 'onState'> {
  project: string
  /** Opened when the app has no such tab, as after its restart. */
  url: string
}

/** A tab of the app told as a tab of a session (`watchTab`). Of a frame there is only its size: the site is on the screen itself. */
export function watchAppTab(tabs: AppTabs, { project, url, tab, onFrame, onFiles, onPage, onPlace, onState }: Options): TabWatch {
  let last = url
  const open = () => {
    onState({ at: 'live' })
    tabs.open({ id: tab, project, url: last })
  }
  const stop = hearAppTab(tabs, tab, (news) => {
    if (news.kind === 'page') {
      last = news.page.url
      void onFrame({ info: { ...news.size, scale: 1 }, jpeg: new Uint8Array() })
      onPage(news.page)
    }
    // A choice of files is the system's dialog, which the app opens by itself.
    if (news.kind === 'files') onFiles({ ask: null, saved: news.saved })
    if (news.kind === 'place') onPlace(news.picked, news.jpeg)
    if (news.kind !== 'gone') return
    onFiles({ ask: null, saved: [] })
    onState({ at: 'over', notice: notice(news.why === 'crashed' ? 'browser.tabCrashed' : 'browser.tabClosed', { name: tab }) })
  })
  open()
  return { input: (next) => tabs.input(tab, next), give: () => Promise.resolve(), save: (file) => tabs.save(tab, file), retry: open, close: stop }
}
