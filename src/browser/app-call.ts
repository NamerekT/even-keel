import type { Notice } from '../notice/notice.js'
import type { DownloadAct, TabDownload } from './download-list.js'
import { chatKey } from './app-name.js'
import type { Asks } from './asks.js'
import type { TasksScope } from '../taskmcp/calls.js'
import type { ConsentAnswer, ConsentCard } from './consents.js'
import type { Caller } from './host.js'
import type { LeftTab } from './left-tab.js'
import type { Cast } from './mirror-shape.js'
import type { SecretAnswer } from './secret-answer.js'
import type { SiteRules } from './sites.js'

/**
 * What goes between a session's machine, the hub and the desktop app when a tab of a session lives in the app
 * (BTN-2365, `docs/browser/app.md`): one whole call of a tool, never a single touch of the page.
 */

export type Message = Record<string, unknown>

/** The files beside one call, either way, all together: they go as text inside it. */
export const CARRIED_LIMIT = 64 * 1024 * 1024
/** Without the mouse and the keyboard for longer the person is not at the app. */
export const HERE_MS = 2 * 60_000

/** A file beside a call: its path from the session's folder with forward slashes, and its bytes in base64. */
export interface CallFile {
  path: string
  data: string
}

/** Where the agent wants a new tab: `any` — Even Keel decides; `known` — the tab lives in the app already. */
export type AppWant = 'app' | 'any' | 'known'

/** The session's machine, for an app that stands on another computer: what `localhost` and the machine's own addresses are. */
export interface AppHere {
  /** `thisMachine` there. */
  hosts: readonly string[]
  /** Even Keel's own ports there. */
  ports: readonly number[]
}

/** A machine's request to the hub. */
export interface AppAsk {
  /** A machine of an earlier version sends none. */
  here?: AppHere
  scope: TasksScope
  message: Message
  want: AppWant
  files: CallFile[]
}

/**
 * A tab of the machine's browser the person takes into the app `app` ("Open here"). It goes by the road of the calls and
 * not as the answer of the hub's command: that one is written to the machine's disk, and the sign-in must not be.
 */
export interface AppMove {
  here?: AppHere
  app: string
  scope: TasksScope
  name: string
  left: LeftTab
  /** The person opens it with `+` in their app: it stood nowhere before, and `left` has its address alone. */
  lasts?: boolean
}

/** Why the tab is not in the app: none is connected, its computer is locked or asleep, or the person is elsewhere. */
export type NotInApp = 'away' | 'locked' | 'elsewhere'

/** `tabs` — the names of the caller's tabs that live in an app after the call. */
export type AppAnswer = { tabs: string[] } & (
  | { at: 'app'; reply: Message; files: CallFile[] }
  /** The call was not begun. */
  | { at: 'machine'; why: NotInApp }
  /** The app went away in the middle: what the call did is not known, and it is never repeated. */
  | { at: 'lost' }
)

/** What the app tells of the person at it. */
export interface AppPresence {
  /** The computer is locked or asleep. */
  locked: boolean
  /** The app's window is the one in front. */
  front: boolean
  /** Since the last touch of the computer's mouse or keyboard. */
  idleMs: number
  /** The open chats, as `chatKey`. */
  chats: string[]
}

/** What the hub knows of a call's project that the app's browser needs. */
export interface AppRules {
  rules: SiteRules
  /** What waits for a yes. A hub of an earlier version sends none: opening by `askForeign`, the rest asks. */
  asks?: Asks
  /** For an app of an earlier version. */
  askForeign?: boolean
  risky: readonly string[]
  unattended: boolean
  /** Even Keel's own addresses, which no tab opens: the app knows only the one it came by. */
  closed: readonly string[]
}

/** The hub to the app. */
export type AppDown =
  /** `fresh` — the hub knows nothing of this app's tabs of sessions: they are over, but with `keeps` those the person opened, which the app names (`tabs`). `logs` — it takes `log`. */
  | { kind: 'hello'; fresh: boolean; keeps?: boolean; logs?: boolean }
  | { kind: 'ping' }
  | ({ kind: 'call'; id: string; machine: string; scope: TasksScope; message: Message; files: CallFile[]; here?: AppHere } & AppRules)
  | ({ kind: 'move'; id: string; machine: string; scope: TasksScope; name: string; left: LeftTab; lasts?: boolean; here?: AppHere } & AppRules)
  /** A person looks at the tab elsewhere: the app shows it by the channel (`docs/browser/app.md`, "Seen elsewhere"). */
  | ({ kind: 'watch'; id: string; machine: string; scope: TasksScope; name: string; channel: string; cast?: Cast } & AppRules)
  /** The settings changed while the app has tabs of the project's sessions there. */
  | ({ kind: 'rules'; machine: string; project: string } & AppRules)
  /** The person closes the tab from elsewhere; the agent hears of it from the app at its next call. */
  | { kind: 'close'; machine: string; scope: TasksScope; name: string }
  | { kind: 'consent'; id: string; answer: ConsentAnswer }
  | { kind: 'secret'; id: string; answer: SecretAnswer }
  /** The person takes the file `file` from elsewhere, a part a time (`id` names the ask, answered by `part`), stops it or takes it again. */
  | { kind: 'download'; id: string; machine: string; project: string; chat: string; file: string; act: 'read' | DownloadAct; offset?: number; length?: number }

/** The tabs of one task or chat in the app. */
export interface KeptTabs {
  machine: string
  scope: TasksScope
  names: string[]
}

/** The app to the hub. */
export type AppUp =
  | ({ kind: 'presence' } & AppPresence)
  /** The tabs the person opened that outlived the hub's memory of this app. */
  | { kind: 'tabs'; tabs: KeptTabs[] }
  /** Of a call, and of a move and a watch with an empty `reply`; `notice` in that of a move says why the tab did not open. */
  | { kind: 'answer'; id: string; reply: Message; tabs: string[]; files: CallFile[] }
  | { kind: 'cards'; cards: ConsentCard[] }
  /** A `tab:` line of its browser, for the hub's log: the app's own is out of a session's sight. */
  | { kind: 'log'; line: string }
  /** The files its tabs have taken, whole at every change (BTN-2479). */
  | { kind: 'downloads'; files: TabDownload[] }
  /** To a `download`: the bytes read with the file's whole size, or why there are none. */
  | { kind: 'part'; id: string; size?: number; data?: string; failed?: Notice }
  | { kind: 'secret'; id: string; machine: string; project: string; task: string | null; chat: string | null; name: string; origin: string }

export const callerKey = ({ project, task, chat }: Caller): string => chatKey(project, task ?? chat ?? '')

export const scopeOf = ({ project, task, chat }: Caller): TasksScope => ({ project, task: task ?? null, ...(chat !== undefined && { chat }) })

export const callerOfScope = ({ project, task, chat }: TasksScope): Caller => ({ project: project ?? '', ...(task !== null && { task }), ...(chat !== undefined && { chat }) })

/** Where a new tab opens (`docs/browser/app.md`, "Where a tab opens"); `undefined` — in the app. `wrote` — the person's last message in the chat came from this app. */
export function notInApp(want: AppWant, caller: Caller, app: AppPresence | undefined, wrote = false): NotInApp | undefined {
  if (app === undefined) return 'away'
  if (want === 'known') return undefined
  if (app.locked) return 'locked'
  if (want === 'app' || wrote) return undefined
  return app.front && app.idleMs < HERE_MS && app.chats.includes(callerKey(caller)) ? undefined : 'elsewhere'
}

/** The text of a tool's answer, all its parts together. */
export function textOfReply(reply: Message): string {
  const content = (reply.result as { content?: { type: string; text?: string }[] } | undefined)?.content ?? []
  return content.flatMap(({ text }) => text ?? []).join('\n')
}

export const toolReply = (id: unknown, text: string, failed = false): Message => ({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text }], ...(failed && { isError: true }) } })

/** The answer with `change` over each of its texts. */
export function withTexts(reply: Message, change: (text: string, index: number) => string): Message {
  const result = reply.result as { content?: { type: string; text?: string }[] } | undefined
  if (result?.content === undefined) return reply
  let index = 0
  return { ...reply, result: { ...result, content: result.content.map((each) => (each.text === undefined ? each : { ...each, text: change(each.text, index++) })) } }
}
