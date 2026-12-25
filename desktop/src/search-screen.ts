import type { HubStartFailure } from './hub-start.js'
import { samePlace, type HubSeen, type HubSource, type SearchView } from './search.js'
import type { Texts } from './texts.js'

/** What stands at the end of a hub's line; `bad` — in the colour of a failure. */
export type HubEnd = { kind: 'go' | 'wait' } | { kind: 'mark'; label: string; bad: boolean }

export interface HubLine {
  address: string
  /** The address as a person says it. */
  name: string
  from: string
  icon: 'server' | 'box' | 'screen'
  /** Where it runs, and what more there is to say of it. */
  tip: string[]
  end: HubEnd
}

/** The hubs of this computer, or the way to get one: ready to draw. */
export interface SearchScreen {
  /** The boat alone with this under it: the first seconds of a search. */
  waiting: string | null
  looking: boolean
  title: string
  /** `null` — there are hubs to choose from. */
  hint: string | null
  hubs: HubLine[]
  /** The hubs after so many are folded under this. */
  shown: number
  more: string
  /** Silent and stopped ones, folded under `folded`; `null` — they are all there is, and stand open. */
  quiet: HubLine[]
  folded: string | null
  /** A word under the list; `button` starts Docker. */
  strip: { text: string; bad: boolean; button: string | null; waits: boolean } | null
  again: string
  /** `null` — the app cannot set one up on this system. */
  setup: string | null
  setupHint: string
  address: string
  addressHint: string
  /** `null` — there is no hub to go back to. */
  cancel: string | null
}

/** What the window has of its own beside the search. */
export interface SearchDone {
  /** The one the app is on. */
  hub: string | null
  /** The line pressed, until its page is there. */
  pressed: string | null
  /** The line that did not open; `null` for `why` — nothing answers there. */
  failed: { address: string; why: HubStartFailure | null } | null
  setup: boolean
}

/** More of them are folded: the ways on under the list stay in sight. */
const SHOWN = 5

const ICONS: Record<HubSource['kind'], HubLine['icon']> = { machine: 'server', docker: 'box', installed: 'screen', here: 'screen' }

export function searchScreenOf(view: SearchView, { hub, pressed, failed, setup }: SearchDone, texts: Texts): SearchScreen {
  const { search } = texts
  const { hubs, looking, waiting } = view
  const line = ({ address, source, state }: HubSeen): HubLine => {
    const here = hub !== null && samePlace(address, hub)
    const mark = (label: string, bad = false): HubEnd => ({ kind: 'mark', label, bad })
    const end = (): HubEnd => {
      if (state === 'asked' || (pressed !== null && samePlace(address, pressed))) return { kind: 'wait' }
      if (failed !== null && samePlace(address, failed.address)) return mark(failed.why === null || failed.why.why === 'page' ? search.silent : search.notStarted, true)
      if (state === 'starting') return mark(search.starting)
      if (state === 'silent' || state === 'late') return mark(search.silent, true)
      if (state === 'stopped') return mark(search.stopped)
      return here ? mark(search.current) : { kind: 'go' }
    }
    return {
      // The sign-in is kept by the name: 127.0.0.1 would ask for it again where the app is on localhost.
      address: here ? hub : address,
      name: (here ? hub : address).replace(/^https?:\/\//, ''),
      from: source.kind === 'docker' ? source.name : search.source[source.kind],
      icon: ICONS[source.kind],
      tip: [...(state === 'stopped' ? search.stoppedTip : state === 'starting' ? search.startingTip : search.tip[source.kind])],
      end: end(),
    }
  }
  const isQuiet = ({ state }: HubSeen) => state === 'silent' || state === 'stopped'
  const live = hubs.filter((each) => !isQuiet(each))
  const quiet = hubs.filter(isQuiet)
  const none = hubs.length === 0
  return {
    waiting: waiting ? search.looking : null,
    looking,
    title: none ? search.welcome : search.title,
    hint: !none ? null : looking || view.docker !== null ? search.noneSoFar : search.none,
    hubs: live.map(line),
    shown: SHOWN,
    more: search.more(live.length - SHOWN),
    quiet: quiet.map(line),
    folded: live.length === 0 ? null : search.folded(quiet.length),
    strip: stripOf(view, failed?.why ?? null, texts),
    again: search.again,
    setup: setup ? search.setup : null,
    setupHint: search.setupHint,
    address: search.address,
    addressHint: search.addressHint,
    cancel: hub === null ? null : texts.cancel,
  }
}

function stripOf({ docker, dockerStart }: SearchView, failure: HubStartFailure | null, { search }: Texts): SearchScreen['strip'] {
  // Docker's own line says it too, and has the button.
  if (failure !== null && !(failure.why === 'docker' && docker !== null)) {
    return { text: failure.why === 'start' ? search.startFailure.start(failure.told) : search.startFailure[failure.why], bad: true, button: null, waits: false }
  }
  if (docker === null) return null
  if (docker === 'denied') return { text: search.docker.denied, bad: false, button: null, waits: false }
  return { text: dockerStart === 'failed' ? search.docker.failed : search.docker.stopped, bad: dockerStart === 'failed', button: dockerStart === 'now' ? search.docker.starting : search.docker.start, waits: dockerStart === 'now' }
}

/** Where a new one is set up. */
export interface WaysScreen {
  title: string
  back: string
  here: Way
  docker: Way
}

interface Way {
  label: string
  hint: string
  /** What this computer has to say of it. */
  note: string | null
  warn: boolean
  /** It can be pressed. */
  on: boolean
}

export function waysScreenOf({ docker, machine, installed }: SearchView, texts: Texts): WaysScreen {
  const { ways } = texts
  return {
    title: ways.title,
    back: texts.back,
    here: { label: ways.here, hint: ways.hereHint, note: machine !== null ? ways.machine(machine) : installed ? ways.installed : null, warn: false, on: machine === null },
    docker: { label: ways.docker, hint: ways.dockerHint, note: docker === null ? null : ways.trouble[docker], warn: true, on: true },
  }
}
