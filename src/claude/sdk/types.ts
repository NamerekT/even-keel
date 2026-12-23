import type { Readable, Writable } from 'node:stream'
import type { PictureType } from '../../sessions/pictures.js'
import type { WarmResult } from '../cli.js'

/**
 * The part of `@anthropic-ai/claude-agent-sdk` (0.3.306) Even Keel uses. The package is not a dependency: its licence
 * is Anthropic's, so Even Keel downloads it next to the checked CLI (`release.ts`) and imports it from there, typed by
 * this file instead of its own `sdk.d.ts`.
 */
export interface SdkModule {
  query(params: { prompt: AsyncIterable<SdkUserMessage> | string; options: SdkOptions }): SdkQuery
}

export interface SdkUserMessage {
  type: 'user'
  message: { role: 'user'; content: SdkContent }
  parent_tool_use_id: null
}

/** A message's content: its text, or blocks with pictures before the text (`pictureContent`). */
export type SdkContent = string | SdkContentBlock[]

export type SdkContentBlock =
  | { type: 'text'; text: string }
  | { type: 'image'; source: { type: 'base64'; media_type: PictureType; data: string } }

export type SdkPermission =
  | { behavior: 'allow'; updatedInput?: Record<string, unknown> }
  | { behavior: 'deny'; message: string }

export type SdkCanUseTool = (
  toolName: string,
  input: Record<string, unknown>,
  options: { signal: AbortSignal; toolUseID?: string },
) => Promise<SdkPermission>

export interface SdkSpawnOptions {
  command: string
  args: string[]
  cwd?: string
  env: Record<string, string | undefined>
  signal: AbortSignal
}

export interface SdkSpawnedProcess {
  stdin: Writable
  stdout: Readable
  readonly killed: boolean
  readonly exitCode: number | null
  kill(signal: NodeJS.Signals): boolean
  on(event: 'exit', listener: (code: number | null, signal: NodeJS.Signals | null) => void): void
  on(event: 'error', listener: (error: Error) => void): void
  once(event: 'exit', listener: (code: number | null, signal: NodeJS.Signals | null) => void): void
  once(event: 'error', listener: (error: Error) => void): void
  off(event: 'exit', listener: (code: number | null, signal: NodeJS.Signals | null) => void): void
  off(event: 'error', listener: (error: Error) => void): void
}

export interface SdkOptions {
  cwd: string
  env: Record<string, string | undefined>
  pathToClaudeCodeExecutable: string
  /** `dontAsk` — the keep-warm fork's (BTN-437): what is not allowed already is refused. */
  permissionMode: 'auto' | 'dontAsk'
  model?: string
  /** Flags handed to the CLI as they are: `{ effort: 'high' }` is `--effort high`. */
  extraArgs?: Record<string, string | null>
  title?: string
  sessionId?: string
  resume?: string
  /** With `resume`: a new session id instead of going on in the session. */
  forkSession?: boolean
  /** `false` — no transcript is written. */
  persistSession?: boolean
  maxTurns?: number
  /** Omitted, the SDK starts the CLI with an empty system prompt, not Claude Code's own. */
  systemPrompt?: { type: 'preset'; preset: 'claude_code'; append?: string }
  /** The CLI's `--settings`: a JSON text. */
  settings?: string
  /** How `settings` reach the CLI (an SDK without the option ignores it): `argv` — `--settings`; `initialize` — the initialize request over stdin. */
  settingsDelivery?: 'argv' | 'initialize'
  mcpServers?: Record<string, { type: 'http'; url: string; timeout?: number }>
  /**
   * How `mcpServers` reach the CLI (an SDK without the option ignores it): `argv` — `--mcp-config`;
   * `initialize` — the initialize request over stdin, the SDK's default by 0.3.335, read by the CLI from 2.1.326 on.
   */
  mcpServersDelivery?: 'argv' | 'initialize'
  strictMcpConfig?: boolean
  plugins?: { type: 'local'; path: string }[]
  canUseTool: SdkCanUseTool
  /** Absent — the SDK spawns the CLI itself, as for the keep-warm fork. */
  spawnClaudeCodeProcess?: (options: SdkSpawnOptions) => SdkSpawnedProcess
}

/** A message of the session's stream: only the fields Even Keel reads. */
export interface SdkMessage extends WarmResult {
  type: string
  session_id?: string
  /** Of a `rate_limit_event` (`limitsOfRateLimitInfo`). */
  rate_limit_info?: unknown
}

export interface SdkInitialized {
  remote_control_available?: boolean
}

export interface SdkRemoteControl {
  session_url?: string
  bridge_session_id?: string
}

export interface SdkQuery extends AsyncIterable<SdkMessage> {
  initializationResult(): Promise<SdkInitialized>
  close(): void
  /** Not in `sdk.d.ts` (0.3.306), only in `sdk.mjs`: it may go without notice (`docs/sessions/sdk.md`). */
  enableRemoteControl?(
    enabled: boolean,
    name?: string,
    options?: { reattachSessionId?: string; keepSessionOnExit?: boolean },
  ): Promise<SdkRemoteControl>
  /**
   * Replaces the servers earlier calls added. One given in `mcpServers` at the start is disconnected, and listed in
   * `removed`, only once a call has named it (0.3.356).
   */
  setMcpServers?(servers: NonNullable<SdkOptions['mcpServers']>): Promise<{ added: string[]; removed: string[]; errors: Record<string, string> }>
  /** `addPlugins` are loaded as if given at the start; those loaded already stay. */
  reloadPlugins?(options: { addPlugins: NonNullable<SdkOptions['plugins']> }): Promise<unknown>
}
