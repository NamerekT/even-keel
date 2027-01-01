import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type { Page } from 'playwright-core'
import { SHARE_LIMIT } from '../sessions/share.js'
import type { DownloadRecords } from './download-records.js'
import type { GateTab } from './gate.js'
import { gateOwner, ownerOf, shutKey, tabsOf } from './host-helpers.js'
import { followAddress } from './host-kept.js'
import { TABS_EACH, type BrowsersDeps, type Caller, type Running } from './host-types.js'
import type { KeptTab, KeptTabs } from './kept-tabs.js'
import { Tab } from './tab.js'

/** A browser that dies is known to be gone this long after its pages closed. */
const DEATH_MS = 1_000

/** What of `Browsers` the making of a tab needs. */
export interface TabHost {
  deps: BrowsersDeps
  records: DownloadRecords
  kept: KeptTabs
  /** `Browsers.shutByPerson`. */
  shutByPerson: Set<string>
  /** By project: the theme its tabs were last watched in. */
  dark: ReadonlyMap<string, boolean>
  /** The files of the project's browser on their way either way. */
  filesOf(project: string): string
  now(): number
  say(caller: Caller, name: string, event: string): void
  /** The names no new tab of the owner takes. */
  taken(project: string, owner: string, tabs: ReadonlyMap<string, Tab>): { has(name: string): boolean }
  known(project: string): Promise<Running | undefined>
  /** The owner's tabs that are not in `tabs` and count among the `TABS_EACH` all the same: those left to the person. */
  beside(project: string, owner: string): number
  /** Writes down the sites the page goes to (`host-sites.ts`). */
  watch(project: string, page: Page): void
}

/** `id` and `openedBy` — of a tab that had a page before (`host-aside.ts`). */
export interface TabMade {
  opener?: GateTab
  lasts?: boolean
  id?: string
  openedBy?: Tab['openedBy']
}

/** Makes a tab of the caller out of a page of the browser, with the tabs its page opens. */
export function keepTab(host: TabHost, browser: Running, caller: Caller, name: string, page: Page, { opener, lasts = false, id, openedBy }: TabMade = {}): Tab {
  const { deps } = host
  const owner = ownerOf(caller)
  const fileLimit = deps.fileLimit ?? SHARE_LIMIT
  const guard = browser.gate.add(page, gateOwner(caller, owner, name), opener)
  const tab: Tab = new Tab(name, page, browser.hidden, undefined, guard, {
    folder: () => deps.folder(caller),
    staging: join(host.filesOf(caller.project), 'uploads', randomUUID()),
    downloads: browser.downloads,
    limit: fileLimit,
    downloadLimit: deps.downloadLimit ?? fileLimit,
    records: host.records,
    whose: { project: caller.project, chat: caller.task ?? caller.chat ?? '' },
    // `tab` is there by the time a page gives a file.
    by: (): 'agent' | 'person' => (tab.drive.driver === 'person' ? 'person' : 'agent'),
    keeps: deps.context !== undefined,
    ...(deps.own !== undefined && { own: deps.own }),
  })
  tab.lasts = lasts
  tab.stands = deps.leaves !== undefined ? 'leavable' : deps.context !== undefined ? 'app' : 'machine'
  tab.usedAt = host.now()
  const dark = host.dark.get(caller.project)
  if (dark !== undefined) void tab.paint(dark)
  if (opener !== undefined) tab.openedBy = opener.persons ? 'person' : 'agent'
  if (openedBy !== undefined) tab.openedBy = openedBy
  if (id !== undefined) tab.id = id
  const tabs = tabsOf(browser, owner)
  tabs.set(name, tab)
  const key = shutKey(caller.project, owner, name)
  host.shutByPerson.delete(key)
  if (deps.context === undefined) {
    host.watch(caller.project, page)
    host.kept.put({ project: caller.project, owner, name, url: '', ...(lasts && { lasts }), ...(tab.openedBy !== null && { opener: tab.openedBy }) })
    followAddress(page, browser.hidden, (url) => {
      if (tabs.get(name) === tab) host.kept.change(key, { url })
    })
  }
  page.on('close', () => {
    if (tabs.get(name) !== tab) return
    tabs.delete(name)
    if (browser.closing) return
    host.say(caller, name, 'closed: its page closed by itself, by the app or in a crash')
    const kept = host.kept.get(key)
    host.kept.delete(key)
    if (kept !== undefined) setTimeout(() => void diedWith(host, browser, kept), DEATH_MS).unref()
  })
  page.on('popup', (popup) => {
    if (tabs.size + host.beside(caller.project, owner) >= TABS_EACH) {
      tab.note(`the page opened one more tab, which was closed: at most ${TABS_EACH} are open at once`)
      tab.person.noRoom(TABS_EACH)
      return void popup.close().catch(() => {})
    }
    const taken = host.taken(caller.project, owner, tabs)
    let number = 1
    while (taken.has(`popup-${number}`)) number++
    keepTab(host, browser, caller, `popup-${number}`, popup, { opener: guard, lasts })
    host.say(caller, `popup-${number}`, `opened ${deps.context === undefined ? 'on the machine' : 'in the app'} by the page, from tab ${name}`)
    tab.note(`the page opened a new tab: popup-${number}`)
  })
  deps.onTab?.(caller, tab, tabs)
  return tab
}

/**
 * A browser that dies closes its pages too: such a tab was not closed on purpose, and is to be there again. One
 * closed here since (`closing`: a stop of the service, an idle end) was alive when the page closed.
 */
async function diedWith(host: TabHost, browser: Running, tab: KeptTab): Promise<void> {
  if ((await host.known(tab.project)) === browser || browser.closing || host.kept.get(shutKey(tab.project, tab.owner, tab.name)) !== undefined) return
  host.kept.put(tab)
}
