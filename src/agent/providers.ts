import { CLAUDE } from '../claude/name.js'
import { CODEX } from '../codex/name.js'
import { COPILOT } from '../copilot/name.js'
import { OPENCODE } from '../opencode/name.js'

/**
 * The providers a session may run on, by the agents' names in `src/agent/adapters.ts`: the keys of `provider`, `models`,
 * `accounts` and `execution` in the config and the provider of a task's run. A page-safe list, without the adapters.
 */
export const PROVIDERS: readonly string[] = [CLAUDE, CODEX, OPENCODE, COPILOT]
/** The providers Even Keel keeps a copy of the checked CLI for, the keys of `cli`: every one since BTN-347. */
export const PINNED_PROVIDERS: readonly string[] = [CLAUDE, CODEX, OPENCODE, COPILOT]
export const DEFAULT_PROVIDER = CLAUDE

export function isProvider(name: string): boolean {
  return PROVIDERS.includes(name)
}

/**
 * The ways to sign in by agent, for an agent with several (`Agent.login`'s `method`); an agent not listed has one.
 * `NO_SIGN_IN` makes a folder with no sign-in at all: OpenCode's own free models need none, and a Copilot folder without
 * a token runs on the CLI's own sign-in of the machine (a token is added as a key).
 */
export const SIGN_INS: Readonly<Record<string, readonly string[]>> = { [OPENCODE]: ['chatgpt', 'copilot', 'none'], [COPILOT]: ['none'] }
export const NO_SIGN_IN = 'none'

/**
 * The way of `SIGN_INS` an OpenCode folder signed in by, told by the providers of its `auth.json`, for its sign-in again
 * to take the same one (BTN-2560). `undefined` — a key, no sign-in or both providers: the person picks.
 */
export function openCodeWayOf(status: { authMethod: string | null; subscriptionType: string | null } | null): 'chatgpt' | 'copilot' | undefined {
  if (status?.authMethod !== 'oauth') return undefined
  const held = (status.subscriptionType ?? '').split(', ')
  const chatgpt = held.includes('openai')
  if (chatgpt === held.includes('github-copilot')) return undefined
  return chatgpt ? 'chatgpt' : 'copilot'
}

/**
 * The modes of `execution` by provider, the default first; a provider not listed has none. Claude Code's is how its
 * sessions run (BTN-353, `transportOf`): `auto` by the account's kind, or `claude --bg` or the Agent SDK for every one.
 */
export const EXECUTION_MODES: Readonly<Record<string, readonly string[]>> = { [CLAUDE]: ['auto', 'bg', 'sdk'], [CODEX]: ['sandbox', 'bypass'] }

/**
 * OpenCode's `--variant` and Copilot's `--reasoning-effort` (BTN-1071): the levels of the whole CLI, while the ones a
 * model has are only the CLI's own knowledge (OpenCode's `variants` of a model, `opencode models --verbose`). A level
 * the model lacks is the CLI's to handle.
 */
const MODEL_EFFORTS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']

/**
 * The effort levels a task's run may name by provider (BTN-983), lowest first, as the CLI takes them: Claude Code's
 * `--effort`, Codex's `model_reasoning_effort`, OpenCode's and Copilot's `MODEL_EFFORTS`. A provider not listed takes
 * none: the card has no field for it and its sessions get no flag.
 */
export const EFFORTS: Readonly<Record<string, readonly string[]>> = {
  [CLAUDE]: ['low', 'medium', 'high', 'xhigh', 'max'],
  [CODEX]: ['minimal', 'low', 'medium', 'high', 'xhigh'],
  [OPENCODE]: MODEL_EFFORTS,
  [COPILOT]: MODEL_EFFORTS,
}

/**
 * Which CLI a provider's sessions run on (`cli`, BTN-250), the default first: `system` — the one installed on the
 * machine, on whatever version it updated to, `checked` — Even Keel's own copy of the version it was last checked
 * against, roughly 80–340 MB to download, depending on the provider and platform. The default was `checked` until
 * BTN-603; installs from before keep it written. `latest` — Even Keel's own copy of the newest release, kept up to date
 * by itself (BTN-1539), for a machine where a person cannot install the CLI: the page offers it only there.
 */
export const CLI_SOURCES: readonly string[] = ['system', 'checked', 'latest']

/** The execution modes that run only on the checked CLI, by provider (BTN-610): the Agent SDK is bound to its version. */
const CHECKED_ONLY: Readonly<Record<string, readonly string[]>> = { [CLAUDE]: ['sdk'] }

/** Whether the provider's execution mode needs `cli.<provider>: checked`: the page locks the choice, the config refuses `system`. */
export function needsCheckedCli(provider: string, mode: string | undefined): boolean {
  return mode !== undefined && CHECKED_ONLY[provider]?.includes(mode) === true
}

