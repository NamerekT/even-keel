import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import { StringDecoder } from 'node:string_decoder'
import type { AccountAgent, AccountWatcherOptions, Known, Running } from './watcher-options.js'
import { TerminalScreen } from '../terminal-screen.js'
import { CLAUDE } from '../claude/name.js'
import { CODEX } from '../codex/name.js'
import { fail, notice, noticeOf, type Notice, type NoticeParams } from '../notice/notice.js'
import type { AccountHome } from './homes.js'
import { loginLogLine, stopLogin, type TokenEvents, type TokenOutcome, type TokenProcess } from './login-run.js'
import { otherSignIn, sameAccountMark, type AccountMark } from './sign-in-check.js'
import { loginCode, loginUrls, missingNotice, needsLogin, secondFreeProblem, type AccountEntry, type AccountLogin, type AccountStatus, type TokenAsk } from './model.js'

const MAX_OUTPUT_CHARS = 16 * 1024
const SHOWN_OUTPUT_CHARS = 2 * 1024

type KeepToken = (token: string, wanted: () => boolean, folder?: string) => Promise<void>
/** A folder signed in, or to be, with the account's own full sign-in: not a key, a cloud or a long token. */
export const fullFolder = ({ keyHeld, cloud, longToken }: Known): boolean => !keyHeld && cloud === null && longToken === null

/** A claude.ai sign-in, the only one Remote Control runs on: no key, no cloud, no long-lived token (EKR-148). */
export function fullSignIn(home: Pick<AccountHome, 'agent'>, status: AccountStatus | null): boolean {
  return home.agent === CLAUDE && status?.loggedIn === true && status.authMethod === 'claude.ai'
}

/** What a sign-in reads and does of the accounts it belongs to (`AccountWatcher`). */
export interface SignInHost {
  known: () => Known[]
  accounts: () => AccountEntry[]
  markOf: (known: Known) => AccountMark
  check: (home: AccountHome) => Promise<Known>
  claimShared: (home: AccountHome) => void
  refresh: () => Promise<void>
  /** Re-reads every folder; true — the view changed and nobody has been told yet. */
  reread: () => Promise<boolean>
}

/** The one sign-in of an agent's CLI under way: its process, what the page shows of it, and where it ends up. */
export class SignInRun {
  running: Running | undefined
  current: AccountLogin | null = null
  private output = ''
  private screen = new TerminalScreen()
  /** An issued token refused as of an account already here, in memory until kept or the refusal is closed. */
  private refused: { running: Running; keep: (wanted: () => boolean) => Promise<void> } | undefined

  constructor(private readonly options: AccountWatcherOptions, private readonly host: SignInHost) {}

  requireIdle(): void {
    if (this.running !== undefined) throw fail('login.running', {})
  }

  code(code: string): void {
    if (this.running === undefined || this.running.finishing === true || this.current === null) throw fail('login.none', {})
    this.running.child.stdin.write(`${code}\n`)
    this.current = { ...this.current, codeSent: true }
    this.options.onChange()
  }

  cancel(): void {
    const running = this.running
    if (running !== undefined && running.finishing !== true && this.current !== null) this.logEnd('cancelled')
    this.running = undefined
    this.current = null
    this.refused = undefined
    if (running !== undefined) stopLogin(running.child)
    if (running?.adding) this.discard(running.home)
    if (running?.renewal !== undefined && running.exited !== true) this.discard(running.renewal)
    this.options.onChange()
  }

  begin(home: AccountHome, adding: boolean, method?: string, own?: Running['own'], renewal?: AccountHome): void {
    const onLocalLink = (localUrl: string) => {
      if (this.options.container || this.running !== running || this.current === null) return
      this.current = { ...this.current, localUrl }
      this.options.onChange()
    }
    let child: ChildProcessWithoutNullStreams
    try {
      child = this.options.agentOf(home).login(renewal ?? home, method, onLocalLink)
    } catch (error) {
      if (renewal !== undefined) this.discard(renewal)
      throw error
    }
    const running: Running = { child, home, adding, ...(own !== undefined && { own }), ...(renewal !== undefined && { renewal }) }
    this.running = running
    this.refused = undefined
    this.output = ''
    this.screen = new TerminalScreen()
    const as = own?.identity.email ?? null
    this.current = {
      agent: home.agent,
      ...(method !== undefined && { method }),
      ...(as !== null && { as }),
      target: adding ? null : home.key,
      startedAt: this.options.now().toISOString(),
      urls: [],
      deviceCode: null,
      output: '',
      error: null,
      codeSent: false,
    }
    const timeout = setTimeout(() => {
      const minutes = Math.round(this.options.loginTimeoutMs / 60_000)
      if (this.running === running) this.logEnd(`timed out after ${minutes} min`)
      this.fail(running, notice('login.timeout', { minutes }))
      stopLogin(child)
    }, this.options.loginTimeoutMs)

    const reader = (decoder: StringDecoder) => (chunk: Buffer) => {
      if (this.running !== running || this.current === null) return
      const text = decoder.write(chunk)
      this.output = (this.output + text).slice(-MAX_OUTPUT_CHARS)
      this.screen.write(text)
      const urls = [...new Set([...this.current.urls, ...loginUrls(this.output)])]
      const deviceCode = loginCode(this.output) ?? this.current.deviceCode
      this.current = { ...this.current, urls, deviceCode, output: this.screen.text().trim().slice(-SHOWN_OUTPUT_CHARS) }
      this.options.onChange()
    }
    child.stdout.on('data', reader(new StringDecoder('utf8')))
    child.stderr.on('data', reader(new StringDecoder('utf8')))
    child.on('error', (error) => {
      clearTimeout(timeout)
      const absent = (error as NodeJS.ErrnoException).code === 'ENOENT'
      this.fail(running, absent ? missingNotice(home.agent) : notice('login.startFailed', {}, { detail: error.message }))
    })
    child.on('close', (code) => {
      clearTimeout(timeout)
      if (code === 0 && this.running === running) {
        running.exited = true
        void this.finish(running)
        return
      }
      const lastLine = this.screen.text().trim().split('\n').at(-1) ?? ''
      if (this.running === running) this.logEnd(`exited with code ${String(code)}`)
      this.fail(running, notice('login.exited', { code: String(code) }, { detail: lastLine }))
    })
    this.options.onChange()
  }

  /**
   * A long token the CLI issues (BTN-2562), run in `scratch`, a folder of its own removed once the CLI is done. Nothing of
   * its output is kept: the page gets the link and the steps, the token goes to `keep` alone, which asks `wanted` before
   * it writes, so a cancel during its check turn adds nothing. `folder` — the one a refusal named (`keepRefused`).
   */
  beginToken(scratch: AccountHome, target: string | null, goes: Pick<AccountLogin, 'into' | 'intoShared'>, token: TokenAsk, keep: KeepToken): void {
    const issue = this.options.agentOf(scratch).issueToken
    if (issue === undefined) {
      this.discard(scratch)
      throw fail('login.noTerminal', {})
    }
    this.output = ''
    this.screen = new TerminalScreen()
    const running = { home: scratch, adding: true } as Running
    const step = (patch: Partial<AccountLogin>) => {
      if (this.running !== running || this.current === null) return
      this.current = { ...this.current, ...patch }
      this.options.onChange()
    }
    let timeout: NodeJS.Timeout | undefined
    const events: TokenEvents = {
      url: (url) => step({ urls: [url] }),
      end: (outcome) => {
        clearTimeout(timeout)
        void this.issued(running, outcome, keep)
      },
    }
    let child: TokenProcess
    try {
      child = issue(scratch, events, (localUrl) => {
        if (!this.options.container) step({ localUrl })
      })
    } catch (error) {
      this.discard(scratch)
      throw fail('login.startFailed', {}, { detail: error instanceof Error ? error.message : String(error) })
    }
    running.child = child
    this.running = running
    this.refused = undefined
    this.current = { agent: scratch.agent, token, target, ...goes, startedAt: this.options.now().toISOString(), urls: [], deviceCode: null, output: '', error: null, codeSent: false }
    timeout = setTimeout(() => {
      const minutes = Math.round(this.options.loginTimeoutMs / 60_000)
      if (this.running === running) this.logEnd(`timed out after ${minutes} min`)
      this.fail(running, notice('login.timeout', { minutes }))
      stopLogin(child)
    }, this.options.loginTimeoutMs)
    this.options.onChange()
  }

  /** The held token goes into the folder its refusal named, checked again as any token. */
  keepRefused(): void {
    const held = this.refused
    if (held === undefined || this.current === null) throw fail('login.none', {})
    this.requireIdle()
    this.refused = undefined
    this.running = held.running
    this.current = { ...this.current, error: null }
    void this.take(held.running, held.keep)
  }

  private async issued(running: Running, outcome: TokenOutcome, keep: KeepToken): Promise<void> {
    if (this.running !== running || this.current === null) return
    this.discard(running.home)
    running.adding = false
    if (!('token' in outcome)) {
      this.logEnd(outcome.refusal === null ? 'ended with no token' : 'refused the code')
      this.fail(running, outcome.refusal === null ? notice('login.noToken', {}) : notice('login.tokenRefused', {}, { detail: outcome.refusal }))
      return
    }
    running.finishing = true
    const { token } = outcome
    await this.take(running, (wanted) => keep(token, wanted), (folder) => (wanted) => keep(token, wanted, folder))
  }

  private async take(running: Running, keep: (wanted: () => boolean) => Promise<void>, into?: (folder: string) => (wanted: () => boolean) => Promise<void>): Promise<void> {
    if (this.current === null) return
    this.current = { ...this.current, checking: true }
    this.options.onChange()
    const wanted = () => this.running === running
    try {
      await keep(wanted)
    } catch (error) {
      if (!wanted()) return
      this.logEnd('its token was not taken')
      const refusal = noticeOf(error)
      if (into !== undefined && refusal.code === 'account.tokenAccountHere') {
        this.refused = { running, keep: into((refusal.params as NoticeParams<'account.tokenAccountHere'>).folder) }
      }
      this.fail(running, refusal)
      return
    }
    const changed = await this.host.reread()
    if (wanted()) {
      this.running = undefined
      this.current = null
      this.options.onChange()
    } else if (changed) {
      this.options.onChange()
    }
  }

  private async finish(running: Running): Promise<void> {
    try {
      if (running.adding) {
        const agent = this.options.agentOf(running.home)
        const status = await agent.authStatus(running.home)
        const own = await this.folderOfAccount(running.home, status)
        const others = this.host.accounts().filter((entry) => entry.key !== own?.home.key)
        const refused = own?.working === true ? notice('account.alreadyAdded', { account: own.name }) : secondFreeProblem(others, running.home.agent, status)
        if (refused !== undefined) {
          await agent.logout(running.home).catch((error: unknown) => this.options.onError(error))
          this.fail(running, refused)
          return
        }
        if (own !== undefined) {
          this.revive(running.home, own.home)
          await this.leaveToken(own.home)
        } else {
          const home = this.options.homes.place(running.home, status.email ?? running.home.agent)
          if (fullSignIn(home, status)) this.options.homes.enableRemote(home)
          else this.options.homes.share(home)
          this.host.claimShared(home)
        }
      } else {
        if (running.own !== undefined && (await this.refusedOther(running, running.own))) return
        if (running.renewal !== undefined) {
          this.options.homes.takeSignIn(running.renewal, running.home)
          await this.leaveToken(running.home)
        }
      }
    } catch (error) {
      running.adding = false
      this.fail(running, notice('login.setupFailed', { dir: running.home.dir }, { cause: noticeOf(error) }))
      return
    } finally {
      if (running.renewal !== undefined) this.discard(running.renewal)
    }
    // The window closes in the same change that brings the account, not seconds before it (EKR-180).
    const open = this.running === running
    if (open) {
      running.finishing = true
      running.adding = false
    }
    const changed = await this.host.reread()
    if (open && this.running === running) {
      this.running = undefined
      this.current = null
      this.options.onChange()
    } else if (changed) {
      this.options.onChange()
    }
  }

  /**
   * The folder that is already the account just signed in to (BTN-2567), of Claude's and Codex's full sign-ins and
   * Claude's long tokens: a signed-out one first, to take the sign-in; else a `working` full one, which refuses it;
   * else one on a token, which takes it (BTN-2564). A signed-out or token global folder is neither, as the apps share
   * it and no sign-in is written there.
   */
  private async folderOfAccount(pending: AccountHome, status: AccountStatus): Promise<{ home: AccountHome; working: boolean; name: string } | undefined> {
    if (pending.agent !== CLAUDE && pending.agent !== CODEX) return undefined
    const signed = { email: status.email, ...this.options.homes.accountMark(pending) }
    const found: { home: AccountHome; signedOut: boolean; working: boolean; name: string }[] = []
    for (const known of this.host.known()) {
      const { home, longToken } = known
      if (home.agent !== pending.agent || known.keyHeld || known.cloud !== null) continue
      const mark = this.host.markOf(known)
      const { email } = mark
      if (!sameAccountMark(mark, signed)) continue
      const onToken = longToken !== null
      const signedOut = !onToken && needsLogin((await this.host.check(home)).status, this.options.homes.times(home), this.options.now())
      if ((signedOut || onToken) && home.global) continue
      found.push({ home, signedOut, working: !signedOut && !onToken, name: this.options.nameOf(home.key) ?? email ?? home.key })
    }
    return found.find((each) => each.signedOut) ?? found.find((each) => each.working) ?? found[0]
  }

  /** A full sign-in is in a folder that was on a long token: the token goes, or the CLI would go on taking it. */
  private async leaveToken(home: AccountHome): Promise<void> {
    if (this.options.homes.dropLongToken(home)) await this.options.expire(home)
  }

  /** The new sign-in moves into the account's signed-out folder; its name, roles, projects and history stay. */
  private revive(pending: AccountHome, home: AccountHome): void {
    try {
      this.options.homes.takeSignIn(pending, home)
    } finally {
      this.discard(pending)
    }
    if (this.options.removing(home.key)) this.options.markRemoving(home.key, false)
  }

  /**
   * Another account signed in to the folder (EKR-183): signed out, which also clears a Keychain item, and the folder's
   * own sign-in files put back as they were. Signed in in a `renewal` folder, the folder itself was never touched. An
   * agent that takes the sign-in back itself (`undoLogin`) is left to it, its failure included: signing the folder out
   * would drop the account's own sign-in, which no file brings back there.
   */
  private async refusedOther(running: Running, own: NonNullable<Running['own']>): Promise<boolean> {
    const agent = this.options.agentOf(running.home)
    const at = running.renewal ?? running.home
    const refused = otherSignIn(own.identity, await agent.authStatus(at))
    if (refused === undefined) return false
    if (!(await this.undone(agent, at))) {
      await agent.logout(at).catch((error: unknown) => this.options.onError(error))
      if (running.renewal === undefined) this.options.homes.putBackSignIn(own.copy)
    }
    if (this.running === running) this.logEnd(`refused: another account signed in, the folder ${running.renewal === undefined ? 'put back' : 'kept'}`)
    this.fail(running, refused)
    void this.host.refresh()
    return true
  }

  private async undone(agent: AccountAgent, home: AccountHome): Promise<boolean> {
    try {
      return (await agent.undoLogin?.(home)) === true
    } catch (error) {
      this.options.onError(error)
      return true
    }
  }

  private logEnd(ending: string): void {
    if (this.current !== null) this.options.log?.(loginLogLine(this.current, ending, this.output))
  }

  private fail(running: Running, error: Notice): void {
    if (this.running !== running || this.current === null) return
    this.running = undefined
    this.current = { ...this.current, error }
    if (running.adding) this.discard(running.home)
    if (running.renewal !== undefined) this.discard(running.renewal)
    this.options.onChange()
  }

  private discard(home: AccountHome): void {
    try {
      void this.options.homes.remove(home).catch((error: unknown) => this.options.onError(error))
    } catch (error) {
      this.options.onError(error)
    }
  }
}
