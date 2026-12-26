import { useSyncExternalStore } from 'react'
import { isFileSite } from '../pages/liveTabs.js'

/** How a tab of the sessions' browser is shown: drawn here from its markup, or as video (BTN-2480). */
export type TabView = 'mirror' | 'video'

const KEY = 'even-keel.tabViews'
/** The site chosen for the longest ago gives its place up. */
const MOST = 200
/** The HTML files of the sessions are one site: each has an address of its own that comes once. */
const FILES = 'files'

const listeners = new Set<() => void>()
let chosen = read()

function read(): Readonly<Record<string, TabView>> {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}')
    if (typeof kept !== 'object' || kept === null) return {}
    return Object.fromEntries(Object.entries(kept).filter((entry): entry is [string, TabView] => entry[1] === 'mirror' || entry[1] === 'video'))
  } catch {
    return {}
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** What a choice is kept by; empty — a page of no site. */
export function siteOf(url: string): string {
  if (isFileSite(url)) return FILES
  try {
    return new URL(url).host
  } catch {
    return ''
  }
}

/** The view the person chose for the site in this browser; nothing — the general setting's. */
export function useChosenView(site: string): TabView | undefined {
  const views = useSyncExternalStore(subscribe, () => chosen)
  return Object.hasOwn(views, site) ? views[site] : undefined
}

export function chooseView(site: string, view: TabView): void {
  const { [site]: _, ...others } = chosen
  chosen = Object.fromEntries([...Object.entries(others), [site, view] as const].slice(-MOST))
  try {
    localStorage.setItem(KEY, JSON.stringify(chosen))
  } catch {}
  for (const listener of listeners) listener()
}
