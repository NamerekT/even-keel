/** What the chat window is given (`TranscriptWindow`): whose session it shows, how it answers, and what stands around the feed. */
import type { ReactNode, Ref } from 'react'
import type { ReviewView } from '../../../src/chain/dispatcher.js'
import type { TaskSession } from '../../../src/chain/launches.js'
import type { LimitHold } from '../../../src/chain/relay.js'
import type { SessionMail } from '../../../src/sessions/mail.js'
import type { FeedLine } from '../../../src/sessions/transcript.js'
import type { ContextScale, SessionView } from '../../../src/state.js'
import type { ChatHandover } from '../sessionStart.js'
import type { ChainBlock } from '../state.js'
import type { Decision } from './askPick.js'
import type { StatusFacts } from './ChatStatus.js'
import type { ComposerHandle } from './ChatComposer.js'
import type { Echo } from './composerHold.js'
import type { OpenAt } from './feedJump.js'
import type { SiteHint } from './siteHint.js'

/** The current session of a chain task: the window becomes a chat that answers it. */
export interface ChatTarget {
  project: string
  task: string
  session: SessionView
  /** The task made way for the fix of a red main: the chat shows its question and takes no answer until the chain is back. */
  aside: boolean
  /** The task is skipped while the chain runs another one: the answer is kept for its turn (BTN-2187, `ChainBlock.held`). */
  held?: ChainBlock['held']
  /** The session is the current one of a running chain: a reply to it may go to a new session instead (BTN-757). */
  renews: boolean
  /** "Accept as answer" is offered under the field (BTN-885, `offersAccept`). */
  accepts?: boolean
  /** For the status line's ring of the session's context. */
  scale: ContextScale
  /** When the service began delivering the last answer to the session, for the turn line; `null` without one. */
  answeredAt: string | null
  /** The service is delivering that answer now. */
  delivering: boolean
  /** The session's chat mailbox: messages sent to it mid-turn and whether its hooks take them. */
  mail?: SessionMail
  /** The task's pull request in PR mode: the head links to it. */
  review?: ReviewView
  /** "New session with this message" on its way (BTN-1281): the window shows it instead of the feed. */
  handover: ChatHandover | null
}

export interface WindowTask {
  key: string
  title: string | null
  project?: string
  closed?: boolean
  /** A parent task's session, shown from the "Parents" view: it is only read, never answered (BTN-1041). */
  parent?: boolean
  /** The project whose main checkout the session works in: the foot counts what it has not pushed (BTN-1840). */
  checkout?: string
  /** The task's sessions, newest first, and what holds it: the feed tells where Even Keel stopped one on the limit (EKR-246). */
  runs?: TaskSession[]
  hold?: LimitHold | null
  /** Opens another session of the task. */
  onSession?: (sessionId: string) => void
}

/** What a foot of the window's own gets (a project chat, BTN-1231). */
export interface WindowFoot {
  status: ReactNode
  awaitingFirstPrompt: boolean
  handle: Ref<ComposerHandle>
  /** Questions the feed holds answers to: their panel is never offered again. */
  answered: ReadonlySet<string>
  /** A site of this session to offer the browser for (BTN-2225). */
  siteHint: SiteHint | null
  /** Shows a sent message and its chosen `files` in the feed until the transcript has it. */
  onSent: (line: FeedLine, files: File[], midTurn: boolean, decision?: Decision) => Echo
}

export interface TranscriptWindowProps {
  /** `null` — a project chat before its first message: no session to read yet. */
  sessionId: string | null
  account: string | null
  /** The session still runs: new lines are fetched every few seconds. */
  live: boolean
  chat?: ChatTarget
  /**
   * The session's task, for the head: its key and title; without it the head shows the session's id. With `project` the
   * window has the task's field and draft; without a chat it is shut, `closed` — because the task is.
   */
  task?: WindowTask
  /** Opens the full card of a task; with it a chat of a tracker task gets its task panel (BTN-891). */
  onCard?: (task: string) => void
  onClose: () => void
  /** The browser closed the window itself and not on Escape: a phone's back gesture (BTN-2117). Absent — `onClose`. */
  onBack?: () => void
  /** The bottom of the window instead of the task chat's composer or the shut one. */
  foot?: (parts: WindowFoot) => ReactNode
  /** The status line's facts until the session tells its own: a project chat's choice. */
  known?: Pick<StatusFacts, 'agent' | 'model' | 'modelTitle' | 'effort' | 'branch'>
  /** Shown over a feed with nothing in it. */
  blank?: string
  /** The first message already accepted by a starting chat when its window is reopened. */
  initialPrompt?: FeedLine
  /** A line under the head, over the feed: a project chat's failed rename. */
  lead?: ReactNode
  /** The feed's opening line, scrolling with it: a project chat's link to the chat it goes on from (BTN-1956). */
  feedTop?: ReactNode
  /** The head's control left of its close button: a project chat's ⋯ menu (BTN-1775). */
  headMenu?: ReactNode
  /** A project chat's mailbox. */
  mail?: SessionMail
  /** A project chat's session: its turn line shows over the foot, as a task chat's does (BTN-1427). */
  session?: SessionView
  /** A project chat whose first message starts its session, for the turn line; told only until that message lands (BTN-2239). */
  launching?: boolean
  /**
   * A project chat's rename (BTN-1774): the head's title is edited in place and its key copies the session's id; it
   * answers with the title shown now.
   */
  rename?: (name: string) => Promise<string | null>
  /** A project chat's account in the status line is quiet, as on its card (BTN-1952); absent — the session's state tells. */
  accountQuiet?: boolean
  /** The sign-in card's "Another account…" (BTN-2024): a project chat's continue in a new session; absent — the accounts page. */
  onOtherAccount?: () => void
  /**
   * A new `sessionId` is always the same talk: a project chat changes its session only when a resume copies it, while a
   * task's chat may be handed over (EKR-238). Without it `SessionView.copyOf` tells the two apart.
   */
  oneTalk?: boolean
  /** Whose tabs the side panel holds (BTN-2219); absent — the task's, or the session's without one. */
  panelKey?: string
  /**
   * A project chat's project: its session's packages, tabs, sites, checks and usual times go by it. A task's window has
   * it on `task` or `chat`, and a project chat's `task` must not: with it the window takes the chat for a task (BTN-2845).
   */
  chatProject?: string
  /** A project chat's own choice of packages over its project's. */
  packages?: Record<string, boolean>
  /** A `foot` that takes no message: an archived project chat, where the person opens no tabs of their own (BTN-2382). */
  readOnly?: boolean
  /** The machine of a project chat's session; a task's is known by its runs. */
  machine?: string
  /** Where the feed opens instead of its end (BTN-2524); a call it does not have is told over it. */
  openAt?: OpenAt
}
