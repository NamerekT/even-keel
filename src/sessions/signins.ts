import type { SignInWay } from '../account/sign-in-way.js'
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
 * sign-in from the card, or a new token or key for its folder, is under way or awaited; `continued` — the folder got it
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
  /** Starts a sign-in into the folder on its machine, as "Renew" of the accounts panel does. */
  login: (machine: string | undefined, agent: string, account: string, method?: string) => Promise<void>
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
  /** A sign-in into the folder was seen running since the wait was armed. */
  seen: boolean
  /** When the last continue went: a refusal after it is the session's process holding the old sign-in. */
  sentAt: number
  /** The session answered after the continue: a later refusal is a new one, with a card of its own. */
  settled: boolean
}

/**
 * The chat's sign-in waits (BTN-2024, invariant 1, exception 16): the hub's memory only, a restart forgets them and the
 * card offers the sign-in again. Armed by the card's "Sign in", which starts a sign-in into the session's folder on
 * its machine; once that sign-in ran and the folder reads signed in, the session gets `SIGN_IN_CONTINUE` once, and a
 * refusal of that one more time in a new process (`restart`). Nothing goes round again. A folder on a token or a key
 * gets no browser sign-in (BTN-2600): the wait ends when a new one is put into it (`replaced`).
 */
export class SignIns {
  private readonly waits = new Map<string, Wait>()

  constructor(private readonly deps: SignInDeps) {}

  /** The card's "Sign in": the session must be on a refused sign-in now. `method` — the way the person picked. */
  async arm(sessionId: string, method?: string): Promise<void> {
    const session = this.deps.sessions().find((each) => each.sessionId === sessionId)
    if (session === undefined || session.apiErrorKind !== 'auth' || session.folder === undefined) throw fail('signIn.notOut', {})
    const known = this.waits.get(sessionId)
    const machine = this.deps.machineOf(sessionId)
    const way = this.deps.folder(machine, session.folder)?.way
    if (way === 'outside') throw fail('account.keyNotHeld', { agent: session.agent })
    if (known?.phase !== 'waiting') {
      this.waits.set(sessionId, { at: session.apiErrorAt ?? '', account: session.folder, agent: session.agent, machine, phase: 'waiting', seen: false, sentAt: 0, settled: false })
      this.deps.log(`sessions: ${session.task}: session ${sessionId} waits for ${way === undefined ? 'a sign-in' : `a new ${way}`} into ${session.folder}${machine === undefined ? '' : ` on ${machine}`}`)
    }
    this.deps.changed()
    if (way !== undefined) return
    await this.deps.login(machine, session.agent, session.folder, ...(method === undefined ? [] : [method]))
    this.check()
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
    // A sign-in cancelled or refused leaves the folder signed out: the card waits on.
    if (wait.seen && folder.signedIn) this.send(wait, session, false)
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
