import type { RepoRules } from '../agent/projectRules.js'
import type { RuleFile } from '../projects/ruleFiles.js'

/** Where a setting of a session comes from: `chain` — what Even Keel passes with `--settings` and `--permission-mode`. */
export type ToolScope = 'user' | 'project' | 'local' | 'chain'

/**
 * `codex` — a rule of Codex's own `.rules` files: `user` is the `rules/` of the project's Codex account folder,
 * `project` the `.codex/rules/` committed on the branch. Even Keel's generated file is Protection and is not listed.
 */
export type SettingKind = 'sync' | 'plugin' | 'skill' | 'permission' | 'mode' | 'codex'

export interface SettingRow {
  kind: SettingKind
  name: string
  values: Partial<Record<ToolScope, string>>
  /**
   * What a session in a task worktree gets; `null` — only `settings.local.json` sets it, and a worktree does not read
   * the main checkout's one. A project without git runs its sessions in the folder itself, which reads it (`ToolsView.plain`).
   * A Codex rule gets the strictest of its values.
   */
  session: string | null
}

/**
 * How the main checkout's `.claude/settings.json` differs from the branch's, which task worktrees get (EKR-128):
 * `ignored` — `.gitignore` keeps it off the branch, `uncommitted` — never committed, `edited` — edits not committed.
 */
export type SettingsDrift = 'ignored' | 'uncommitted' | 'edited'

/** Top-level keys of an account folder's `settings.json` that differ from the global one. */
export interface AccountDrift {
  account: string
  keys: string[]
}

export type SkillSource = 'user' | 'project' | 'plugin' | 'claudeai' | 'bundled'

export interface ReceivedSkill {
  name: string
  source: SkillSource
}

export interface ReceivedMcp {
  name: string
  tools: number
  failed: boolean
}

/** What a session actually got, read from the first lines of its transcript. */
export interface ReceivedTools {
  sessionId: string | null
  cwd: string | null
  at: string | null
  version: string | null
  mode: string | null
  skills: string[]
  listingChars: number
  tools: string[]
  mcp: ReceivedMcp[]
}

export interface ReceivedView extends Omit<ReceivedTools, 'skills'> {
  skills: ReceivedSkill[]
  /** The e-mail of the account the session ran on, when known. */
  account?: string | null
}

export interface ToolsView {
  project: string
  repo: string
  trim: boolean
  settings: SettingRow[]
  accounts: AccountDrift[]
  received: ReceivedView | null
  /** The instruction files and skills committed on the project's branch; `null` — git could not read it. */
  rules: RepoRules | null
  /** The Markdown files committed on the project's branch, the documents a standard may name (BTN-359); `null` — as above. */
  docs: string[] | null
  /** Claude Code's rules files (BTN-2183): `user` — the shared ones of `~/.claude/rules`, `project` — the branch's, as `rules`. */
  ruleFiles: { user: RuleFile[]; project: RuleFile[] | null }
  /** The `project` column is the branch's `settings.json`; this says how the main checkout's file differs from it. */
  settingsDrift?: SettingsDrift
  /**
   * A project without git (BTN-883): its sessions run in the folder itself, so `rules`, `docs` and the project's Codex
   * rules are the folder's files and `settings.local.json` reaches the sessions.
   */
  plain?: true
}
