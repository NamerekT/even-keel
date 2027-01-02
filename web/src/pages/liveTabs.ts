/** What a live tab of the browser is on the page beside its picture: its name, its address, its opening (BTN-2221, `docs/browser/live.md`). */
import { createContext, useContext, useMemo, useSyncExternalStore } from 'react'
import type { PageState } from '../../../src/browser/live.js'
import { fileTabName } from '../../../src/browser/tab-name.js'
import { noticeOf, type Notice } from '../../../src/notice/notice.js'
import type { EvenKeelState } from '../../../src/state.js'
import { answerFailure, reach } from '../live/answer.js'
import { watchTab } from '../live/tab.js'
import { agentTabs, appListed } from '../desktop/agentTabs.js'
import { isOldAppTab, type ChatTab } from './chatTabs.js'
import { loopbackName } from './inviteOrigin.js'

/** The chat whose tabs the side panel shows. */
export interface TabHostState {
  /** Empty — no session yet. */
  session: string
  /** `ChatPanelState.chat`. */
  chat: string
  /** The project whose packages the session gets; absent — not known. */
  project?: string
  /** The session works on the machine of the hub, which may be the person's own. */
  onHub: boolean
}

/** `null` — a transcript that is only read: its tabs are nobody's to open. */
export const TabHost = createContext<TabHostState | null>(null)
export const useTabHost = () => useContext(TabHost)

/** The host of a chat's tabs. `machine` — where a project chat works; a task's session is looked up by its `task`. */
export function useHostedTabs(state: EvenKeelState | null, { session, chat, project, task, machine, takes }: { session: string; chat: string; project?: string; task?: string; machine?: string; takes: boolean }): TabHostState | null {
  const place = machine ?? (task === undefined ? undefined : state?.taskSessions?.[task]?.find((run) => run.sessionId === session)?.machine)
  const onHub = place === undefined || place === state?.ownMachine
  // Only a chat that takes a message shows the tabs of its session (`tabPlace` of the service).
  return useMemo(() => (takes ? { session, chat, onHub, ...(project !== undefined && { project }) } : null), [takes, session, chat, onHub, project])
}

/** The names a tab has by itself, not given by the agent for what is in it. */
const PLAIN_NAME = /^(?:main|(?:tab|popup)(?:-\d+)?)$/

/** The address as the person reads it; empty for a page of no address. */
export const shownAddress = (url: string): string => (/^(?:about:blank|chrome-error:.*)?$/.test(url) ? '' : url)

/** Whether the page is an HTML file of the session: the machine's browser gives each folder a host of its own (`SessionFiles`). */
export function isFileSite(url: string): boolean {
  try {
    return new URL(url).hostname.endsWith('.localhost')
  } catch {
    return false
  }
}

/** The file a `.localhost` address names, under the root of its folder's site; `null` — no address of a file. */
function namedFile(url: string): string | null {
  if (!isFileSite(url)) return null
  try {
    return decodeURIComponent(new URL(url).pathname.slice(1))
  } catch {
    return null
  }
}

/** Whether the page is the file at `path` itself: a relative link leads to another file of its folder on the same host. */
export function isFileAt(url: string, path: string): boolean {
  // A file system blind to case may have given the address in another one.
  return namedFile(url)?.toLowerCase() === path.split(/[\\/]/).pop()!.toLowerCase()
}

/** Whether the tab got its name from the file at `path` and nobody chose it. */
export const namedAfter = (name: string, path: string): boolean => [name, name.replace(/-\d+$/, '')].includes(fileTabName(path))

/** The person's name, else the agent's own, else the page's title, else its file or host; `null` — an empty tab. */
export function tabTitle(name: string | null, page: Pick<PageState, 'label' | 'title' | 'url'> | null): string | null {
  if (page?.label != null && page.label !== '') return page.label
  if (name !== null && !PLAIN_NAME.test(name)) return name
  if (page === null) return null
  if (page.title.trim() !== '') return page.title
  const address = shownAddress(page.url)
  return address === '' ? null : namedFile(address) || (hostOf(address) ?? address)
}

function hostOf(url: string): string | null {
  try {
    return new URL(url).host || null
  } catch {
    return null
  }
}

/**
 * Whether the person's own browser can open the address: `elsewhere` — it is of the machine the tab is on, and the
 * person sits at another as far as the page can tell; `none` — no address of a site.
 */
export function opensHere(url: string, { page, onHub }: { page: string; onHub: boolean }): 'yes' | 'elsewhere' | 'none' {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return 'none'
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return 'none'
  const local = loopbackName(parsed.hostname) || parsed.hostname === '0.0.0.0'
  return !local || (onHub && loopbackName(page)) ? 'yes' : 'elsewhere'
}

/**
 * What opens a closed tab again (BTN-2566): `show` — a file of the chat, on the session's machine; `null` — nothing is left
 * to open, and an empty page would only look broken.
 */
export function againOf(tab: ChatTab, url: string): { show: string } | { tab: string; url?: string; file?: string } | null {
  // The address of a session's file lives no longer than its tab.
  const path = tab.file?.path ?? tab.pageFile
  if (url !== '' && !(path !== undefined && isFileSite(url))) return { tab: tab.ref, url }
  if (tab.file !== undefined) return { show: tab.file.path }
  if (tab.pageFile !== undefined) return { tab: tab.ref, file: tab.pageFile }
  // A tab the person opened with `+` was empty before.
  return tab.app === true || isOldAppTab(tab.ref) || /^tab(-\d+)?$/.test(tab.ref) ? { tab: tab.ref } : null
}

async function ask<T>(path: string, body: object): Promise<T> {
  const response = await reach(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const answer = (await response.json().catch(() => null)) as (T & { notice?: unknown }) | null
  if (!response.ok || answer === null) throw answerFailure(path, response.status, answer)
  return answer
}

/** The ways to the session's browser; `dev:fake` and the tests put their own here. */
export const tabWays = {
  watch: watchTab,
  /** The watch gives the page's mirror when asked, not only its pictures. */
  mirrors: true,
  /** Opens a tab of the session: without `tab` a new one, without `url` an empty one, with `file` an HTML file of its folder, with `app` in that desktop app; its name. Throws the notice to show. */
  open: async (session: string, what: { tab?: string; url?: string; file?: string; app?: string } = {}): Promise<string> => (await ask<{ tab: string }>('/api/tab/open', { session, ...what })).tab,
  /** Closes a tab in the browser too, which makes room for another (BTN-2390); one that is gone already is no failure. */
  close: (session: string, tab: string): Promise<unknown> => ask('/api/tab/close', { session, tab }),
  /** Moves a tab of the session into the desktop app `app`; its page opens there anew. */
  move: (session: string, tab: string, app: string): Promise<unknown> => ask('/api/app/move', { session, tab, app }),
  /** Asks the session's machine for the browser; it comes in the background. */
  install: (session: string): Promise<unknown> => ask('/api/tab/engine', { session }),
  /** Has the browser of the session's project started ahead of a file, where its machine has one (BTN-2476). */
  warm: (session: string): Promise<unknown> => ask('/api/tab/warm', { session }),
}

/** The tabs whose card the person has pressed, until each has come to the app. */
const asked = new Set<string>()
const askers = new Set<() => void>()

const askKey = (session: string, name: string) => `${session} ${name}`

function setAsked(key: string, on: boolean): void {
  if (on === asked.has(key)) return
  if (on) asked.add(key)
  else asked.delete(key)
  for (const each of [...askers]) each()
}

/** The person wants the tab before them: in the desktop app the page is open in, it comes there. */
export const askHere = (session: string, name: string): void => setAsked(askKey(session, name), true)

export const answerAsk = (session: string, name: string): void => setAsked(askKey(session, name), false)

export function useAsked(session: string, name: string): boolean {
  return useSyncExternalStore(
    (changed) => {
      askers.add(changed)
      return () => void askers.delete(changed)
    },
    () => asked.has(askKey(session, name)),
  )
}

/** Why a tab did not open, by its name, until the tab on the page shows it. */
const refusals = new Map<string, Notice>()

const refusalKey = (session: string, name: string) => `${session} ${name}`

export function takeRefusal(session: string, name: string): Notice | null {
  return refusals.get(refusalKey(session, name)) ?? null
}

export const keepRefusal = (session: string, name: string, why: Notice): void => void refusals.set(refusalKey(session, name), why)

export const forgetRefusal = (session: string, name: string): void => void refusals.delete(refusalKey(session, name))

/** Opens a tab for the person in the desktop app this page is open in, and in a browser on the session's machine; its name. */
export async function openTab(host: Pick<TabHostState, 'session' | 'chat' | 'project'>, what: { tab?: string; url?: string; file?: string }): Promise<Pick<ChatTab, 'ref' | 'app'>> {
  const app = host.project === undefined ? null : agentTabs()
  if (app === null) return { ref: await tabWays.open(host.session, what) }
  const ref = await tabWays.open(host.session, { ...what, app: app.id })
  await appListed(host, ref)
  return { ref, app: true }
}

/** A tab for the person with the page `url`; one that did not open stands in the strip all the same, with its address, and says why. */
export async function newTab(host: Pick<TabHostState, 'session' | 'chat' | 'project'>, there: readonly ChatTab[], title: string, url: string): Promise<ChatTab> {
  try {
    return { kind: 'page', ...(await openTab(host, { url })), title, url }
  } catch (error) {
    const taken = new Set(there.map(({ ref }) => ref))
    let name = 'tab'
    for (let n = 2; taken.has(name); n++) name = `tab-${n}`
    keepRefusal(host.session, name, noticeOf(error))
    return { kind: 'page', ref: name, ...(host.project !== undefined && agentTabs() !== null && { app: true }), title, url }
  }
}
