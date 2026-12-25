import { samePlace, type HubSource, type SearchView } from './search.js'
import type { Texts } from './texts.js'

/** The hubs found, as the first screen and the one of the address show them. */
export interface FoundScreen {
  title: string
  hubs: {
    address: string
    source: string
    /** `null` — it answers, and the app is not on it. */
    mark: string | null
    silent: boolean
  }[]
  /** What goes on, or what could not be looked at. */
  note: string | null
}

/** `hub` — the one the app is on; `null` — nothing to show. */
export function foundScreenOf({ looking, hubs, docker }: SearchView, hub: string | null, { found }: Texts): FoundScreen | null {
  const note = looking ? found.looking : docker === null ? null : found.docker[docker]
  if (hubs.length === 0 && note === null) return null
  return {
    title: found.title,
    hubs: hubs.map(({ address, source, silent }) => {
      const here = hub !== null && samePlace(address, hub)
      // The sign-in is kept by the name: 127.0.0.1 would ask for it again where the app is on localhost.
      return { address: here ? hub : address, source: sourceOf(source, found), mark: silent ? found.silent : here ? found.current : null, silent }
    }),
    note,
  }
}

const sourceOf = (source: HubSource, found: Texts['found']): string => (source.kind === 'docker' ? found.inDocker(source.name) : found.source[source.kind])
