import type { TabInput } from '../../src/browser/tab-input.js'
import type { Box } from '../../src/browser/place.js'
import type { AppPickKeys, AppTab, AppTabCover, AppTabMark, EvenKeelApp } from '../../web/src/desktop/bridge.js'
import type { DockerAct } from './docker-screen.js'
import type { Strip } from './rules.js'
import type { SearchScreen, WaysScreen } from './search-screen.js'
import type { SetupAct, SetupScreen } from './setup-screen.js'

/** What the window's own page draws (`shell.cts`): the strip always, a screen under it while the hub's page is not there. */
export interface ShellState {
  /** `search` — the first one without a hub: the hubs found; `ways` — where to set up a new one, `setup` — setting it up. */
  screen: 'hub' | 'search' | 'ways' | 'setup' | 'address' | 'connecting' | 'away'
  strip: Strip
  /** The strip's caption: the hub page's title. */
  title: string
  language: string
  /** The address in the field and on the "does not answer" screen. */
  address: string
  failure: string | null
  /** Whether "Open anyway" is offered over the failure. */
  anyway: boolean
  /** The typed address is being tried. */
  trying: boolean
  /** Each of the three screens; `null` — another one is shown. */
  search: SearchScreen | null
  ways: WaysScreen | null
  setup: SetupScreen<SetupAct | DockerAct> | null
  /** Which way of setting up the screen is of: its presses go there. */
  way: SetupWay
  /** The label of the update's button in the strip; `null` — none is ready, or it was put off. */
  update: string | null
  texts: Record<'menu' | 'addressTitle' | 'addressHint' | 'back' | 'connect' | 'connecting' | 'openAnyway' | 'awayTitle' | 'awayHint' | 'retry' | 'otherAddress' | 'updateLater', string>
}

/** `setup` — on this computer itself. */
export type SetupWay = 'setup' | 'docker'

/** What the window's own page asks for. */
export type ShellAsk =
  | { do: 'connect'; address: string; anyway: boolean }
  | { do: 'menu'; x: number; y: number }
  | { do: 'setup'; act: SetupAct }
  | { do: 'docker'; act: DockerAct }
  /** A line of the hubs found. */
  | { do: 'open'; address: string }
  /** `choose` — the hubs found, from the screen of a silent hub. */
  | { do: 'choose' | 'again' | 'startDocker' | 'ways' | 'address' | 'back' | 'cancel' }
  | { do: 'retry' | 'update' | 'later' | 'ready' }

/** `page:tabs`: the calls of `AppTabs` but `sites` and `signOutSites`, which are answered. */
export type TabsAsk =
  | { do: 'open'; tab: AppTab }
  | { do: 'input'; id: string; input: TabInput }
  | { do: 'place'; id: string; box: Box | null }
  | { do: 'cover'; cover: AppTabCover }
  | { do: 'draw'; id: string; marks: readonly AppTabMark[]; under: Box | null }
  | { do: 'close'; id: string }
  | { do: 'keys'; id: string; keys: AppPickKeys }

/** `page:agent`: the calls of `AgentTabs`; `list` — the page wants the sessions' tabs now and at every change (`page:agent-list`). */
export type AgentAsk = { do: 'chats'; chats: readonly string[] } | { do: 'list' }

/** `page:downloads`: the calls of `AppDownloads` but `show`, which is answered; `state` — the page wants it now. */
export type DownloadsAsk = { do: 'state' | 'choose' | 'stay' } | { do: 'drag'; id: string }

/** Handed to the hub page's preload on its command line. */
export interface HubPageArgs {
  hub: string
  /** `AgentTabs.id`. */
  app: string
  version: string
  can: EvenKeelApp['can']
  device: EvenKeelApp['device']
}
