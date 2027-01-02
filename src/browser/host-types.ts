import type { BrowserContext, Page } from 'playwright-core'
import type { Places } from './addresses.js'
import type { Asks } from './asks.js'
import type { Capture, CaptureRoom } from './capture.js'
import type { DownloadRecords } from './download-records.js'
import type { DownloadWatch } from './downloads.js'
import type { BrowserEngine } from './engine.js'
import type { Gate, TabOwner } from './gate.js'
import type { Hidden } from './hidden.js'
import type { OwnerTabs } from './owner-tabs.js'
import type { SecretAnswer } from './secret-answer.js'
import type { SiteRules } from './sites.js'
import type { Tab } from './tab.js'
import type { FileDeps } from './tab-files.js'

export const TABS_EACH = 8
/** A tab with no call for this long is closed, and a browser with no tab for this long. */
export const IDLE_MS = 15 * 60_000

/** Whose tabs a call sees: a task's sessions, or a project chat's. */
export interface Caller {
  project: string
  task?: string
  chat?: string
}

/** A view of the desktop app that is in the person's hands, with no debugger (BTN-2714, `docs/browser/app.md`). */
export interface AsideView {
  url(): string
  title(): string
  /** The person's own name for the tab. */
  label(): string | null
  /** Gives the page back to the code, as it stands. */
  back(context: BrowserContext): Promise<Page>
  close(): void
  /** Tells once that the view has closed, by the person or its site; `byPerson` — surely by the person. */
  onClosed(listener: (byPerson?: boolean) => void): void
}

/** A file the person takes in a left view. */
export interface AsideDownload {
  url: string
  name: string
  /** Where its bytes go: said before the event that brought the file is over. */
  save(path: string): void
  cancel(): void
  /** Takes the address again. */
  again(): void
  onProgress(listener: (got: number, size: number) => void): void
  onDone(listener: (completed: boolean) => void): void
}

/** What a left view asks of the code that left it. */
export interface AsideHooks {
  /** The tab is the person's for as long as they want it (`Tab.lasts`). */
  lasts: boolean
  /** One more window of a left page may be left with it. */
  room(): boolean
  /** Takes a window that a left page opened: its `OpenTab.id`, its name and its `agentTabId`. */
  window(view: AsideView): { id: string; name: string; tabId: string }
  /** A closed address: without the debugger no gate stands over the page. */
  barred(url: string): Promise<boolean>
  download(file: AsideDownload): void
}

export interface BrowsersDeps {
  /** A tab of `context` goes to the person without the debugger. None — a machine's browser, which has no such way. */
  leaves?: (tab: Tab, hooks: AsideHooks) => AsideView
  /** A new tab of `context` for the person, `id` its `agentTabId`, with no debugger from its birth. None — it is born with one. */
  bare?: (context: BrowserContext, tab: { id: string; url: string | null }, hooks: AsideHooks) => Promise<AsideView>
  /** `state/browser`: the engine, a profile a project, the files of running browsers. */
  dir: string
  /** The environment of the browser and of the engine's download: the service's, without the credentials. */
  env: () => NodeJS.ProcessEnv
  /** The tasks and chats whose sessions live; `undefined` — not read yet. */
  live: () => ReadonlySet<string> | undefined
  log: (line: string) => void
  /** `problem()` or the consents changed. */
  onChange: () => void
  /** What a page may open and send without a person (`docs/browser/consent.md`); read at every request. */
  addresses: Places
  rules: (project: string) => SiteRules
  /** What waits for a yes at all, by its kind. */
  asks: () => Asks
  /** The words on a button that wait for a yes. */
  risky: () => readonly string[]
  /** The chain runs without a person: a task's session is refused at once. */
  unattended: () => boolean
  /** A kept secret for a tab to type on an origin (`docs/browser/secrets.md`): the hub's answer. */
  secret: (owner: TabOwner, name: string, origin: string) => Promise<SecretAnswer>
  /** The folder of the caller's session: its files go to the pages, and theirs come there (`docs/browser/files.md`). */
  folder: (caller: Caller) => string | undefined
  /** The largest file either way (tests). */
  fileLimit?: number
  /** The largest file a page gives, where it is not `fileLimit`. */
  downloadLimit?: number
  /** The files the tabs have taken; none — kept in `dir`. Several `Browsers` of one computer share it. */
  records?: DownloadRecords
  /** `FileDeps.own`: the desktop app's folder for what the person downloads. */
  own?: FileDeps['own']
  /** The longest message of the browser that is read (tests). */
  messageLimit?: number
  /** How long a call waits for a person (tests). */
  consentWaitMs?: number
  now?: () => number
  engine?: Engine
  /** The project's browser in place of a launched one: the pages of the desktop app (`docs/browser/app.md`), whose profile is not ours. */
  context?: (project: string, downloadsPath: string) => Promise<BrowserContext>
  /** The page that captures the pages of `context`; none — they are watched as pictures. */
  captures?: () => Promise<CaptureRoom>
  /** The callers whose tabs in the desktop app show page files of this machine, as `callerKey`. */
  shownElsewhere?: () => ReadonlySet<string>
  /** The callers with a call at work that may hand a file address to the desktop app, as `callerKey`. */
  openingElsewhere?: () => ReadonlySet<string>
  /** Gives a page of `context` the size of who watches it; `false` — it keeps its own. None — the size is the browser's to set. */
  resize?: (tab: Tab, size: { width: number; height: number }) => boolean
  /** The size a page of `context` stands at; `undefined` — not known. */
  sizeOf?: (tab: Tab) => { width: number; height: number } | undefined
  /** A tab of `context` takes the theme of who watches it; `false` — it has one of its own. None — no tab of `context` does. */
  paints?: (tab: Tab) => boolean
  /** A tab came, one a page opened too: the desktop app shows it itself. */
  onTab?: (caller: Caller, tab: Tab, tabs: OwnerTabs) => void
  /** Where the `tab:` lines go instead of `log`: the desktop app sends them on to the hub. */
  tabLog?: (line: string) => void
}

export type Engine = Pick<BrowserEngine, 'ready' | 'want' | 'problem' | 'installed' | 'close'>

export type Cookies = Awaited<ReturnType<BrowserContext['cookies']>>

export interface Running {
  context: BrowserContext
  /** A blank page nobody sees: the browser stays while its tabs come and go. */
  anchor: Page | undefined
  hidden: Hidden
  capture: Capture | undefined
  /** The page its captures live in: no session's, and none sees it. */
  behind: Page | undefined
  gate: Gate
  downloads: DownloadWatch
  /** By owner, then by the tab's name. */
  tabs: Map<string, OwnerTabs>
  pid: number | undefined
  /** Its file is written, or cannot be. */
  recorded: Promise<void>
  cookies: string
  /** Its tabs close with it, and that is told already. */
  closing?: boolean
}
