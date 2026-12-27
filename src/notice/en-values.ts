import type { SpentWindow } from '../changelog/limit.js'
import type { CiKind } from '../ci/model.js'
import type { UpdateBlock } from '../updates/model.js'

/** A path as the page shows it, written from the project's folder where it lies there; `full` is then the whole one, for a tip and the log (`shownUnder`). */
export type ShownPath = { path: string; full?: string }
export type ClaudeRecovery = { binary: string; configDir: string | null }

export const FORGES: Record<CiKind, string> = { github: 'GitHub', forgejo: 'Forgejo', gitlab: 'GitLab' }
/** Whose key an API account holds, by `keyProvider`. */
export const PROVIDER_NAMES: Record<string, string> = { anthropic: 'Anthropic', openai: 'OpenAI', openrouter: 'OpenRouter', github: 'GitHub' }
/** The agents of the account folders by their registry name, as their adapters' `title`. */
export const AGENT_NAMES: Record<string, string> = { claude: 'Claude Code', codex: 'Codex', opencode: 'OpenCode', copilot: 'GitHub Copilot', demo: 'Demo' }
/** The limit windows of an account as a message names them. */
export const SPENT_WINDOWS: Record<SpentWindow, string> = { fiveHour: '5-hour', sevenDay: 'weekly', month: 'monthly' }

export type GitStep = 'excludeFile' | 'addWorktree' | 'listRemotes' | 'listWorktrees' | 'listBranches' | 'readStatus' | 'countCommits' | 'addSlot' | 'clean' | 'switch' | 'commit'

/** What a session's browser asks a person's yes for (`ConsentCard.kind`). */
export type ConsentKind = 'open' | 'press' | 'send' | 'secret' | 'file'
/** How a card ended: the person's answer, `own` — the site became the project's own, `off` — the settings no longer ask. */
export type ConsentTold = 'once' | 'project' | 'deny' | 'own' | 'off'
/** What the act of a consent is about, as `eventLog.consent` and `eventLog.consentAnswered` tell it. */
export interface ConsentAct {
  kind: ConsentKind
  site: string
  label?: string
  secret?: string
  files?: string[]
}
export const consentAct = (p: ConsentAct): string =>
  p.kind === 'file' ? `give ${list(p.files ?? [])} to ${p.site}` : p.kind === 'secret' ? `type the secret ${p.secret} on ${p.site}` : p.kind === 'open' ? `open ${p.site}` : p.kind === 'send' ? `send data to ${p.site}` : p.label === undefined ? `press a button on ${p.site}` : `press “${p.label}” on ${p.site}`

const NPM_OFFLINE = new Set(['ECONNREFUSED', 'ECONNRESET', 'ENOTFOUND', 'EAI_AGAIN', 'ETIMEDOUT', 'ENETUNREACH', 'EHOSTUNREACH'])
const NPM_NOT_FOUND = new Set(['E404', 'ETARGET'])
/** What an npm error code means for a person: the registry not reached, no such package or version, or something else. */
export const npmTrouble = (code: string): 'offline' | 'notFound' | 'other' => (NPM_OFFLINE.has(code) ? 'offline' : NPM_NOT_FOUND.has(code) ? 'notFound' : 'other')

export const list = (items: string[]) => items.join(', ')
/** The service's user and home in brackets, when known (`cloudErrorNotice`). */
export const whose = (p: { user: string; home: string }) => (p.user === '' ? '' : ` (${p.user}, ${p.home})`)
/** Bytes as whole megabytes, at least one decimal for less than ten. */
export const megabytes = (bytes: number) => {
  const value = bytes / 1024 / 1024
  return value >= 10 ? String(Math.round(value)) : String(Math.round(value * 10) / 10)
}
/** Bytes in whole kilobytes under a megabyte, in megabytes from it; the units are the caller's language. */
export const sizeShown = (bytes: number, units: { kb: string; mb: string }) =>
  bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} ${units.kb}` : `${megabytes(bytes)} ${units.mb}`
/** How many models of the accounts `profile.noModel`, `profile.modelUnlisted` and the log of a refused launch name; the rest are counted. */
export const MODELS_NAMED = 8

/** The short fields of a built-in tracker's task an edit checks one by one (`FieldEdit` of `src/builtin/store.ts`). */
export type BuiltinField = 'title' | 'status' | 'priority' | 'milestone' | 'component' | 'parent' | 'description'
export const BUILTIN_FIELDS: Record<BuiltinField, string> = {
  title: 'title',
  status: 'status',
  priority: 'priority',
  milestone: 'milestone',
  component: 'component',
  parent: 'parent task',
  description: 'description',
}

/** Where a status move is set (BTN-554): its notices lead to that setting. */
export type MoveLevel = 'profile' | 'source'
export type MoveWhen = 'start' | 'review'

/** The status move settings as the page labels them. */
export const MOVE_LABELS: Record<MoveWhen | 'done', string> = { start: '“On task start”', review: '“On pull request”', done: '“On task completion”' }

export const GIT_STEPS: Record<GitStep, (subject: string) => string> = {
  excludeFile: () => 'find the exclude file of',
  addWorktree: (task) => `add the worktree of ${task} to`,
  listRemotes: () => 'list the remotes of',
  listWorktrees: () => 'list the worktrees of',
  listBranches: () => 'list the branches of',
  readStatus: () => 'read the status of',
  countCommits: (main) => `count the commits beyond ${main} in`,
  addSlot: () => 'add the slot to',
  clean: () => 'clean',
  switch: (branch) => `switch to ${branch} in`,
  commit: () => 'commit the changes of',
}

export const UPDATE_BLOCKS: Record<UpdateBlock | 'storage', string> = {
  container: 'To update the container, run docker compose pull && docker compose up -d on the host in the folder with compose.yaml; with an own Dockerfile over our image, docker compose build --pull && docker compose up -d.',
  service: 'Even Keel does not run as a service here, so nothing could restart it',
  git: 'the folder of Even Keel is not a git checkout',
  dirty: 'the checkout has uncommitted changes',
  tag: 'the checkout is not on the release tag of the installed version',
  global: 'the npm package is not a global install (npm install --global)',
  checking: 'the checkout is still being read; try again in a moment',
  storage: 'the previous version cannot read the storage this one migrated',
}

