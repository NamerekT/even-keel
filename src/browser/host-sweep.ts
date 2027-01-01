/** The closing of what stands unused: idle tabs, those of ended sessions, browsers without a tab. */
import type { AsideTabs } from './host-aside.js'
import { callerOfOwner, shutKey } from './host-helpers.js'
import type { BrowserLife } from './host-life.js'
import type { SiteSignIns } from './host-sites.js'
import { IDLE_MS, type BrowsersDeps, type Caller } from './host-types.js'
import type { KeptTabs } from './kept-tabs.js'
import type { SessionFiles } from './session-files.js'

/** A session missing from two looks in a row has ended: one look may fall into its restart. */
const MISSED_LOOKS = 2

/** What of `Browsers` a sweep needs. */
export interface SweepHost {
  deps: BrowsersDeps
  life: BrowserLife
  kept: KeptTabs
  aside: AsideTabs
  signIns: SiteSignIns
  pages: SessionFiles
  /** By `project/owner`: the calls at work. */
  calls: ReadonlyMap<string, number>
  now(): number
  say(caller: Caller, name: string, event: string): void
}

export class IdleSweep {
  private readonly missed = new Map<string, number>()

  constructor(private readonly host: SweepHost) {}

  /** Closes idle tabs and those of ended sessions, then the browsers that have stood without any for `IDLE_MS`. */
  async run(): Promise<void> {
    const { deps, life, kept, aside: left, signIns, pages, calls, now, say } = this.host
    const live = deps.live()
    /** `owner` — `project/task:X` or `project/chat:X`. */
    const alive = (owner: string) => live === undefined || live.has(owner.slice(owner.indexOf(':') + 1))
    for (const [project, starting] of [...life.running]) {
      const browser = await starting.catch(() => undefined)
      if (browser === undefined) continue
      // A tab left to the person keeps its browser however long they take.
      const aside = left.of(project).length > 0
      if (aside || [...browser.tabs.values()].some((tabs) => tabs.size > 0)) life.used(project)
      for (const [owner, tabs] of [...browser.tabs]) {
        // A call that waits for a person is no sign of a session that lives.
        if (calls.has(`${project}/${owner}`) && ![...tabs.values()].some((tab) => tab.guard.held)) continue
        const gone = this.goneFor(`${project}/${owner}`, alive(`${project}/${owner}`))
        for (const [name, tab] of [...tabs]) {
          if (!gone && !tab.closed && (tab.lasts || tab.watchers > 0 || tab.guard.held || now() - tab.usedAt < IDLE_MS)) continue
          const why = tab.closed ? 'its page is gone' : gone ? 'its session ended' : `idle for ${IDLE_MS / 60_000} minutes`
          tabs.delete(name)
          kept.delete(shutKey(project, owner, name))
          await signIns.probe(project, tab.page)
          await tab.close()
          say(callerOfOwner(project, owner), name, `closed: ${why}`)
        }
        if (tabs.size === 0) browser.tabs.delete(owner)
      }
      const busy = [...calls.keys()].some((each) => each.startsWith(`${project}/`))
      if (busy || life.running.get(project) !== starting) continue
      // The desktop app's own is no process to spare a start of.
      const idle = deps.context === undefined ? IDLE_MS : 0
      if (browser.tabs.size === 0 && !aside && life.unusedFor(project) >= idle) {
        await life.end(project)
        continue
      }
      // A page may open one that is nobody's popup: no session can reach it.
      const own = new Set([browser.anchor, browser.behind, ...[...browser.tabs.values()].flatMap((tabs) => [...tabs.values()].map((tab) => tab.page))])
      for (const page of browser.context.pages()) if (!own.has(page)) void page.close().catch(() => {})
      await life.keepCookies(project, browser)
    }
    // A tab that waits to be opened again goes with its session.
    for (const whose of kept.owners()) {
      if (calls.has(whose) || !this.goneFor(`kept ${whose}`, alive(whose))) continue
      kept.deleteWhere((tab) => `${tab.project}/${tab.owner}` === whose)
    }
    const owners = new Set([...calls.keys(), ...kept.owners()])
    for (const [project, starting] of [...life.running]) {
      const browser = await starting.catch(() => undefined)
      for (const owner of browser?.tabs.keys() ?? []) owners.add(`${project}/${owner}`)
    }
    const [elsewhere, opening] = [deps.shownElsewhere?.(), deps.openingElsewhere?.()]
    const shown = (owner: string) => {
      const [project, whose] = owner.split(/\/(?:task|chat):/) as [string, string]
      return opening?.has(`${project}/${whose}`) === true || (elsewhere?.has(`${project}/${whose}`) === true && live?.has(whose) !== false)
    }
    pages.keep((owner, before) => owners.has(owner) || calls.has(owner) || shown(owner) || (before && alive(owner)))
  }

  /** Whether the owner's session has been missing for `MISSED_LOOKS` looks. */
  private goneFor(owner: string, here: boolean): boolean {
    const missed = here ? 0 : (this.missed.get(owner) ?? 0) + 1
    if (missed === 0 || missed >= MISSED_LOOKS) this.missed.delete(owner)
    else this.missed.set(owner, missed)
    return missed >= MISSED_LOOKS
  }
}
