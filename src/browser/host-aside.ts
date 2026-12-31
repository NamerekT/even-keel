import { randomUUID } from 'node:crypto'
import { mkdirSync, rm } from 'node:fs'
import { dirname, join } from 'node:path'
import { agentTabId, chatKey } from './app-name.js'
import type { DownloadRecords } from './download-records.js'
import { savedName } from './downloads.js'
import { BrowserRefused } from './engine.js'
import type { GateTab } from './gate.js'
import { missing, shutKey } from './host-helpers.js'
import { TABS_EACH, type AsideDownload, type AsideHooks, type AsideView, type BrowsersDeps, type Caller, type Running } from './host-types.js'
import type { Tab } from './tab.js'

/**
 * The tabs left to the person in the desktop app without the debugger, so that a sign-in meets no captcha (BTN-2714,
 * `docs/browser/app.md`, "Left to the person"): each keeps its name and place, and the next call of it takes it back.
 */

const ONLY_APP =
  "this tab is in the browser of this machine, which cannot leave it: only a tab in the user's desktop app can be left to them. Open its address there with tab_open and where app, then leave it"
const WATCHED =
  'the user watches this tab from a phone or a browser, which shows it through the debugger, so it was not left. Ask them to sign in where they watch it, or to close it there and use their desktop app'
const HELD = "a request of this tab waits for the user's yes: it was not left. Call again once they have answered"
const TAKEN_BACK = 'the tab is yours again: the user had it, so look at what the page is now before you go on'

export interface Aside {
  project: string
  owner: string
  name: string
  /** `OpenTab.id`, kept over the time the page was away. */
  id: string
  openedBy: Tab['openedBy']
  lasts: boolean
  view: AsideView
  /** The tab it was; none for a window its page opened while left. */
  was?: Tab
  /** The name of the left tab whose page opened this window: it comes back with it. */
  from?: string
}

export class AsideTabs {
  private readonly all = new Map<string, Aside>()

  get(key: string): Aside | undefined {
    return this.all.get(key)
  }

  of(project: string, owner?: string): Aside[] {
    return [...this.all.values()].filter((each) => each.project === project && (owner === undefined || each.owner === owner))
  }

  put(aside: Aside): void {
    this.all.set(shutKey(aside.project, aside.owner, aside.name), aside)
  }

  delete(key: string): Aside | undefined {
    const found = this.all.get(key)
    this.all.delete(key)
    return found
  }
}

/** A line of `tab_list`. */
export const asideLine = ({ name, view }: Aside, shown: (url: string) => string): string => {
  const [label, title] = [view.label(), view.title()]
  return `${name}${label === null ? '' : ` (the person calls it ${JSON.stringify(label)})`}: ${shown(view.url())}${title === '' ? '' : ` ${JSON.stringify(title)}`} (left to the user; a call of it takes it back)`
}

/** What of `Browsers` a tab left to the person needs. */
export interface AsideHost {
  deps: BrowsersDeps
  records: DownloadRecords
  aside: AsideTabs
  known(project: string): Promise<Running | undefined>
  say(caller: Caller, name: string, event: string): void
  keep(browser: Running, caller: Caller, name: string, page: Awaited<ReturnType<AsideView['back']>>, more: { opener?: GateTab; lasts: boolean; id: string; openedBy: Tab['openedBy'] }): Tab
  /** The folder of the project's files on their way. */
  filesOf(project: string): string
}

/** Leaves the owner's tab to the person: its page goes without the debugger and loads again. */
export async function handOver(host: AsideHost, caller: Caller, owner: string, name: string): Promise<void> {
  const { leaves } = host.deps
  if (leaves === undefined) throw new BrowserRefused(ONLY_APP)
  const key = shutKey(caller.project, owner, name)
  if (host.aside.get(key) !== undefined) return
  const tabs = (await host.known(caller.project))?.tabs.get(owner)
  const tab = tabs?.get(name)
  if (tabs === undefined || tab === undefined || tab.closed) throw missing(name, tabs, false)
  if (tab.channels > 0) throw new BrowserRefused(WATCHED)
  if (tab.guard.held) throw new BrowserRefused(HELD)
  // Before the page goes: its end is no closing of the tab.
  tabs.delete(name)
  let view: AsideView
  try {
    view = leaves(tab, hooksOf(host, caller, owner, name, tab.lasts, tabs))
  } catch (error) {
    tabs.set(name, tab)
    throw error
  }
  tab.abandon()
  put(host, caller, { project: caller.project, owner, name, id: tab.id, openedBy: tab.openedBy, lasts: tab.lasts, view, was: tab })
  host.say(caller, name, 'left to the person: the debugger is off and the page loads again')
}

/** Takes a left tab back, with the windows its page has opened; nothing for a tab that was not left. */
export async function takeBack(host: AsideHost, caller: Caller, owner: string, name: string): Promise<void> {
  const aside = host.aside.get(shutKey(caller.project, owner, name))
  if (aside === undefined) return
  const browser = await host.known(caller.project)
  if (browser === undefined) return
  await back(host, browser, caller, aside)
  for (const each of host.aside.of(caller.project, owner).filter(({ from }) => from === name)) {
    await back(host, browser, caller, each).catch((error: unknown) => host.deps.log(`browser: a window of a left tab was not taken back: ${(error as Error).message}`))
  }
}

async function back(host: AsideHost, browser: Running, caller: Caller, aside: Aside): Promise<void> {
  const { name, view, was, lasts, id, openedBy } = aside
  const label = view.label()
  let page
  try {
    page = await view.back(browser.context)
  } catch (error) {
    host.deps.log(`browser: a left tab was not taken back: ${(error as Error).message}`)
    throw new BrowserRefused(`tab ${name} could not be taken back from the user: a dialog of the page may wait for them there. Call again, or close it with tab_close`)
  }
  host.aside.delete(shutKey(aside.project, aside.owner, name))
  // What was allowed in the tab once stays allowed: its gate passes it on to the new one.
  const tab = host.keep(browser, caller, name, page, { ...(was !== undefined && { opener: was.guard as GateTab }), lasts, id, openedBy })
  if (label !== null) await tab.person.does({ kind: 'name', name: label })
  // What the page does right now comes of what the person did there.
  tab.guard.person()
  tab.note(TAKEN_BACK)
  host.say(caller, name, 'taken back by the session: the debugger is on again')
}

function put(host: AsideHost, caller: Caller, aside: Aside): void {
  host.aside.put(aside)
  aside.view.onClosed(() => {
    const key = shutKey(aside.project, aside.owner, aside.name)
    if (host.aside.get(key)?.view !== aside.view) return
    host.aside.delete(key)
    host.say(caller, aside.name, 'closed: by the person or its site, while left to them')
  })
}

/** `open` — the owner's tabs that are not left. */
function hooksOf(host: AsideHost, caller: Caller, owner: string, from: string, lasts: boolean, open: ReadonlyMap<string, Tab>): AsideHooks {
  const { deps } = host
  const names = () => new Set([...host.aside.of(caller.project, owner).map(({ name }) => name), ...open.keys()])
  return {
    room: () => names().size < TABS_EACH,
    window: (view) => {
      const taken = names()
      let number = 1
      while (taken.has(`popup-${number}`)) number++
      const name = `popup-${number}`
      const id = randomUUID()
      put(host, caller, { project: caller.project, owner, name, id, openedBy: 'person', lasts, view, from })
      host.say(caller, name, `opened in the app by the page, from tab ${from}, which is left to the person`)
      return { id, name, tabId: agentTabId(chatKey(caller.project, caller.task ?? caller.chat ?? ''), name) }
    },
    barred: async (url) => (await deps.addresses.placeOf(url, deps.rules(caller.project))) === 'closed',
    download: (file) => takeFile(host, caller, file),
  }
}

/** A file the person takes in a left view goes to their own folder, and the chat's list has it. */
function takeFile({ deps, records, filesOf }: AsideHost, caller: Caller, file: AsideDownload): void {
  const { own } = deps
  // The system asks them where to, as for any file the app has no folder for.
  if (own === undefined) return
  const id = randomUUID()
  const name = savedName(file.name)
  const from = join(filesOf(caller.project), 'aside', id)
  mkdirSync(dirname(from), { recursive: true, mode: 0o700 })
  file.save(from)
  let cancelled = false
  records.add(
    { id, project: caller.project, chat: caller.task ?? caller.chat ?? '', name, site: URL.canParse(file.url) ? new URL(file.url).host : '', by: 'person', at: Date.now(), size: 0, got: 0, state: 'coming', url: file.url },
    {
      cancel: () => {
        cancelled = true
        file.cancel()
      },
      retry: async () => {
        records.remove(id)
        file.again()
      },
    },
  )
  file.onProgress((got, size) => records.update(id, { got, size }))
  file.onDone((completed) => {
    if (cancelled) return records.remove(id)
    if (!completed) return records.update(id, { state: 'broken' })
    void own(id, from, name)
      .then(
        (kept) => records.update(id, { state: 'ready', name: kept.name, size: kept.size, got: undefined, url: undefined, path: kept.path, root: dirname(kept.path), own: true }),
        () => records.update(id, { state: 'broken' }),
      )
      .finally(() => rm(from, { force: true }, () => {}))
  })
}
