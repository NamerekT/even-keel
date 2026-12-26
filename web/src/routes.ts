import { t } from './i18n/index.js'
import { LOG_PATH } from './layout/eventLog.js'
import { SETUP } from './pages/setupSteps.js'
import type { Kind } from './search/match.js'

/**
 * Whether the search bar finds a page (BTN-2090), decided for each route: by its own title (`pageSource`), page by
 * page through another source (each project, each machine), or never — and why.
 */
export type RouteSearch = { title: () => string } | { by: Kind } | { never: string }

export interface RouteEntry {
  id: string
  path: string
  search: RouteSearch
}

/**
 * Every page of the app: `App` draws a `<Route>` for each and the search reads its `search`, so a new page cannot go
 * in without saying whether it is searched. The pages found by their titles keep this order in the bar.
 */
export const ROUTES = [
  { id: 'home', path: '/', search: { title: () => t.search.home } },
  { id: 'stats', path: '/stats', search: { title: () => t.header.stats } },
  { id: 'leaks', path: '/leaks', search: { title: () => t.leaks.title } },
  { id: 'log', path: LOG_PATH, search: { title: () => t.events.log } },
  { id: 'accounts', path: '/accounts', search: { title: () => t.account.title } },
  { id: 'settings', path: '/settings', search: { title: () => t.header.settings } },
  { id: 'tools', path: '/tools', search: { title: () => t.header.tools } },
  { id: 'status', path: '/status', search: { title: () => t.statusPage.title } },
  { id: 'project', path: '/p/:id', search: { by: 'project' } },
  { id: 'machine', path: '/machines/:id', search: { by: 'machine' } },
  { id: 'projectAdd', path: '/projects/add', search: { never: 'an action, not a place: the projects list and the start screen without projects lead to it' } },
  { id: 'setup', path: SETUP, search: { never: 'the first start’s wizard, which leads there itself' } },
  { id: 'legacyAdd', path: '/accounts/add', search: { never: 'an address of before BTN-352, sent on to the accounts' } },
  { id: 'notFound', path: '*', search: { never: 'the page of an unknown address' } },
] as const satisfies readonly RouteEntry[]

export type RouteId = (typeof ROUTES)[number]['id']
