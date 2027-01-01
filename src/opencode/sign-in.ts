/** The sign-ins and keys of an account folder: whose it is, signing in, out, back, and replacing a key. */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { rm } from 'node:fs/promises'
import type { GithubUsers } from '../account/github-user.js'
import type { AccountHome } from '../account/homes.js'
import type { AccountStatus } from '../account/model.js'
import { runWithInput } from '../agent/oneturn.js'
import { fail } from '../notice/notice.js'
import { binaryPath } from '../paths.js'
import { credentialTable } from './credentials-v2.js'
import { authFile, copilotTokenOf, databaseFile, keepOwnInstructions, parseAuth, readAuth } from './home.js'
import { answerOnQuestion, COPILOT_QUESTION } from './login.js'
import { copyBeforeMoveNow, copyFailed } from './move.js'
import { LOGIN_METHODS_V2, replaceTableKey, signedInSince, signOut, type AuthCommand } from './sign-ins-v2.js'
import { STANDALONE } from './turn-config.js'
import type { MajorVersions } from './version.js'

/** The sign-ins the page offers, as `opencode providers login` of 1.x takes them through a pipe (BTN-214). */
export const LOGIN_METHODS: Readonly<Record<string, readonly string[]>> = {
  chatgpt: ['-p', 'openai', '-m', 'ChatGPT Pro/Plus (headless)'],
  copilot: ['-p', 'github-copilot', '-m', 'Login with GitHub Copilot'],
}

export class OpenCodeSignIn {
  /** When the last sign-in through OpenCode 2 began, by the account folder (`undoLogin`). */
  private readonly loginsAt = new Map<string, number>()

  constructor(
    private readonly bin: () => string,
    private readonly timeoutMs: number,
    private readonly envOf: (home: AccountHome) => NodeJS.ProcessEnv,
    private readonly github: GithubUsers | undefined,
    private readonly major: Pick<MajorVersions, 'now'>,
    private readonly majorOf: (home: AccountHome, cwd: string) => Promise<number>,
    /** Throws while no new process of OpenCode may start (`OpenCodeCli.hold`). */
    private readonly refuseHeld: () => void,
  ) {}

  /** The account of a folder signed in to `github-copilot` is its GitHub user, whatever other providers it holds. */
  async authStatus(home: AccountHome): Promise<AccountStatus> {
    const auth = readAuth(home.dir)
    const token = copilotTokenOf(auth)
    const account = token === null ? undefined : await this.github?.idOf({ token })
    const status = parseAuth(auth)
    return account === undefined ? status : { ...status, account }
  }

  /** A device sign-in (`LOGIN_METHODS`, `LOGIN_METHODS_V2`): the page shows the link and the code OpenCode prints. */
  login(home: AccountHome, method: string | undefined): ChildProcessWithoutNullStreams {
    const args = method === undefined ? undefined : LOGIN_METHODS[method]
    if (method === undefined || args === undefined) throw fail('login.method', { method: method ?? '', known: Object.keys(LOGIN_METHODS) })
    this.refuseHeld()
    keepOwnInstructions(home.dir)
    const env = this.envOf(home)
    if (this.majorForLogin(home, env) >= 2) {
      try {
        copyBeforeMoveNow(home.dir)
      } catch (error) {
        throw copyFailed(home, error)
      }
      this.loginsAt.set(home.dir, Date.now())
      return spawn(this.bin(), ['auth', 'login', ...LOGIN_METHODS_V2[method]!, STANDALONE], { cwd: home.dir, env, windowsHide: true, stdio: 'pipe' })
    }
    const child = spawn(this.bin(), ['providers', 'login', ...args], { env, windowsHide: true, stdio: 'pipe' })
    if (method === 'copilot') answerOnQuestion(child, COPILOT_QUESTION)
    return child
  }

  /**
   * Signing out of every provider is dropping the account's credentials: `auth.json` and, in a folder OpenCode 2 keeps
   * them in its table, each of them by its command. The file goes last: a failed sign-out changes nothing on 1.x's side.
   */
  async logout(home: AccountHome): Promise<void> {
    try {
      const table = credentialTable(databaseFile(home.dir))
      if (table !== undefined && table.credentials.length > 0 && (await this.onV2(home))) await signOut(home.dir, table.credentials, this.auth(home))
    } catch (error) {
      throw fail('opencode.signOutFailed', { account: home.key }, { detail: (error as Error).message }, { cause: error })
    }
    await rm(authFile(home.dir), { force: true })
  }

  /** `Agent.undoLogin`: signs out what the last sign-in brought; the provider's credential before it becomes active again. */
  async undoLogin(home: AccountHome): Promise<boolean> {
    const since = this.loginsAt.get(home.dir)
    if (since === undefined || !(await this.onV2(home))) return false
    await signOut(home.dir, signedInSince(home.dir, since), this.auth(home))
    return true
  }

  /** `Agent.replaceKey`: a folder OpenCode 2 has not run in yet takes the key from `auth.json` at its first run. */
  async replaceKey(home: AccountHome, key: string): Promise<boolean> {
    try {
      if (!(await this.onV2(home))) return false
      await replaceTableKey(home.dir, key, this.auth(home))
      return true
    } catch (error) {
      throw fail('opencode.keyFailed', { account: home.key }, { detail: (error as Error).message }, { cause: error })
    }
  }

  /** The folder's sign-ins are in OpenCode 2's table and its binary is 2.x: only it writes there. */
  private async onV2(home: AccountHome): Promise<boolean> {
    return credentialTable(databaseFile(home.dir)) !== undefined && (await this.majorOf(home, home.dir)) >= 2
  }

  private auth(home: AccountHome): AuthCommand {
    return (args, input = '') => runWithInput(this.bin(), ['auth', ...args, STANDALONE], input, { cwd: home.dir, env: this.envOf(home), timeoutMs: this.timeoutMs })
  }

  /** A binary that is not there goes on to the spawn, whose own error the page knows how to word. */
  private majorForLogin(home: AccountHome, env: NodeJS.ProcessEnv): number {
    try {
      return this.major.now(binaryPath(this.bin(), env, home.dir) ?? this.bin(), env)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 1
      throw fail('login.startFailed', {}, { detail: (error as Error).message }, { cause: error })
    }
  }
}
