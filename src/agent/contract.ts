import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import type { AccountHome } from '../account/homes.js'
import type { TokenEvents, TokenProcess } from '../account/login-run.js'
import type { AccountStatus } from '../account/model.js'
import type { Language } from '../language.js'
import type { SessionLimits } from '../limits/model.js'
import type { UsageAnswer } from '../limits/usage.js'
import type { StartRuleFiles } from '../projects/ruleFiles.js'
import type { AgentEntry, SessionRecord as LiveRecord } from '../sessions/agents.js'
import type { TranscriptImage } from '../sessions/entry.js'
import type { DeliveredMail } from '../sessions/mail.js'
import type { CacheWindow, Feed, FeedExtras, TranscriptSummary } from '../sessions/transcript.js'
import type { SessionRecord, TurnSpend } from '../state.js'

/**
 * The contract of an agent adapter. Even Keel runs chain sessions, reads their transcripts and signs accounts in
 * through it and never calls an agent's CLI directly; Claude Code (`src/claude/adapter.ts`) is one implementation.
 * An adapter is registered in `src/agent/adapters.ts` under its name; every account folder (`AccountHome.agent`)
 * belongs to one agent, and a session runs on the agent of its account.
 *
 * Nothing here requires a session to be a live process between turns: a session is its id and its transcript,
 * a turn may be a process of its own that `resume` starts again.
 */
export interface AgentAdapter {
  /** For the log and the page. */
  title: string
  /**
   * The CLI version Even Keel was last checked against live, as the README's "Before you run it" names it; the page warns
   * when another one is installed (BTN-249). Raised after the live run of each release (`docs/releases.md`).
   */
  checked: string
  /** The newest released version, from the source Even Keel's copy is downloaded from (BTN-569). */
  latest(): Promise<string>
  /** Sets the agent up;`env` gives the service's environment without the trackers' and CIs' credentials. */
  setup(options: AgentOptions): Agent
}

export interface AgentOptions {
  onCliFailure?: () => Promise<void> | void
  onCliProgress?: () => void
  /** Read at each call: `.env` changes on the fly. */
  env: () => NodeJS.ProcessEnv
  /** How long one call of the agent's CLI may take. */
  timeoutMs: number
  /** The service's state folder: a call that needs a working folder but belongs to no project runs there; `cli/<agent>` keeps the agent's own CLI copies. */
  workDir: string
  /** Read at each call: whether sessions run on Even Keel's own copy of `checked` (the `cli` setting) rather than the installed CLI. */
  checkedCli: () => boolean
  /**
   * Optional. Read at each call, with `checkedCli`: whether that copy is Even Keel's copy of the newest release
   * (`cli: latest`, BTN-1539) instead of `checked`'s. Without it the copy is always the checked one.
   */
  latestCli?: () => boolean
  /** Optional. The version Even Keel's own copy is of, `checked` by default; the CLI check runs a candidate this way (`scripts/cli-check.ts`). */
  version?: string
  log: (line: string) => void
  /** The CLI the agent runs changed: its own copy finished downloading. */
  onCliChange: () => void
  /**
   * Optional. Read at each launch: how the account's new sessions run, for an agent that has more than one way (Claude:
   * `sdk` or `bg`, BTN-239); `null` — the agent's default for the account.
   */
  transport?: (home: AccountHome) => string | null
  /**
   * Optional. Read at each call: whether the chain runs unattended, for an agent that can ask the user to approve a
   * tool call (Claude through the SDK, BTN-303); without it nobody approves one.
   */
  unattended?: () => boolean
  /** Optional. Read at each call: the language the page speaks, for what an agent asks the user itself. */
  language?: () => Language
  /**
   * Optional. A session of the account reported its limits windows between the `/usage` polls (Claude through the
   * SDK, BTN-290; Codex from its rollout, BTN-1320). `at` — when the session learnt them, now by default: a rollout
   * read late tells windows older than the read.
   */
  onLimits?: (account: string, limits: SessionLimits, at?: string) => void
  /**
   * Optional. Awaited before a short CLI call that may renew the folder's sign-in (Claude, EKR-245): a moment for a
   * network that comes and goes. `false` — not now, the call fails; never for a `hurried` one, which the chain waits on.
   */
  settle?: (hurried: boolean) => Promise<boolean>
  /**
   * Optional. Read at each `usage`: whether Claude's limit resets may be asked for under Claude Code's name (the
   * `claudeResets` setting, BTN-2386); without it they are not.
   */
  claudeResets?: () => boolean
}

/** What a session is started or resumed with. */
export interface SessionStart {
  /** The folder to record as trusted, where the agent requires folder trust: the project's checkout, or the CLI check's own. */
  trustedRepo?: string
  /** The task id, or the name of a fix session; the session is found by it once started. */
  name: string
  /**
   * Optional. The agent titles the session itself, a project chat's (BTN-1772): Claude's `--bg` session starts without
   * `-n` and is found by its job, its chat by the machine's `ChatSessions`.
   */
  autoTitle?: boolean
  /**
   * Optional. `taskMark` of the session's project and `name`, set by the service on every launch and resume: OpenCode
   * and Copilot put it into their turn's environment as `TASK_MARK`, for the cleanup after Done (BTN-1389).
   */
  mark?: string
  cwd: string
  prompt: string
  /** The model as it goes to the agent's CLI (`runChoice`); `null` — the agent's configured default. */
  model: string | null
  /**
   * Optional. The effort of the task's run (`TaskRuns`), one of `EFFORTS` of this agent: passed on every launch and
   * resume, like the model. Absent — the agent's own default.
   */
  effort?: string
  /** Optional. Claude's `--settings` JSON for chain sessions (`src/tools/panel.ts`). */
  settings?: string
  /** Optional. Run without the agent's own sandbox and approvals (the global `execution` of the agent is `bypass`). */
  bypassSandbox?: boolean
  /** Native deny rules resolved from the current shared and project Protection settings. */
  protection?: import('../sessions/protection.js').Protection
  /** Optional. The project's main branch, for the Protection rules that forbid force-pushing or deleting it by a refspec. */
  mainBranch?: string
  /**
   * Optional. The MCP servers of the project's packages, all behind Even Keel's gateway (`src/packages/`): the session
   * gets these and no other. `undefined` — the agent's own configuration decides.
   */
  mcp?: SessionMcp[]
  /**
   * Optional. The servers of the installed packages that are off: a Claude `--bg` session is started with them too, empty
   * until their package is turned on (`declaredServers`, BTN-2319). No other agent needs them.
   */
  spare?: SessionMcp[]
  /**
   * Optional. Variables the session's commands get on top of the agent's own environment, on every launch and resume:
   * `ek-secret`'s launch key and path (`runKeyEnv`, BTN-2077). Claude's `--bg` session takes them through `--settings`,
   * its daemon's environment being frozen.
   */
  env?: Record<string, string>
  /**
   * Optional. The rules files (`.claude/rules`) with their switches, for an agent that does not load them itself: those
   * without masks go with every launch and resume (BTN-2185). Claude's are in `settings`.
   */
  ruleFiles?: StartRuleFiles
  /** Optional. The project's plugin packages, for an agent that reads Claude Code plugins. */
  plugins?: SessionPlugin[]
  /**
   * Optional. The agent's own memory stays out of the session, neither read nor written: the CLI check, whose transcript
   * is saved as a sample (BTN-724). Codex reads it; Claude's is off by the check's environment and `--settings`.
   */
  noMemory?: boolean
  /**
   * Optional. Codex and OpenCode: the context window of a new chain session in tokens, the `window` of
   * its launch profile (OpenCode's is capped by the model's own), kept by the session for its later turns. Claude's
   * window goes in `settings`; Copilot's CLI takes none.
   */
  contextWindow?: number
  /**
   * Optional. A project without git, whose folder is not its repository: Codex needs a flag to run there, and every
   * agent but Claude takes the ban on git from it (`protectionRules`); Claude's is in `settings`.
   */
  outsideRepo?: boolean
}

/** `Agent.models`' answer. */
export interface ModelList {
  models: string[]
  /** Models the agent runs but does not offer, such as Codex's hidden ones: a complete list does not refuse them. */
  unlisted?: string[]
  /** Whether the agent runs on nothing else; a list of aliases leaves full model ids out, so it is not. */
  complete: boolean
}

/** A turn of its own (`Agent.write`): it keeps no session, gets no MCP server or skill, and its tools only read. */
export interface OneTurn {
  cwd: string
  prompt: string
  /** As `SessionStart.model`. */
  model: string | null
  timeoutMs: number
  /**
   * Given, it is called with the provider's organization the turn's answers named, a failed turn's too (BTN-2679). Only
   * Claude tells it; no call — unknown.
   */
  organization?: (id: string) => void
}

/** The answer of `Agent.write` and what its turn cost. */
export interface OneTurnAnswer {
  text: string
  spend: TurnSpend
}

/** A server of the gateway: the session reaches it at `url` with no credentials of its own. */
export interface SessionMcp {
  name: string
  /** The plugin it comes with: Claude Code names its tools after the plugin, and the plugin's hooks match them so. */
  plugin: string | null
  url: string
  /**
   * Optional. The server entry's own `timeout` (ms), for a call held long, as the secrets server holds one (BTN-2154):
   * Claude Code, Copilot and OpenCode take it in the entry, Codex as `tool_timeout_sec`. Absent — the agent's default.
   */
  timeout?: number
}

/** A plugin package's install: its copy, and the marketplace of that copy alone for an agent that installs from one. */
export interface SessionPlugin {
  /** The package it comes from, as the page names it: `agent-bridge@even-keel`. */
  package: string
  /** The plugin's folder. */
  dir: string
  /** The plugin's own name. */
  name: string
  /** The marketplace of this install alone, `ek-<install>`: the plugin is `<name>@<marketplace>` to an agent. */
  marketplace: string
  /** Its `.claude-plugin/marketplace.json`, the plugin's folder beside `.claude-plugin`. */
  marketplaceFile: string
  /** The plugin's own MCP servers: the session reaches them through the gateway, never as the plugin starts them. */
  servers: string[]
}

/**
 * The name a gateway server goes under: a plugin's keeps the one Claude Code gives a plugin's own, so its tools are
 * `mcp__plugin_<plugin>_<server>__*` in every agent, as the plugin's hooks and the permission rules name them.
 */
export function gatewayName(server: SessionMcp): string {
  return server.plugin === null ? server.name : `plugin_${server.plugin}_${server.name}`
}

/** What a live session is to work with from now on (`Agent.change`). */
export interface SetChange {
  /** Every server it is to have. */
  mcp: readonly SessionMcp[]
  /** Those it had and is to lose. */
  gone: readonly SessionMcp[]
  /** Plugins it has not loaded yet; one turned off stays until its process ends. */
  plugins: readonly SessionPlugin[]
}

/** A session as the agent knows it: the id of its job or process and the id of its conversation. */
export interface SessionHandle {
  agentId: string
  sessionId: string
}

/** A session's transcript read as it grows. */
export interface SessionTail {
  /** The transcript file, once found. */
  readonly path: string | undefined
  /** The session's entry changed (a resume may move it). */
  follow(agent: AgentEntry): void
  /** Reads what was appended since the last read. */
  read(): Promise<void>
  /** Stage, current action, context fill, the question it waits on, the API error and the rest the page and the chain read. */
  summary(): TranscriptSummary
  /** The output read so far and when it was last written, where the file also holds rows that are not output; absent — every write of the file counts. */
  written?(): { size: number; at: number }
}

export interface Agent {
  cli?: ReturnType<typeof import('./copy.js').cliCopy>
  updateMarketplace?(home: AccountHome, marketplace: string, timeoutMs: number): Promise<void>
  addMarketplace?(home: AccountHome, dir: string, timeoutMs: number): Promise<void>
  /** The permission mode chain sessions run in, as the tools panel shows it. */
  readonly mode: string
  /** The environment the agent's commands run in for an account: the base plus what points the agent at the folder. */
  env(home: AccountHome): NodeJS.ProcessEnv
  /** The environment of a project's setup and check commands on the account where it differs from `env` (`accountEnv`). */
  commandEnv?(home: AccountHome): NodeJS.ProcessEnv

  /** Starts a session and returns its id once the agent shows it. */
  launch(home: AccountHome, start: SessionStart): Promise<string>
  /**
   * Goes on in a session with a new prompt and returns the id it came up under (it may be new). The chain resumes after
   * a limit, delivers the user's answer and goes on after a checkpoint this way; a handoff is a `launch` in the same place.
   */
  resume(home: AccountHome, session: SessionHandle, start: SessionStart): Promise<string>
  /**
   * Optional. Goes on in a live session with `start.prompt` without stopping it: the answer to its pending question, or
   * its next message. `null` — it cannot, and the caller stops the session and resumes it.
   */
  reply?(home: AccountHome, session: SessionHandle, start: SessionStart): Promise<string | null>
  /**
   * Optional. Puts `prompt` into a live session that ended its turn as its user's own typed prompt, with no stop and no
   * resume (a Claude `--bg` session through its daemon, BTN-1824). `false` — it cannot; the caller goes another way.
   */
  typeIn?(home: AccountHome, session: SessionHandle, prompt: string): Promise<boolean>
  /**
   * Optional. Changes the packages of a live session, mid-turn too, with no stop and no word to it (BTN-2319). `errors` —
   * the servers that did not connect, by `gatewayName`; `null` — the session is not live here or cannot change so.
   */
  change?(home: AccountHome, session: SessionHandle, change: SetChange): Promise<{ errors: Record<string, string> } | null>
  /** Stops a session, mid-turn too, and waits until it is gone; a session already gone is left alone. */
  stop(home: AccountHome, session: SessionHandle): Promise<void>
  /**
   * Optional. Takes back the chain's own `stop` before a `resume` that then failed (EKR-188): the session shows as it was
   * before the stop and takes the next reply. Only an agent whose stopped session is just a mark in its record (Codex,
   * OpenCode, Copilot): the session rests again, cut off when the stop ended its turn.
   */
  unstop?(home: AccountHome, session: SessionHandle): Promise<void>
  /** The account's sessions the agent knows, live and finished, each with `account` set to the folder's key. */
  sessions(home: AccountHome): Promise<AgentEntry[]>
  /** Follows a session's transcript in the account's folder. */
  tail(home: AccountHome, agent: AgentEntry): SessionTail
  /** A finished or live session's transcript in brief; `undefined` — the folder has no such session. */
  record(home: AccountHome, sessionId: string): Promise<Omit<SessionRecord, 'agent'> | undefined>
  /**
   * Every line of the session's transcript from line `after` on, and its last turn; `undefined` — the folder has no such
   * session. `mail` — the chat's messages hooks delivered, for an agent whose transcript may not hold them (Copilot).
   * `extras` — the logbook's read (BTN-1879): calls' outputs and subagents' feeds, where the agent keeps them.
   */
  feed(home: AccountHome, sessionId: string, after: number, mail?: DeliveredMail[], extras?: FeedExtras): Promise<Feed | undefined>
  /** Optional. The file `feed` reads, watched while a chat window reads it; without it the window only polls. */
  feedFile?(home: AccountHome, sessionId: string): Promise<string | undefined>
  /** The ids of every session whose transcript the folder holds: those sessions ran on its account. */
  transcripts(home: AccountHome): Promise<string[]>

  authStatus(home: AccountHome): Promise<AccountStatus>
  /**
   * Starts the sign-in; the page shows its output and passes the code the user types to its stdin. `method` — which of
   * the agent's ways to sign in, for an agent that has several (OpenCode: `chatgpt`, `copilot`). `onLocalLink` — a link the
   * CLI wanted to open in a browser itself, one that ends the sign-in without a code on this computer only (Claude's
   * `localhost` callback, BTN-1292); an agent without one never calls it.
   */
  login(home: AccountHome, method?: string, onLocalLink?: (url: string) => void): ChildProcessWithoutNullStreams
  /**
   * Optional. A long token the agent's CLI issues, driven by Even Keel (BTN-2562): the link and the code as a sign-in's,
   * the token to `events` alone. Absent — the CLI has no such command, or nothing here can drive it.
   */
  issueToken?(home: AccountHome, events: TokenEvents, onLocalLink?: (url: string) => void): TokenProcess
  /**
   * Optional. The way the folder's own sign-in was made, for an agent with several (`SIGN_INS`): a sign-in again goes
   * the same one. `undefined` — none or several, so the caller has to say which.
   */
  signInMethod?(home: AccountHome): string | undefined
  /**
   * Optional. The command that signs the folder in from a terminal of this machine, for a sign-in `login` cannot finish
   * without one (Copilot's plaintext fallback, EKR-73); the page shows it instead of its sign-in button.
   */
  terminalLogin?(home: AccountHome): string | undefined
  logout(home: AccountHome): Promise<void>
  /**
   * Optional. Takes back the sign-in the last `login` made in the folder, the one before it in use again, for an agent
   * whose sign-ins are not files Even Keel could put back (OpenCode 2). `false` — this folder's are.
   */
  undoLogin?(home: AccountHome): Promise<boolean>
  /**
   * Optional. A new API key through the agent's CLI, for an agent that keeps keys where Even Keel does not write (OpenCode
   * 2's database). `false` — the folder keeps its key in a file, and `AccountHomes.replaceApiKey` writes it.
   */
  replaceKey?(home: AccountHome, key: string): Promise<boolean>
  /** Optional. Whether the agent's CLI is found; without it, it is taken as there. */
  installed?(): boolean
  /** Optional. What the CLI's `--version` prints; without it the installed version is not compared with `checked`. */
  version?(): Promise<string>
  /**
   * Optional. The CLI on the machine, whichever one sessions run on: `installed` and `version` above follow Even Keel's
   * copy once it is chosen and downloaded, this does not. The page's "Yours, X" is its version (BTN-622).
   */
  system?: { installed(): boolean; version(): Promise<string> }

  /** Optional. Picture `index` of the result of call `tool`, for the image lines of `feed`; without it the page shows none. */
  image?(home: AccountHome, sessionId: string, tool: string, index: number): Promise<TranscriptImage | undefined>
  /** Optional. The account's usage limits; without it the account shows none and the chain waits a limit out by the transcript. */
  usage?(home: AccountHome, at: string): Promise<UsageAnswer>
  /**
   * Optional. `usage` cannot read the account's limits, as its folder tells without the network (OpenCode's free models
   * have a limit of their own that nothing reads): a chain does not wait for its first poll and meets the limit as a
   * session's refusal. Without it every polled account is waited for.
   */
  limitsHidden?(home: AccountHome): boolean
  /**
   * Optional. `usage` answers for an account signed in by a key too (Copilot's token reads its monthly allowance), and a
   * credit stop of such an account waits for its reset; without it a key account is not polled and shows its spend.
   */
  keyUsage?: boolean
  /**
   * Optional. The context window a session of the account gets on `model` with the chain's `settings`, asked of the
   * agent itself; `null` — it did not say. Without it the window is the transcript's, else the setting's (BTN-187).
   */
  contextWindow?(home: AccountHome, model: string, settings?: string): Promise<number | null>
  /**
   * Optional. The context a session of the account on `model` compacts at with no window set, where that depends on the
   * model; `null` — it did not say. A session with a window has it in `AgentEntry.compactAt`.
   */
  compactionPoint?(home: AccountHome, sessionId: string, model: string): Promise<number | null>
  /**
   * Optional. The models a session of the account may run on, as `SessionStart.model` takes them: the page offers them
   * in the model fields, and a model outside a `complete` list is refused before a launch (BTN-336).
   */
  models?(home: AccountHome): Promise<ModelList>
  /** Optional, with `contextWindow`: what its answer depends on besides the model, such as the CLI and the account's settings. */
  windowStamp?(home: AccountHome): Promise<string>
  /** Optional. Stops the account's daemon so that its sessions read the shared configuration anew. */
  stopDaemon?(home: AccountHome): Promise<void>
  /** Optional. The version sessions run on while they run on one of Even Keel's own copies (BTN-250, BTN-1539); `null` — they don't. */
  pinned?(): string | null
  /**
   * Optional. The version of the account's daemon, `null` — none runs. A session runs on its daemon's version, not on
   * the client's that started it, so a daemon on another version than `pinned` is restarted once it is free.
   */
  daemonVersion?(home: AccountHome): Promise<string | null>
  /** Optional. The live sessions' own records, for the apps panel (which account an editor's chats run on). */
  liveRecords?(home: AccountHome): Promise<LiveRecord[]>
  /** Optional. Runs a turn of its own and returns the answer's text and cost; Even Keel writes changelog drafts with it (`src/changelog/`). */
  write?(home: AccountHome, turn: OneTurn): Promise<OneTurnAnswer>
  /**
   * Optional. The agent's turns on this machine, for a move of its CLI there (OpenCode 2, BTN-2730): `hold` lets no
   * new one start till the function it gives is called, `busy` — one is under way.
   */
  turns?: { hold(): () => void; busy(): Promise<boolean> }
  /**
   * Optional. The keep-warm ping (BTN-437): `start.prompt` goes to a fork of the session that writes no transcript and
   * changes nothing, run with the session's own options and `start.model`, and the answer is what its one call read
   * from the prompt cache and wrote. The session itself is not touched. Without it the agent's sessions are not kept warm.
   */
  warm?(home: AccountHome, session: SessionHandle, start: SessionStart): Promise<TurnSpend>
  /**
   * Optional. `warm` was probed on a session whose turn waits on a tool call's result (EKR-142): the fork resumes it
   * and reads its cache, so keep-warm pings it mid-turn too. Without it such a session waits for its turn to end.
   */
  warmsOnTool?: boolean
  /**
   * Optional. How long after a session's last reply the chain takes its prompt cache for warm and resumes it rather
   * than hands it over, by the cache its transcript last wrote and whether the account is signed in by a key
   * (`docs/sessions/cache.md`, "Every agent's cache"). Without it `WARM_CACHE_MS`, an hour's cache.
   */
  warmMs?(cache: CacheWindow | null, apiKey: boolean): number
  /** Optional. Remote Control: whether the account starts sessions with it, and the bridge of a live session. */
  remote?: RemoteControl
}

export interface RemoteControl {
  enabled(home: AccountHome): Promise<boolean>
  bridge(home: AccountHome, agent: AgentEntry): Promise<string | null>
}
