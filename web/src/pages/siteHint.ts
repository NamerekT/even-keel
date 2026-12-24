import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { localSites } from '../../../src/sessions/local-sites.js'
import type { FeedLine, RunningCommand } from '../../../src/sessions/feed.js'
import type { EvenKeelState } from '../../../src/state.js'
import { useLive } from '../live/context.js'
import { browserPackage } from './browserOffer.js'

/** The hint over the field that a site of this session can be watched beside the chat (BTN-2225). */
export interface SiteHint {
  project: string
  /** The browser package its button turns on. */
  name: string
  /** The site the feed named last. */
  address: string
  /** The chat it stands in, as the service keeps it. */
  place: string
  /** The chat is folded into its bubble: the hint stands there unseen. */
  folded: boolean
}

const portOf = (address: string): number => Number(address.slice(address.lastIndexOf(':') + 1))

/**
 * The last local site the agent named or a command it ran printed. `own` — the ports of Even Keel itself; what the person
 * wrote, or another session, does not count. A command still running (`commands`) names what it printed before it went to
 * the background.
 */
export function lastSite(lines: readonly FeedLine[], own: readonly number[], commands: readonly RunningCommand[] = []): string | null {
  const running = new Map(commands.map((each) => [each.tool, each.sites ?? []]))
  for (let at = lines.length - 1; at >= 0; at--) {
    const line = lines[at]!
    const named = line.kind === 'text' ? localSites(line.text) : line.kind === 'tool' ? (line.ended?.sites ?? running.get(line.tool ?? '') ?? []) : []
    const site = named.findLast((address) => !own.includes(portOf(address)))
    if (site !== undefined) return site
  }
  return null
}

/** The package the hint offers in the chat `place`; `null` — it is on, or the project's hint was closed or seen in another chat. */
export function offeredHere(state: Pick<EvenKeelState, 'packages' | 'siteHint'> | null | undefined, project: string | undefined, place: string): string | null {
  if (project === undefined || state?.siteHint === undefined) return null
  const offer = state.siteHint.offers[project]
  if (offer !== undefined && (offer.closed || offer.place !== place)) return null
  const found = browserPackage(state.packages, project)
  return found === null || found.enabled ? null : found.name
}

/** The feed is searched only while the hint may show, and again only when it changes. */
export function useSiteHint(project: string | undefined, place: string, lines: readonly FeedLine[] | null | undefined, folded: boolean, commands?: readonly RunningCommand[]): SiteHint | null {
  const { state } = useLive()
  const name = offeredHere(state, project, place)
  const ports = (state?.siteHint?.ports ?? []).join()
  const address = useMemo(() => (name === null || lines == null ? null : lastSite(lines, ports.split(',').map(Number), commands)), [name !== null, lines, ports, commands])
  return name === null || address === null ? null : { project: project!, name, address, place, folded }
}

const inView = () => document.visibilityState === 'visible'
function followView(changed: () => void) {
  document.addEventListener('visibilitychange', changed)
  return () => document.removeEventListener('visibilitychange', changed)
}

/** Tells the service that a person saw the hint: the project's other chats show none from then on. */
export function useSeenHint(hint: SiteHint | null): void {
  const { state, command } = useLive()
  const looked = useSyncExternalStore(followView, inView)
  const fresh = hint !== null && !hint.folded && looked && state?.siteHint?.offers[hint.project] === undefined
  useEffect(() => {
    // Not kept, the hint may show in one more chat: no reason to trouble the person.
    if (fresh) command('siteOffer/see', { project: hint.project, place: hint.place }).catch(() => {})
  }, [fresh, hint?.project, hint?.place])
}
