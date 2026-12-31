/** The sites a project's browser is signed in to, on the session's machine or in the desktop app (BTN-2704). */
import type { SiteRow } from '../../../src/browser/site-book.js'
import { notice, NoticeError } from '../../../src/notice/notice.js'
import type { AppTabs } from '../desktop/bridge.js'
import { answered } from './answer.js'

export interface SiteList {
  /** The machine whose browser it is; `null` — the desktop app's own. */
  machine: string | null
  sites: SiteRow[]
  /** The sites the project keeps signed in when signing out of all. */
  kept: string[]
}

/** One browser's sign-ins, as the window works with them. */
export interface SignInsSource {
  read(): Promise<SiteList>
  /** `null` — out of every site but the kept ones. */
  signOut(site: string | null): Promise<void>
  keep(site: string, keep: boolean): Promise<void>
}

const post = async (path: string, body: object): Promise<void> => {
  await answered(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
}
const get = <T>(path: string, session: string): Promise<T> => answered<T>(`${path}?${new URLSearchParams({ session })}`, { cache: 'no-store' })

/** Replaced by `dev:fake` and the tests. */
export const signInWays = {
  sites: (session: string): Promise<{ machine: string; sites: SiteRow[] }> => get('/api/tab/sites', session),
  kept: async (session: string): Promise<string[]> => (await get<{ sites: string[] }>('/api/tab/kept', session)).sites,
  signOut: (session: string, sites?: string[]): Promise<void> => post('/api/tab/sign-out', { session, ...(sites !== undefined && { sites }) }),
  keep: (session: string, site: string, keep: boolean): Promise<void> => post('/api/tab/keep', { session, site, keep }),
}

/** The browser of the session's machine, behind the hub. */
export function machineSignIns(session: string): SignInsSource {
  return {
    read: async () => {
      const [list, kept] = await Promise.all([signInWays.sites(session), signInWays.kept(session)])
      return { ...list, kept }
    },
    signOut: (site) => signInWays.signOut(session, site === null ? undefined : [site]),
    keep: (site, keep) => signInWays.keep(session, site, keep),
  }
}

/** The browser of the desktop app; `app` is `null` in one built before it could list its sites. The marks stay the hub's. */
export function appSignIns(session: string, project: string, app: AppTabs | null): SignInsSource {
  const able = (): AppTabs => {
    if (app === null) throw new NoticeError(notice('browser.appOldSites', {}))
    return app
  }
  return {
    read: async () => {
      const tabs = able()
      const [sites, kept] = await Promise.all([tabs.sites(project), signInWays.kept(session)])
      return { machine: null, sites, kept }
    },
    signOut: async (site) => able().signOutSites(project, site === null ? { keep: await signInWays.kept(session) } : { sites: [site] }),
    keep: (site, keep) => signInWays.keep(session, site, keep),
  }
}
