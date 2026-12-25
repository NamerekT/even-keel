import type { TabInput } from '../../src/browser/tab-input.js'
import type { Box } from '../../src/browser/place.js'
import type { AppTab, AppTabCover, AppTabMark, EvenKeelApp } from '../../web/src/desktop/bridge.js'
import type { DockerAct } from './docker-screen.js'
import type { Strip } from './rules.js'
import type { FoundScreen } from './search-screen.js'
import type { SetupAct, SetupScreen } from './setup-screen.js'

/** What the window's own page draws (`shell.cts`): the strip always, a screen under it while the hub's page is not there. */
export interface ShellState {
  /** `start` — the first one, without a hub: connect to one or set one up here (`setup`). */
  screen: 'hub' | 'start' | 'setup' | 'address' | 'connecting' | 'away'
  strip: Strip
  /** The strip's caption: the hub page's title. */
  title: string
  language: string
  /** The address in the field and on the "does not answer" screen. */
  address: string
  failure: string | null
  /** Whether "Open anyway" is offered over the failure. */
  anyway: boolean
  /** The label of the way back from the address; `null` — nowhere to go. */
  cancel: string | null
  /** Whether the address screen offers to set Even Keel up here: the first screen, which does, comes only without a hub. */
  install: boolean
  /** The hubs found, on the screens `start` and `address`; `null` — nothing to show. */
  found: FoundScreen | null
  /** The screen `setup`; `null` — another one is shown. */
  setup: SetupScreen<SetupAct | DockerAct> | null
  /** Which way of setting up the screen is of: its presses go there. */
  way: SetupWay
  /** The label of the update's button in the strip; `null` — none is ready, or it was put off. */
  update: string | null
  texts: Record<'menu' | 'addressTitle' | 'addressHint' | 'addressLabel' | 'connect' | 'connecting' | 'openAnyway' | 'awayTitle' | 'awayHint' | 'retry' | 'otherAddress' | 'updateLater', string>
  start: Record<'startTitle' | 'startHint' | 'connect' | 'connectHint' | 'install' | 'installHint' | 'docker' | 'dockerHint', string>
}

/** `setup` — on this computer itself. */
export type SetupWay = 'setup' | 'docker'

/** What the window's own page asks for. */
export type ShellAsk =
  | { do: 'connect'; address: string; anyway: boolean }
  | { do: 'menu'; x: number; y: number }
  | { do: 'setup'; act: SetupAct }
  | { do: 'docker'; act: DockerAct }
  | { do: 'retry' | 'cancel' | 'address' | 'update' | 'later' | 'ready' }

/** `page:tabs`: the calls of `AppTabs` but `signOut`, which is answered. */
export type TabsAsk =
  | { do: 'open'; tab: AppTab }
  | { do: 'input'; id: string; input: TabInput }
  | { do: 'place'; id: string; box: Box | null }
  | { do: 'cover'; cover: AppTabCover }
  | { do: 'draw'; id: string; marks: readonly AppTabMark[]; under: Box | null }
  | { do: 'close'; id: string }
  | { do: 'save'; id: string; file: string }

/** `page:agent`: the calls of `AgentTabs`; `list` — the page wants the sessions' tabs now and at every change (`page:agent-list`). */
export type AgentAsk = { do: 'chats'; chats: readonly string[] } | { do: 'list' }

/** Handed to the hub page's preload on its command line. */
export interface HubPageArgs {
  hub: string
  /** `AgentTabs.id`. */
  app: string
  version: string
  can: EvenKeelApp['can']
  device: EvenKeelApp['device']
}
