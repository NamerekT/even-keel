import { keepSite, keptSites } from '../browser/kept-sites.js'
import type { MachineBrowser } from '../machine/services.js'
import { fail, NoticeError } from '../notice/notice.js'
import type { TabRoutes } from '../server-tab.js'
import type { Db } from '../storage/database.js'
import { sessionPlace, targetOf, type TabPlaceDeps } from './tab-place.js'

export interface BrowserSitesDeps {
  db: Db
  tabs: TabPlaceDeps
  browserOf(machine: string): Promise<MachineBrowser>
  nameOf(machine: string): Promise<string>
}

/** What a machine of a build before BTN-2704 answers (`MachineRunner.handler`). */
const NOT_KNOWN = /knows no command/

/** The sites a session's browser is signed in to, and the ones its project keeps (BTN-2704, `docs/browser/sign-ins.md`). */
export function browserSites({ db, tabs, browserOf, nameOf }: BrowserSitesDeps): Pick<TabRoutes, 'sites' | 'signOut' | 'kept' | 'keep'> {
  const there = async <T>(sessionId: string, ask: (browser: MachineBrowser, project: string) => Promise<T>): Promise<{ machine: string; answer: T }> => {
    let name: string | undefined
    try {
      const { machine, tab } = await sessionPlace(tabs, sessionId, '')
      name = await nameOf(machine)
      return { machine: name, answer: await ask(await browserOf(machine), tab.project) }
    } catch (error) {
      if (error instanceof Error && NOT_KNOWN.test(error.message)) throw fail('browser.sitesOldMachine', { name: name! }, {}, { cause: error })
      // Said of a tab, it would promise that the tab opens: here there is a list to read and a way out of it.
      const why = error instanceof NoticeError ? error.notice : undefined
      if (why?.code === 'browser.machineOffline') throw fail('browser.sitesOffline', { name: why.params.name }, {}, { cause: error })
      throw error
    }
  }
  const projectOf = async (sessionId: string): Promise<string> => (await targetOf(tabs, sessionId, '')).project
  return {
    sites: async (sessionId) => {
      const { machine, answer } = await there(sessionId, (browser, project) => browser.sites(project))
      return { machine, sites: answer }
    },
    signOut: async (sessionId, sites) => {
      // The marks are the hub's: a machine is told which to keep, never asked.
      await there(sessionId, async (browser, project) => browser.signOutSites(project, sites === undefined ? { keep: await keptSites(db, project) } : { sites }))
    },
    kept: async (sessionId) => keptSites(db, await projectOf(sessionId)),
    keep: async (sessionId, site, keep) => keepSite(db, await projectOf(sessionId), site, keep),
  }
}
