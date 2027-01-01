import { readFileSync } from 'node:fs'
import { basename, extname } from 'node:path'
import { BrowserRefused } from './engine.js'
import type { TabOwner } from './gate.js'
import { IDLE_MS, type Caller, type Cookies, type Running } from './host-types.js'
import { OwnerTabs } from './owner-tabs.js'
import type { Tab } from './tab.js'

export const PROJECT = /^[\w-]+$/
export const TAB_NAME = /^[\p{L}\p{N}._-]{1,40}$/u

export function ownerOf(caller: Caller): string {
  if (!PROJECT.test(caller.project)) throw new BrowserRefused('the address of the browser names no project')
  if (caller.task !== undefined && caller.task !== '') return `task:${caller.task}`
  if (caller.chat !== undefined && caller.chat !== '') return `chat:${caller.chat}`
  throw new BrowserRefused('the browser serves the sessions of a task or a chat that Even Keel started: this address names neither')
}

/** The caller of `ownerOf`, for a line of the log. */
export const callerOfOwner = (project: string, owner: string): Caller => ({ project, task: owner.slice(owner.indexOf(':') + 1) })

export function gateOwner(caller: Caller, owner: string, name: string): TabOwner {
  return { project: caller.project, ...(owner.startsWith('task:') ? { task: caller.task!, chat: null } : { task: null, chat: caller.chat! }), name }
}

export function tabsOf(browser: Running, owner: string): OwnerTabs {
  let tabs = browser.tabs.get(owner)
  if (tabs === undefined) browser.tabs.set(owner, (tabs = new OwnerTabs()))
  return tabs
}

/** The name of the open tab that shows the page file served at `address`. */
export function tabShowing(tabs: OwnerTabs, address: string): string | undefined {
  return [...tabs].find(([, tab]) => !tab.closed && tab.page.url().replace(/[?#].*$/s, '') === address)?.[0]
}

/** A free name of a tab for a file: its own without the extension. */
export function nameFor(path: string, taken: { has(name: string): boolean }): string {
  return freeName(basename(path, extname(path)).replace(/[^\p{L}\p{N}._-]+/gu, '-').slice(0, 36) || 'page', taken)
}

export function freeName(name: string, taken: { has(name: string): boolean }): string {
  let free = name
  for (let number = 2; taken.has(free); number++) free = `${name}-${number}`
  return free
}

export const shutKey = (project: string, owner: string, name: string): string => `${project}/${owner}/${name}`

export function missing(name: string, tabs: OwnerTabs | undefined, shut: boolean): BrowserRefused {
  const others = tabs === undefined || tabs.size === 0 ? 'none is open' : `open: ${[...tabs.keys()].join(', ')}`
  if (shut) return new BrowserRefused(`the person closed tab ${name} (${others}): go on without it, or open its address again with tab_open if the work needs it`)
  return new BrowserRefused(`there is no tab ${name} (${others}): open an address in it with tab_open. A tab closes after ${IDLE_MS / 60_000} minutes without a call; sign-ins are kept`)
}

export function readTheme(file: string): boolean | undefined {
  try {
    const found = readFileSync(file, 'utf8')
    return found === 'dark' || found === 'light' ? found === 'dark' : undefined
  } catch {
    return undefined
  }
}

export function readCookies(file: string): Cookies {
  try {
    const found = JSON.parse(readFileSync(file, 'utf8')) as unknown
    return Array.isArray(found) ? (found as Cookies) : []
  } catch {
    return []
  }
}
