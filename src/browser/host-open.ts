/** The opening of a tab, by a session or for the person, and of one a restart closed. */
import type { Page } from 'playwright-core'
import { fail, NoticeError } from '../notice/notice.js'
import { BrowserRefused } from './engine.js'
import { openBare, takeBack, type AsideHost, type AsideTabs } from './host-aside.js'
import { freeName, ownerOf, shutKey, TAB_NAME, tabsOf } from './host-helpers.js'
import { fileNameOf } from './host-kept.js'
import type { TabMade } from './host-tab.js'
import { TABS_EACH, type BrowsersDeps, type Caller, type Running } from './host-types.js'
import type { KeptTab, KeptTabs } from './kept-tabs.js'
import { bringIn, type LeftTab } from './left-tab.js'
import type { TabTarget } from './live.js'
import type { Patience } from './patience.js'
import type { SessionFiles } from './session-files.js'
import { reasonOf } from './steps.js'
import { refusalOf, shownAddress } from './tab-log.js'
import type { Tab } from './tab.js'

/** The turn of the files a person opens. */
export const SHOWN = '(shown)'

/** What of `Browsers` the opening of a tab needs. */
export interface OpenHost {
  deps: BrowsersDeps
  kept: KeptTabs
  aside: AsideTabs
  asideHost: AsideHost
  pages: SessionFiles
  patience: Patience<Tab>
  /** `Browsers.untold`. */
  untold: Set<string>
  /** The service is stopping, and its tabs are to open again after it. */
  restarting(): boolean
  /** Throws a notice where the machine has no browser to run. */
  installed(): void
  has(caller: Caller, name: string): Promise<boolean>
  turn<T>(caller: Caller, name: string, work: (owner: string) => Promise<T>): Promise<T>
  inTurn<T>(caller: Caller, name: string, work: (owner: string) => Promise<T>): Promise<T>
  browserOf(project: string): Promise<Running>
  full(project: string, owner: string, tabs: ReadonlyMap<string, Tab>): boolean
  taken(project: string, owner: string, tabs: ReadonlyMap<string, Tab>): { has(name: string): boolean }
  keep(browser: Running, caller: Caller, name: string, page: Page, more?: TabMade): Tab
  say(caller: Caller, name: string, event: string): void
  used<T>(tab: Tab, work: () => Promise<T>): Promise<T>
  now(): number
}

const whereOf = (deps: BrowsersDeps): string => (deps.context === undefined ? 'on the machine' : 'in the app')

/** `Browsers.open` and `Browsers.openFile`, and a file the person opens: `addressFor` says where to, within the tab's turn. */
export function openAt(host: OpenHost, caller: Caller, name: string, addressFor: (owner: string) => Promise<string>, by = 'the session'): Promise<string> {
  const since = Date.now()
  return host.turn(caller, name, async (owner) => {
    host.untold.delete(shutKey(caller.project, owner, name))
    await takeBack(host.asideHost, caller, owner, name)
    const address = await addressFor(owner)
    const browser = await host.browserOf(caller.project)
    const tabs = tabsOf(browser, owner)
    let tab = tabs.get(name)
    if (tab === undefined) {
      if (host.full(caller.project, owner, tabs)) throw new BrowserRefused(`at most ${TABS_EACH} tabs are open at once: close one (${[...tabs.keys()].join(', ')}) or open the address in it`)
      const page = await browser.context.newPage().catch(() => undefined)
      if (page === undefined) throw new BrowserRefused('the browser stopped meanwhile: open the address again')
      tab = host.keep(browser, caller, name, page)
      host.say(caller, name, `opened ${whereOf(host.deps)} by ${by}: ${browser.hidden.scrub(shownAddress(address))}`)
    }
    const opened = tab
    return host.patience.run(opened, { what: JSON.stringify(['open', address]), since, told: (text: string) => text }, () => host.used(opened, () => opened.open(address)))
  })
}

/** `Browsers.openFor`. */
export async function openForPerson(host: OpenHost, { name, ...caller }: TabTarget, url: string | null, { left, lasts = false, kept }: { left?: LeftTab; lasts?: boolean; kept?: KeptTab } = {}): Promise<string> {
  if (host.restarting()) throw fail('browser.restarting', { name })
  host.installed()
  if (name !== '' && !TAB_NAME.test(name)) throw fail('browser.noTab', { name })
  const where = whereOf(host.deps)
  try {
    return await host.inTurn(caller, SHOWN, async (owner) => {
      // It stands before the person already.
      if (host.aside.get(shutKey(caller.project, owner, name)) !== undefined) return name
      const browser = await host.browserOf(caller.project)
      const tabs = tabsOf(browser, owner)
      let tab = tabs.get(name)
      let again = false
      if (tab?.closed === true) {
        again = true
        tabs.delete(name)
        await tab.close()
        tab = undefined
      }
      if (tab !== undefined && (lasts || kept !== undefined)) return tab.name
      if (tab === undefined) {
        if (host.full(caller.project, owner, tabs)) throw fail('browser.tabsFull', { limit: TABS_EACH })
        const given = name === '' ? freeName('tab', host.taken(caller.project, owner, tabs)) : name
        const what = url === null ? 'empty' : browser.hidden.scrub(shownAddress(url))
        const how = kept !== undefined ? 'for the person, after a restart' : `by the person${again ? ' again' : ''}${left !== undefined && !lasts ? ', moved from the machine' : ''}`
        const { bare } = host.deps
        // The person's own tab of the app meets its sites with no debugger (BTN-2862).
        if (lasts && bare !== undefined) {
          await openBare(host.asideHost, bare, browser, caller, owner, given, url)
          host.say(caller, given, `opened ${where} ${how}, without the debugger: ${what}`)
          return given
        }
        tab = host.keep(browser, caller, given, await browser.context.newPage(), { lasts })
        await tab.guard.ready
        host.say(caller, tab.name, `opened ${where} ${how}: ${what}`)
        if (kept !== undefined) await restoreSelf(host, caller, tab, kept)
      }
      tab.usedAt = host.now()
      if (url !== null) {
        const address = { kind: 'url' as const, url }
        // Written before the page has it: a restart in the middle of the load loses nothing.
        if (/^https?:/.test(url)) host.kept.change(shutKey(caller.project, owner, tab.name), { url })
        tab.person.came([address])
        const { person, page } = tab
        const brought = left === undefined ? undefined : await bringIn(page, left)
        void person
          .does(address)
          .then(() => (brought === undefined ? undefined : page.waitForLoadState('domcontentloaded')))
          .catch(() => {})
          .finally(brought)
      }
      return tab.name
    })
  } catch (error) {
    const why = error instanceof NoticeError ? error.message : error instanceof BrowserRefused ? error.message : reasonOf(error)
    host.say(caller, name === '' ? '-' : name, `did not open ${where} for the person: ${refusalOf(why)}`)
    if (error instanceof NoticeError) throw error
    throw fail('browser.tabNotOpened', {}, { detail: why })
  }
}

/** What the tab was to its people before the restart, and the word its agent is owed. */
async function restoreSelf(host: OpenHost, caller: Caller, tab: Tab, { label, opener }: KeptTab): Promise<void> {
  const key = shutKey(caller.project, ownerOf(caller), tab.name)
  tab.openedBy = opener ?? null
  host.untold.add(key)
  if (label === undefined) return
  await tab.person.does({ kind: 'name', name: label })
  host.kept.change(key, { label })
}

/**
 * A tab the browser was closed under, by a restart or a crash, opens again once the person looks at it (BTN-2592): a
 * session's file by its site of before, a site by the last address. Throws why it cannot.
 */
export async function restoreTab(host: OpenHost, caller: Caller, name: string): Promise<void> {
  const kept = host.kept.get(shutKey(caller.project, ownerOf(caller), name))
  if (kept === undefined || (await host.has(caller, name))) return
  const url = kept.url === '' ? null : await host.pages.current(kept.url)
  if (url === 'gone') throw fail('browser.noFile', { file: fileNameOf(kept.url) })
  await openForPerson(host, { ...caller, name }, url, { kept, lasts: kept.lasts === true })
}
