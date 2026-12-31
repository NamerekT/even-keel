import type { SignInWay } from '../account/sign-in-way.js'
import { CLAUDE } from '../claude/name.js'
import { fail } from '../notice/notice.js'
import type { ApiErrorKind } from './transcript.js'

/**
 * What a session gets once its account folder is signed in again from the chat's card (BTN-2024): its user's message
 * is in its history already. The model reads it, so it is English whatever the page's language; the feed leaves out a
 * prompt of exactly this text.
 */
export const SIGN_IN_CONTINUE = 'The sign-in is back: my last message was refused before you saw it. Go on from it.'

/**
 * A session's sign-in card in the chat: `out` — the session's last request was refused for its sign-in; `waiting` — a
 * sign-in into its folder, or a new token or key for it, is under way or awaited; `continued` — the folder got it
 * and the session got `SIGN_IN_CONTINUE`; `restarted` — it was refused again and went on in a new process; `failed` —
 * that did not help.
 */
export type SignInPhase = 'out' | 'waiting' | 'continued' | 'restarted' | 'failed'

export interface SignInCard {
  sessionId: string
  phase: SignInPhase
  /** The time of the refusal the card stands on in the feed: the newest one, older ones stay plain lines. */
  at: string
  /** The session's account folder on its machine. */
  account: string
  agent: string
  /** The machine elsewhere the session runs on; absent — the hub's own. */
  machine?: string
  /** A sign-in into the folder runs now. */
  signingIn?: true
  /** Absent — a subscription's browser sign-in. */
  way?: SignInWay
}

/** What the waits read of a session (`SessionView`). */
export interface SignInSession {
  sessionId: string
  task: string
  agent: string
  folder?: string
  apiErrorKind: ApiErrorKind | null
  apiErrorAt?: string
}

/** An account folder's sign-in as its accounts panel shows it. */
export interface FolderSignIn {
  signedIn: boolean
  signingIn: boolean
  way?: SignInWay
}

export interface SignInDeps {
  /** Every session the hub shows, its machines' too. */
  sessions: () => readonly SignInSession[]
  /** The machine elsewhere the session runs on; `undefined` — the hub's own. */
  machineOf: (sessionId: string) => string | undefined
  /** `undefined` — the folder is not known there. */
  folder: (machine: string | undefined, account: string) => FolderSignIn | undefined
  /** Sends the session `SIGN_IN_CONTINUE`; `restart` — in a new process. Resolves to whether it reached the session. */
  goOn: (session: SignInSession, restart: boolean) => Promise<boolean>
  changed: () => void
  log: (line: string) => void
  now: () => Date
}

interface Wait {
  /** The refusal the card stands on. */
  at: string
  account: string
  agent: string
  machine: string | undefined
  phase: Exclude<SignInPhase, 'out'>
  /** How the folder was signed in when the wait was armed. */
  way: SignInWay | undefined
  /** It read signed out then: a token issued in its place shows in this alone. */
  wasOut: boolean
  /** A sign-in into the folder was seen running since the wait was armed. */
  seen: boolean
  /** When the last continue went: a refusal after it is the session's process holding the old sign-in. */
  sentAt: number
  /** The session answered after the continue: a later refusal is a new one, with a card of its own. */
  settled: boolean
}

/**
 * The chat's sign-in waits (BTN-2024, invariant 1, exception 16): the hub's memory only, a restart forgets them and the
 * card offers the sign-in again. Armed by the card's "Sign in", which opens the page's sign-in window on the session's
 * folder (BTN-2599): the window starts the sign-in, this only waits for it. Once a sign-in ran and the folder reads
 * signed in, or a long token was put into a folder that had none, the session gets `SIGN_IN_CONTINUE` once, and a
 * Claude session refused again one more time in a new process (`restart`): its process may hold the old sign-in. The
 * other agents start a process for every turn, so their second refusal is a new one, with a card of its own (BTN-2719).
 * Nothing goes round again. A token or key pasted in the place of the folder's own shows in neither, so its command
 * says so (`replaced`, BTN-2600).
 */
export class SignIns {
  private readonly waits = new Map<string, Wait>()

  constructor(private readonly deps: SignInDeps) {}

  /** The card's "Sign in": the session must be on a refused sign-in now. */
  arm(sessionId: string): void {
    const session = this.deps.sessions().find((each) => each.sessionId === sessionId)
    if (session === undefined || session.apiErrorKind !== 'auth' || session.folder === undefined) throw fail('signIn.notOut', {})
    const known = this.waits.get(sessionId)
    const machine = this.deps.machineOf(sessionId)
    const folder = this.deps.folder(machine, session.folder)
    const way = folder?.way
    if (way === 'outside') throw fail('account.keyNotHeld', { agent: session.agent })
    if (known?.phase !== 'waiting') {
      this.waits.set(sessionId, { at: session.apiErrorAt ?? '', account: session.folder, agent: session.agent, machine, phase: 'waiting', way, wasOut: folder?.signedIn === false, seen: false, sentAt: 0, settled: false })
      this.deps.log(`sessions: ${session.task}: session ${sessionId} waits for ${way === undefined ? 'a sign-in' : `a new ${way}`} into ${session.folder}${machine === undefined ? '' : ` on ${machine}`}`)
    }
    this.deps.changed()
  }

  /** A new token or key went into the folder: the sessions whose cards were pressed for it go on. */
  replaced(machine: string | undefined, account: string): void {
    const sessions = this.deps.sessions()
    for (const [sessionId, wait] of this.waits) {
      if (wait.phase !== 'waiting' || wait.machine !== machine || wait.account !== account) continue
      const session = sessions.find((each) => each.sessionId === sessionId)
      if (session !== undefined) this.send(wait, session, false)
    }
  }

  /** The card's "Don't continue": the wait goes, the session is left as it is. */
  cancel(sessionId: string): void {
    if (this.waits.get(sessionId)?.phase !== 'waiting') return
    this.waits.delete(sessionId)
    this.deps.log(`sessions: session ${sessionId} no longer waits for a sign-in`)
    this.deps.changed()
  }

  /** Moves each wait on by what the folders and the sessions show now; cheap with none. */
  check(): void {
    if (this.waits.size === 0) return
    const sessions = new Map(this.deps.sessions().map((each) => [each.sessionId, each]))
    for (const [sessionId, wait] of this.waits) {
      const session = sessions.get(sessionId)
      if (session === undefined) {
        this.waits.delete(sessionId)
        continue
      }
      if (wait.phase === 'waiting') this.follow(wait, session)
      else if (wait.phase !== 'failed') this.watch(wait, session)
    }
  }

  /** The cards of the sessions on a refused sign-in or with a wait. */
  cards(): SignInCard[] {
    return this.deps.sessions().flatMap((session): SignInCard[] => {
      const wait = this.waits.get(session.sessionId)
      if (wait !== undefined) {
        const folder = this.deps.folder(wait.machine, wait.account)
        const signingIn = wait.phase === 'waiting' && folder?.signingIn === true
        return [{ sessionId: session.sessionId, phase: wait.phase, at: wait.at, account: wait.account, agent: wait.agent, ...(wait.machine !== undefined && { machine: wait.machine }), ...(signingIn && { signingIn }), ...(folder?.way !== undefined && { way: folder.way }) }]
      }
      if (session.apiErrorKind !== 'auth' || session.folder === undefined) return []
      const machine = this.deps.machineOf(session.sessionId)
      const folder = this.deps.folder(machine, session.folder)
      const signingIn = folder?.signingIn === true
      return [{ sessionId: session.sessionId, phase: 'out', at: session.apiErrorAt ?? '', account: session.folder, agent: session.agent, ...(machine !== undefined && { machine }), ...(signingIn && { signingIn }), ...(folder?.way !== undefined && { way: folder.way }) }]
    })
  }

  private follow(wait: Wait, session: SignInSession): void {
    const folder = this.deps.folder(wait.machine, wait.account)
    if (folder === undefined) return
    if (folder.signingIn) {
      if (!wait.seen) this.deps.changed()
      wait.seen = true
      return
    }
    if (!folder.signedIn) return
    // A sign-in cancelled or refused leaves the folder as it was: signed out, or still on its token or key.
    const passed = wait.seen && (wait.way === undefined || folder.way !== wait.way || (wait.way === 'token' && wait.wasOut))
    // A token put into the folder runs no sign-in.
    const tokened = folder.way === 'token' && wait.way !== 'token'
    if (passed || tokened) this.send(wait, session, false)
  }

  private watch(wait: Wait, session: SignInSession): void {
    const refusedAgain = session.apiErrorKind === 'auth' && Date.parse(session.apiErrorAt ?? '') >= wait.sentAt
    if (wait.settled) {
      if (refusedAgain) this.waits.delete(session.sessionId)
      return
    }
    if (session.apiErrorKind === null) {
      wait.settled = true
      return
    }
    if (!refusedAgain) return
    if (session.agent !== CLAUDE) {
      this.waits.delete(session.sessionId)
      this.deps.changed()
      return
    }
    wait.at = session.apiErrorAt ?? wait.at
    if (wait.phase === 'continued') {
      this.send(wait, session, true)
      return
    }
    wait.phase = 'failed'
    this.deps.log(`sessions: ${session.task}: session ${session.sessionId} was refused its sign-in after a restart too; left to the user`)
    this.deps.changed()
  }

  private send(wait: Wait, session: SignInSession, restart: boolean): void {
    wait.phase = restart ? 'restarted' : 'continued'
    wait.sentAt = this.deps.now().getTime()
    this.deps.changed()
    this.deps.log(`sessions: ${session.task}: session ${session.sessionId} goes on after the sign-in into ${wait.account}${restart ? ' in a new process' : ''}`)
    void this.deps.goOn(session, restart).then(
      (went) => (went ? undefined : this.failed(wait, session, 'it did not reach the session')),
      (error: unknown) => this.failed(wait, session, (error as Error).message),
    )
  }

  private failed(wait: Wait, session: SignInSession, reason: string): void {
    wait.phase = 'failed'
    this.deps.log(`sessions: ${session.task}: the continue after the sign-in did not go to session ${session.sessionId}: ${reason}`)
    this.deps.changed()
  }
}
