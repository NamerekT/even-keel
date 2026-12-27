import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { CLAUDE } from '../claude/name.js'
import { CODEX } from '../codex/name.js'
import { chatGptAccountIn } from '../limits/chatgpt.js'
import { tokenOf, writeToken } from '../copilot/home.js'
import { COPILOT } from '../copilot/name.js'
import { fail } from '../notice/notice.js'
import { authFile as openCodeAuthFile, consoleKey, readAuth, keyOf, keyVendor, parseAuth, replaceKey, writeKey } from '../opencode/home.js'
import { OPENCODE } from '../opencode/name.js'
import { samePath } from '../paths.js'
import { REMOTE_AT_STARTUP } from '../sessions/remote.js'
import { writeAtomic } from '../storage/atomic.js'
import { readAwsProfiles, shortLivedProfile } from './aws.js'
import { userCredentials } from './gcloud.js'
import { cloudEnv, cloudOf, type CloudConnection, type CloudSummary } from './cloud.js'
import { BedrockAccounts, cloudMarkOf, type CloudMark } from './cloud-account.js'
import { KeychainCredentials, keychainService } from './keychain.js'
import { dropLongToken, readLongToken, writeLongToken, type LongToken, type TokenTie } from './longToken.js'
import { CODEX_ACCOUNT, folderName, GLOBAL_ACCOUNT, parseCredentialTimes, type CredentialTimes } from './model.js'
import type { AccountSettings } from './settingsLayer.js'
import { API_KEY_VARIABLE, shareConfig } from './share.js'
import { copySignIn, putBackSignIn, type AccountMark, type SignInCopy } from './sign-in-check.js'

const PENDING_PREFIX = '.pending-'
const LOCK_SUFFIX = '.lock'
const APPROVED_SUFFIX = 20
const API_KEY_PATTERN = new RegExp(`^\\S{${APPROVED_SUFFIX + 1},}$`)
const RESERVED = [GLOBAL_ACCOUNT, CODEX_ACCOUNT]
const CODEX_AUTH = 'auth.json'
const CODEX_CONFIG = 'config.toml'
const CODEX_KEY_FIELD = 'OPENAI_API_KEY'

export interface AccountHome {
  key: string
  dir: string
  /** The agent's own default folder (`~/.claude`, `~/.codex`), not one Even Keel made: it is never removed from here. */
  global: boolean
  /** The agent the folder is an account of; its sessions run on that agent (`src/agent/adapters.ts`). */
  agent: string
}

/**
 * The account folders: explicitly registered global folders and one `CLAUDE_CONFIG_DIR` per account under the
 * root; Codex's own folder (`CODEX_HOME` or `~/.codex`) when registered, and one
 * `CODEX_HOME` per account under the Codex root (BTN-176). A folder's name is its key across both roots: a Codex folder
 * named like a Claude one is left out, and a new one is named apart from both.
 */
export class AccountHomes {
  readonly global: AccountHome
  private readonly codex: AccountHome
  private roots: Record<string, string> = {}

  constructor(
    private readonly env: NodeJS.ProcessEnv,
    root: string,
    codexRoot = codexAccountsRoot(env),
    openCodeRoot = openCodeAccountsRoot(env),
    copilotRoot = copilotAccountsRoot(env),
    private readonly registration = { keys: new Set<string>(), save: async (_key: string, _added: boolean): Promise<void> => {} },
    /** Where a Claude sign-in is when the folder has no `.credentials.json`: the Keychain on macOS, nowhere elsewhere. */
    private readonly keychain: KeychainCredentials | null = process.platform === 'darwin' ? new KeychainCredentials() : null,
  ) {
    this.global = { key: GLOBAL_ACCOUNT, dir: env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude'), global: true, agent: CLAUDE }
    this.codex = { key: CODEX_ACCOUNT, dir: env.CODEX_HOME ?? join(homedir(), '.codex'), global: true, agent: CODEX }
    this.setRoots(root, codexRoot, openCodeRoot, copilotRoot)
  }

  /** The folders under the new roots count from the next `list`: `EVEN_KEEL_ACCOUNTS_DIR` changes on the fly. */
  setRoots(root: string, codexRoot: string, openCodeRoot: string = openCodeAccountsRoot(this.env), copilotRoot: string = copilotAccountsRoot(this.env)): void {
    this.roots = { [CLAUDE]: root, [CODEX]: codexRoot, [OPENCODE]: openCodeRoot, [COPILOT]: copilotRoot }
    this.forget()
  }

  /**
   * What `list` and `times` read, kept until the current synchronous run ends (BTN-680): one state broadcast or limits
   * publish asks for it per account and per project, and each read is four `readdirSync` on the event loop. A change
   * made through this class forgets it at once; one made by another process shows from the next run.
   */
  private memo: { list?: AccountHome[]; times: Map<string, CredentialTimes> } | undefined

  private remembered(): { list?: AccountHome[]; times: Map<string, CredentialTimes> } {
    if (this.memo === undefined) {
      const memo = { times: new Map<string, CredentialTimes>() }
      this.memo = memo
      queueMicrotask(() => {
        if (this.memo === memo) this.memo = undefined
      })
    }
    return this.memo
  }

  private forget(): void {
    this.memo = undefined
    this.keychain?.forget()
  }

  list(): AccountHome[] {
    const memo = this.remembered()
    memo.list ??= this.read()
    return [...memo.list]
  }

  private read(): AccountHome[] {
    const claude = this.folders(CLAUDE)
    const codex = this.folders(CODEX).filter((name) => !claude.includes(name))
    const openCode = this.folders(OPENCODE).filter((name) => !claude.includes(name) && !codex.includes(name))
    const copilot = this.folders(COPILOT).filter((name) => !claude.includes(name) && !codex.includes(name) && !openCode.includes(name))
    return [
      ...(this.registered(this.global) ? [this.global] : []),
      ...claude.map((name) => this.home(CLAUDE, name)),
      ...(this.registered(this.codex) ? [this.codex] : []),
      ...codex.map((name) => this.home(CODEX, name)),
      ...openCode.map((name) => this.home(OPENCODE, name)),
      ...copilot.map((name) => this.home(COPILOT, name)),
      ...(this.demo !== null && existsSync(this.demo.dir) ? [this.demo] : []),
    ]
  }

  private demo: AccountHome | null = null

  /**
   * The demo's account folder (BTN-776): listed while it exists, so the chain finds the demo project's account the way
   * it finds any. No project but the demo's names it: an account is always named in a project's settings.
   */
  setDemo(home: AccountHome): void {
    this.demo = home
    this.forget()
  }

  find(key: string): AccountHome | undefined {
    return this.list().find((home) => home.key === key)
  }

  /** Existing history folders, including global folders not registered for running sessions. */
  all(): AccountHome[] {
    return [...this.list(), ...this.availableGlobals()]
  }

  availableGlobals(): AccountHome[] {
    return [this.global, this.codex].filter((home) => existsSync(home.dir) && !this.registration.keys.has(home.key))
  }

  async register(home: AccountHome): Promise<void> {
    if (!this.availableGlobals().some((each) => each.key === home.key)) throw fail('account.unknown', { key: home.key })
    await this.registration.save(home.key, true)
    this.registration.keys.add(home.key)
    this.forget()
  }

  private registered(home: AccountHome): boolean {
    return this.registration.keys.has(home.key) && existsSync(home.dir)
  }

  ownerOf(configDir: string | null): string | undefined {
    if (configDir === null) return this.find(GLOBAL_ACCOUNT)?.key
    return this.list().find((home) => samePath(home.dir, configDir))?.key
  }

  times(home: AccountHome): CredentialTimes {
    const { times } = this.remembered()
    const known = times.get(home.dir)
    if (known !== undefined) return known
    // The CLI takes a long token over the folder's full sign-in, so what that one says of its expiry no longer counts.
    const parsed = parseCredentialTimes(this.longTokenOf(home) === null ? this.signInText(home) : undefined)
    times.set(home.dir, parsed)
    return parsed
  }

  private signInText(home: AccountHome): string | undefined {
    try {
      return readFileSync(join(home.dir, '.credentials.json'), 'utf8')
    } catch {
      return this.keychainText(home)
    }
  }

  /** A full claude.ai sign-in on the folder's disk, used or not: one under a long token is still there to sign out. */
  holdsSignIn(home: AccountHome): boolean {
    if (home.agent !== CLAUDE) return false
    try {
      const { refreshToken } = objectOf(objectOf(JSON.parse(this.signInText(home) ?? '{}')).claudeAiOauth)
      return typeof refreshToken === 'string' && refreshToken !== ''
    } catch {
      return false
    }
  }

  /**
   * The long token out of the folder, a full sign-in having come in (BTN-2564); false — it held none. A folder that was
   * born on a token gets Remote Control, as any new claude.ai sign-in does (EKR-148); one that says otherwise keeps that.
   */
  dropLongToken(home: AccountHome): boolean {
    if (home.agent !== CLAUDE || !dropLongToken(home.dir)) return false
    this.forget()
    if (readObject(join(home.dir, 'settings.json'))[REMOTE_AT_STARTUP] === undefined) this.enableRemote(home)
    return true
  }

  /** The CLI names the item after the `CLAUDE_CONFIG_DIR` it ran with, the one `claudeEnv` gives the folder. */
  private keychainText(home: AccountHome): string | undefined {
    if (this.keychain === null || home.agent !== CLAUDE) return undefined
    const configDir = home.global ? this.env.CLAUDE_CONFIG_DIR : home.dir
    return this.keychain.read(keychainService(configDir))
  }

  /** A folder to sign a new account of the agent in; Codex does not create its folder, so it is made here for both. */
  pending(now: Date, agent: string): AccountHome {
    const home = this.home(agent, `${PENDING_PREFIX}${now.getTime().toString(36)}`)
    mkdirSync(home.dir, { recursive: true })
    this.forget()
    return home
  }

  place(pending: AccountHome, email: string | null): AccountHome {
    const name = folderName(email, this.taken())
    const home = this.home(pending.agent, name)
    renameSync(pending.dir, home.dir)
    if (pending.agent === CLAUDE) this.keychain?.move(keychainService(pending.dir), keychainService(home.dir))
    this.forget()
    return home
  }

  /**
   * An API account. Claude's: a folder whose `settings.json` carries the key (`mergeSettings` keeps it there) and whose
   * `.claude.json` has it approved, or the CLI asks whether to use it (BTN-136). Codex's: an `auth.json` the way
   * `codex login --with-api-key` writes it (BTN-177). OpenCode's: an `auth.json` under the provider the key is of (BTN-214).
   * Copilot's: the GitHub token in `even-keel.json` (BTN-215).
   */
  addApiKey(name: string, key: string, agent: string = CLAUDE, provider?: string): AccountHome {
    if (provider !== undefined && (agent !== OPENCODE || provider !== 'opencode-go')) throw fail('request.required', { field: 'provider' })
    const value = assertApiKey(key, agent)
    const home = this.home(agent, folderName(name.trim() === '' ? (agent === COPILOT ? 'github' : 'api') : name, this.taken()))
    mkdirSync(home.dir, { recursive: true })
    this.forget()
    if (agent === COPILOT) {
      writeToken(home.dir, value)
      return home
    }
    if (agent === OPENCODE) {
      writeKey(home.dir, value, provider)
      return home
    }
    if (agent === CODEX) {
      writeFileSync(join(home.dir, CODEX_AUTH), JSON.stringify({ auth_mode: 'apikey', [CODEX_KEY_FIELD]: value }, null, 2))
      return home
    }
    writeFileSync(join(home.dir, 'settings.json'), JSON.stringify({ env: { [API_KEY_VARIABLE]: value } }, null, 2))
    const approved = { customApiKeyResponses: { approved: [value.slice(-APPROVED_SUFFIX)], rejected: [] } }
    writeFileSync(join(home.dir, '.claude.json'), JSON.stringify(approved, null, 2))
    return home
  }

  /**
   * A cloud account (BTN-822): a Claude folder whose `settings.json` `env` holds the whole connection, its secrets kept
   * there as an API account's key is. Named like an API account, after the cloud when the name is blank.
   */
  addCloud(name: string, connection: CloudConnection): AccountHome {
    const home = this.home(CLAUDE, folderName(name.trim() === '' ? connection.cloud : name, this.taken()))
    mkdirSync(home.dir, { recursive: true })
    this.forget()
    writeFileSync(join(home.dir, 'settings.json'), JSON.stringify({ env: cloudEnv(connection) }, null, 2))
    return home
  }

  /**
   * A subscription account on a long token of `claude setup-token` (BTN-1005): a Claude folder whose `settings.json`
   * carries the token, as an API account's carries its key; named `token` when the name is blank.
   */
  addLongToken(name: string, token: string, now: Date, tie: TokenTie = {}): AccountHome {
    const home = this.home(CLAUDE, folderName(name.trim() === '' ? 'token' : name, this.taken()))
    mkdirSync(home.dir, { recursive: true })
    this.forget()
    writeLongToken(home.dir, token, now, tie)
    return home
  }

  /** The long token a Claude folder runs on; null for a folder signed in any other way. */
  longTokenOf(home: AccountHome): LongToken | null {
    return home.agent === CLAUDE ? readLongToken(home.dir) : null
  }

  /** The cloud a Claude folder's `settings.json` connects to; null for any other folder. */
  cloudOf(home: AccountHome): CloudSummary | null {
    if (home.agent !== CLAUDE) return null
    const env = objectOf(readObject(join(home.dir, 'settings.json')).env)
    return cloudOf(
      env,
      (profile) => shortLivedProfile(this.env, profile),
      (keyFile) => userCredentials(this.env, keyFile),
    )
  }

  private bedrockAccounts: BedrockAccounts | null = null

  /** Whose a cloud folder is across the hub and its machines (`cloudMarkOf`, EKR-172); null for any other folder. */
  cloudMarkOf(home: AccountHome): CloudMark | null {
    const summary = this.cloudOf(home)
    if (summary === null) return null
    const env = objectOf(readObject(join(home.dir, 'settings.json')).env)
    const accounts = (this.bedrockAccounts ??= new BedrockAccounts(this.env))
    return cloudMarkOf(summary, env, {
      serviceEnv: this.env,
      bedrockAccount: (own, region) => accounts.of(own, region),
      profileRegion: (profile) => readAwsProfiles(this.env).profiles.find((each) => each.name === profile)?.region ?? null,
    })
  }

  /**
   * The trimmed key that may take the place of the folder's own (BTN-418): of the right form, into a folder that holds its
   * key itself — not the agent's own folder, not one with `apiKeyHelper` — and of the provider of the key it holds.
   */
  replacement(home: AccountHome, key: string): string {
    const value = assertApiKey(key, home.agent)
    const held = home.global ? null : this.apiKeyOf(home)
    if (held === null) throw fail('account.keyNotHeld', { agent: home.agent })
    if (home.agent === OPENCODE && consoleKey(readAuth(home.dir)) !== null) return value
    const provider = keyProvider(home.agent, held)
    if (keyProvider(home.agent, value) !== provider) throw fail('account.keyOtherProvider', { provider })
    return value
  }

  /**
   * A new key in the place of the folder's own, the rest of its files as they are: Claude's `settings.json` and the
   * approval in `.claude.json` (the old key's suffix goes), Codex's `auth.json`, OpenCode's provider entry, Copilot's token.
   */
  replaceApiKey(home: AccountHome, key: string): void {
    const held = this.apiKeyOf(home)
    const value = this.replacement(home, key)
    if (home.agent === COPILOT) return writeToken(home.dir, value)
    if (home.agent === OPENCODE) return replaceKey(home.dir, value)
    if (home.agent === CODEX) {
      const file = join(home.dir, CODEX_AUTH)
      writeFileSync(file, JSON.stringify({ ...readObject(file), [CODEX_KEY_FIELD]: value }, null, 2))
      return
    }
    const settingsFile = join(home.dir, 'settings.json')
    const settings = readObject(settingsFile)
    writeFileSync(settingsFile, JSON.stringify({ ...settings, env: { ...objectOf(settings.env), [API_KEY_VARIABLE]: value } }, null, 2))
    const configFile = this.configFile(home)
    const config = readObject(configFile)
    const responses = objectOf(config.customApiKeyResponses)
    const approved = (Array.isArray(responses.approved) ? responses.approved : []).filter((suffix) => suffix !== held?.slice(-APPROVED_SUFFIX))
    const rejected = Array.isArray(responses.rejected) ? responses.rejected : []
    const customApiKeyResponses = { ...responses, approved: [...approved, value.slice(-APPROVED_SUFFIX)], rejected }
    writeFileSync(configFile, JSON.stringify({ ...config, customApiKeyResponses }, null, 2))
  }

  /** The key in Claude's `settings.json`, Codex's or OpenCode's `auth.json`; a folder with `apiKeyHelper` has none to read. */
  apiKeyOf(home: AccountHome): string | null {
    if (home.agent === OPENCODE) return keyOf(home.dir)
    if (home.agent === COPILOT) return tokenOf(home.dir)
    try {
      const key =
        home.agent === CODEX
          ? JSON.parse(readFileSync(join(home.dir, CODEX_AUTH), 'utf8'))?.[CODEX_KEY_FIELD]
          : JSON.parse(readFileSync(join(home.dir, 'settings.json'), 'utf8'))?.env?.[API_KEY_VARIABLE]
      return typeof key === 'string' && key !== '' ? key : null
    } catch {
      return null
    }
  }

  /** An OpenCode folder with no credential at all, on OpenCode's free models: one account on every machine (EKR-170). */
  free(home: AccountHome): boolean {
    return home.agent === OPENCODE && parseAuth(readAuth(home.dir)).authMethod === 'none'
  }

  private settings: AccountSettings | null = null

  /** What the transfer wrote into each folder's `settings.json` and each account's own layer (BTN-901). */
  useSettings(settings: AccountSettings): void {
    this.settings = settings
  }

  /** Claude's shared configuration into an account folder; Codex reads its own `config.toml`. */
  share(home: AccountHome): boolean {
    if (home.global || home.agent !== CLAUDE) return false
    return shareConfig({ dir: this.global.dir, config: this.configFile(this.global) }, home.dir, console.warn, this.settings?.planner(home.key))
  }

  /** Whether the Claude folder's `settings.json` starts Remote Control with its sessions. */
  remoteOn(home: AccountHome): boolean {
    return readObject(join(home.dir, 'settings.json'))[REMOTE_AT_STARTUP] === true
  }

  /**
   * Remote Control from the folder's next session (EKR-148): an account folder gets it in its own layer, which the
   * global settings never override, and at once by a transfer; the global folder, its own file, merged.
   */
  enableRemote(home: AccountHome): void {
    if (home.agent !== CLAUDE) throw fail('account.unknown', { key: home.key })
    if (!home.global && this.settings !== null) {
      this.settings.setOwn(home, REMOTE_AT_STARTUP, true)
      this.share(home)
      return
    }
    const file = join(home.dir, 'settings.json')
    const settings = readObject(file)
    if (Object.keys(settings).length === 0 && existsSync(file) && !/^\s*(\{\s*\})?\s*$/.test(readFileSync(file, 'utf8'))) {
      throw new Error(`claude: ${file} is no JSON object, Remote Control left off rather than overwrite it`)
    }
    mkdirSync(home.dir, { recursive: true })
    writeFileSync(file, JSON.stringify({ ...settings, [REMOTE_AT_STARTUP]: true }, null, 2))
  }

  /** The `.claude.json` the CLI reads with this folder. */
  configFile(home: AccountHome): string {
    if (!home.global) return join(home.dir, '.claude.json')
    return this.env.CLAUDE_CONFIG_DIR === undefined ? join(homedir(), '.claude.json') : join(this.global.dir, '.claude.json')
  }

  /**
   * What the agent's CLI writes when it signs the folder in, as it is now (EKR-183): Claude's `.credentials.json` and
   * the `oauthAccount` of its `.claude.json`, Codex's and OpenCode's `auth.json`. Copilot keeps its sign-in in the
   * system's credential store: nothing to copy. Neither is the macOS Keychain item of a Claude sign-in.
   */
  copySignIn(home: AccountHome): SignInCopy {
    if (home.agent === CLAUDE) return copySignIn([join(home.dir, '.credentials.json')], [{ file: this.configFile(home), key: 'oauthAccount' }])
    if (home.agent === CODEX) return copySignIn([join(home.dir, CODEX_AUTH)], [])
    if (home.agent === OPENCODE) return copySignIn([openCodeAuthFile(home.dir)], [])
    return copySignIn([], [])
  }

  putBackSignIn(copy: SignInCopy): void {
    putBackSignIn(copy)
    this.forget()
  }

  /**
   * Where the folder signs in again, when not in itself (EKR-191): `codex login` signs its folder out first, revoking
   * its tokens, so Codex signs in in a `.pending-*` folder with the folder's `config.toml`, and `takeSignIn` carries
   * the sign-in over once it is the folder's own account. A Claude folder on a long token does too (BTN-2564).
   */
  renewal(home: AccountHome, now: Date): AccountHome | undefined {
    // A folder on a long token too: there the CLI names the token, not who signed in, and a refusal must touch nothing.
    if (home.agent !== CODEX && this.longTokenOf(home) === null) return undefined
    const scratch = this.pending(now, home.agent)
    const config = join(home.dir, CODEX_CONFIG)
    if (home.agent === CODEX && existsSync(config)) copyFileSync(config, join(scratch.dir, CODEX_CONFIG))
    return scratch
  }

  /** The account a Claude or Codex folder's files name, signed in or not (`sameAccountMark`); its e-mail apart. */
  accountMark(home: AccountHome): Pick<AccountMark, 'id' | 'org'> {
    if (home.agent === CODEX) {
      let auth: string | undefined
      try {
        auth = readFileSync(join(home.dir, CODEX_AUTH), 'utf8')
      } catch {
        return {}
      }
      const workspace = chatGptAccountIn(auth)
      return workspace === null ? {} : { org: workspace }
    }
    if (home.agent !== CLAUDE) return {}
    const { accountUuid, organizationUuid } = objectOf(readObject(this.configFile(home)).oauthAccount)
    return {
      ...(typeof accountUuid === 'string' && accountUuid !== '' && { id: accountUuid }),
      ...(typeof organizationUuid === 'string' && organizationUuid !== '' && { org: organizationUuid }),
    }
  }

  /** The sign-in made in `from`, a `.pending-*` folder, into `home`: the rest of the folder stays as it is. */
  takeSignIn(from: AccountHome, home: AccountHome): void {
    if (home.agent === CLAUDE) this.takeClaudeSignIn(from, home)
    else writeAtomic(join(home.dir, CODEX_AUTH), readFileSync(join(from.dir, CODEX_AUTH), 'utf8'), 0o600)
    this.forget()
  }

  /**
   * `.credentials.json` keeps its other keys (the MCP servers' sign-ins), `.claude.json` everything but `oauthAccount`.
   * On macOS the sign-in may be the Keychain item alone: it is carried over, and the folder's dead one never stays.
   */
  private takeClaudeSignIn(from: AccountHome, home: AccountHome): void {
    const credentials = join(from.dir, '.credentials.json')
    const inFile = existsSync(credentials)
    const item = this.keychain?.read(keychainService(from.dir))
    if (!inFile && item === undefined) throw new Error(`claude: no sign-in in ${from.dir}`)
    const config = this.configFile(home)
    const body = readObject(config)
    if (Object.keys(body).length === 0 && existsSync(config) && !/^\s*(\{\s*\})?\s*$/.test(readFileSync(config, 'utf8'))) {
      throw new Error(`claude: ${config} is no JSON object, the sign-in left out rather than overwrite it`)
    }
    const target = join(home.dir, '.credentials.json')
    if (inFile) writeAtomic(target, JSON.stringify({ ...readObject(target), ...readObject(credentials) }, null, 2), 0o600)
    else rmSync(target, { force: true })
    if (item === undefined) this.keychain?.drop(keychainService(home.dir))
    else this.keychain?.move(keychainService(from.dir), keychainService(home.dir), true)
    const { oauthAccount } = readObject(this.configFile(from))
    if (oauthAccount !== undefined) writeAtomic(config, JSON.stringify({ ...body, oauthAccount }, null, 2))
  }

  async remove(home: AccountHome): Promise<void> {
    if (home.global) {
      await this.registration.save(home.key, false)
      this.registration.keys.delete(home.key)
      this.forget()
      return
    }
    rmSync(home.dir, { recursive: true, force: true, maxRetries: 3 })
    this.settings?.forget(home.key)
    this.forget()
  }

  private home(agent: string, name: string): AccountHome {
    const root = this.roots[agent]
    if (root === undefined) throw fail('request.required', { field: 'agent' })
    return { key: name, dir: join(root, name), global: false, agent }
  }

  private taken(): string[] {
    return Object.keys(this.roots).flatMap((agent) => this.folders(agent))
  }

  private folders(agent: string): string[] {
    try {
      return readdirSync(this.roots[agent]!, { withFileTypes: true })
        .filter(
          (entry) => entry.isDirectory() && !entry.name.startsWith('.') && !entry.name.endsWith(LOCK_SUFFIX) && !RESERVED.includes(entry.name),
        )
        .map((entry) => entry.name)
        .sort()
    } catch {
      return []
    }
  }
}

/** A JSON object file; an empty object for one missing, broken or holding something else. */
function readObject(file: string): Record<string, unknown> {
  try {
    return objectOf(JSON.parse(readFileSync(file, 'utf8')))
  } catch {
    return {}
  }
}

function objectOf(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

/** The trimmed key, or a refusal of one that is not a single word long enough to approve. */
export function assertApiKey(key: string, agent: string = CLAUDE): string {
  const value = key.trim()
  if (agent === COPILOT) {
    if (!API_KEY_PATTERN.test(value) || !COPILOT_TOKEN.test(value)) throw fail('account.copilotTokenInvalid', {})
    return value
  }
  if (!API_KEY_PATTERN.test(value)) throw fail(agent === CODEX ? 'account.codexKeyInvalid' : 'account.apiKeyInvalid', {})
  return value
}

/**
 * The tokens Copilot CLI takes: a fine-grained personal one (`github_pat_`) or an OAuth one of an app (`gho_`, `ghu_`);
 * a classic `ghp_` is refused by the CLI.
 */
const COPILOT_TOKEN = /^(github_pat_|gho_|ghu_)/

export type KeyProvider = 'anthropic' | 'openai' | 'openrouter' | 'github'

/**
 * Whose key an API account of the agent holds: Codex's is OpenAI's, OpenCode's Anthropic's, OpenAI's or OpenRouter's, by
 * its prefix, Copilot's GitHub's.
 */
export function keyProvider(agent: string, key: string): KeyProvider {
  if (agent === COPILOT) return 'github'
  if (agent === OPENCODE) return keyVendor(key)
  return agent === CODEX ? 'openai' : 'anthropic'
}

export function accountsRoot(env: NodeJS.ProcessEnv): string {
  return env.EVEN_KEEL_ACCOUNTS_DIR ?? join(homedir(), '.claude-accounts')
}

export function codexAccountsRoot(env: NodeJS.ProcessEnv): string {
  return env.EVEN_KEEL_CODEX_ACCOUNTS_DIR ?? join(homedir(), '.codex-accounts')
}

/** OpenCode has no folder of its own to stand for an account: every one of them is under this root. */
export function openCodeAccountsRoot(env: NodeJS.ProcessEnv): string {
  return env.EVEN_KEEL_OPENCODE_ACCOUNTS_DIR ?? join(homedir(), '.opencode-accounts')
}

/** Copilot's own `~/.copilot` is not an account here: its sign-in is the OS's, shared by every folder (BTN-215). */
export function copilotAccountsRoot(env: NodeJS.ProcessEnv): string {
  return env.EVEN_KEEL_COPILOT_ACCOUNTS_DIR ?? join(homedir(), '.copilot-accounts')
}
