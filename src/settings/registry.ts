import { CLI_SOURCES, EXECUTION_MODES, DEFAULT_PROVIDER, isProvider, PINNED_PROVIDERS, PROVIDERS } from '../agent/providers.js'
import { badgeSettingsOf } from '../badge/settings.js'
import { DEFAULT_RISKY } from '../browser/risky.js'
import { siteEntry } from '../browser/sites.js'
import { statusMovesOf } from '../chain/moves.js'
import { DEFAULT_QUIET } from '../chain/quiet.js'
import { dictationFixesOf } from '../dictation/clean.js'
import { MAX_OWN_WORDS, MAX_WORD } from '../dictation/words.js'
import { DEFAULT_RULES, type ChainRules } from '../chain/rules.js'
import { changelogPath, DEFAULT_CHANGELOG } from '../changelog/file.js'
import { CI_KINDS, type CiKind, type RemoteProfiles } from '../ci/model.js'
import type { EvenKeelConfig } from '../config.js'
import { pageHostOf } from '../guard.js'
import { isLanguage, LANGUAGES } from '../language.js'
import { hubUrlOf, MACHINES_PORT } from '../link/address.js'
import { NOTICE_KINDS, PROJECT_KINDS, RETIRED_NOTICE_KINDS } from '../notice/kinds.js'
import { fail } from '../notice/notice.js'
import { DEFAULT_NOTIFY } from '../notify/model.js'
import { notifySettingsOf } from '../notify/settings.js'
import { projectColorOf } from '../projects/colors.js'
import { ruleOfKey, ruleSwitchesOf } from '../projects/ruleFiles.js'
import { DEFAULT_PRIORITY } from '../projects/order.js'
import { standardsOf } from '../projects/standards.js'
import { DEFAULT_REPORTS } from '../reports/model.js'
import { reportSettingsOf } from '../reports/settings.js'
import { ATTACHMENT_LIMIT_MB, MAX_ATTACHMENT_LIMIT_MB } from '../builtin/model.js'
import { MAX_KEEP_WARM_HOURS } from '../sessions/keepwarm.js'
import { DEFAULT_BACKUP, MAX_BACKUP_KEEP } from '../storage/backup-model.js'
import { profilesOf } from '../sessions/profiles.js'
import { DEFAULT_PROTECTION, PROTECTION_GROUPS } from '../sessions/protection.js'
import { placeholderIn } from '../sessions/prompt.js'
import { PASSABLE_STEPS } from '../setup.js'
import type { CheckpointShares, OwnKey } from '../state.js'
import { DEFAULT_SHARES } from '../stats/checkpoint.js'
import { DEFAULT_LEAK_NORMS, isLeakNorm, LEAK_NORM_KEYS, LEAK_NORM_LIMITS, type LeakNormKey } from '../stats/leaks.js'
import { isTallyMode } from '../stats/mode.js'
import { DEFAULT_HIDDEN_SKILLS } from '../tools/settings.js'
import { DEFAULT_TRACKER } from '../tracker/adapters.js'
import { DEFAULT_UPDATES } from '../updates/release.js'
import { DEFAULT_ACCOUNTS, DEFAULT_CACHE_TTL, DEFAULT_CHAT_SESSIONS, DEFAULT_CI, DEFAULT_CLI, DEFAULT_COMPARE, DEFAULT_CONTEXT, DEFAULT_EXECUTION, DEFAULT_KEEP_WARM, DEFAULT_SLOT_CLEANUP } from './defaults.js'

/** `global` — Even Keel's own value, the top level of the file; `project` — a project's, its entry in `projects`. */
export type Scope = 'global' | 'project'
export type Kind = 'boolean' | 'integer' | 'number' | 'string' | 'enum' | 'list' | 'json'
export type TaskLabel = 'checkpoint'

/** Where a value is set, for the messages: the project's key (not its id) and the qualifier, `''` when the key has none. */
export interface Place {
  project: string | null
  qualifier: string
}

export interface CheckContext {
  /** The trackers the repository has adapters for. */
  trackers: string[]
}

export interface SettingDefinition {
  /** The JSON path in the file: `ci.fixTask`, `models`. */
  key: string
  kind: Kind
  scopes: readonly Scope[]
  /** A map whose entries merge across levels one by one; the qualifier is the entry's key. */
  qualifier?: 'provider' | 'notice' | 'rule'
  /** The parser of the task's labels that feeds the task level. */
  taskLabel?: TaskLabel
  /** The fields of `EvenKeelConfig` the value ends up in. */
  lands: readonly (keyof EvenKeelConfig)[]
  /** The built-in value, by qualifier for a qualified key; `undefined` when the code computes it from other settings. */
  default: unknown
  /** The value checked and normalized; `undefined` for one that says nothing, as a blank model. Throws a `config.*` notice. */
  check: (value: unknown, place: Place, context: CheckContext) => unknown
}

/** A nested object of the file: what its unknown keys are, `undefined` where they are let through. */
export interface ObjectDefinition {
  unknown?: (where: string, key: string, known: string[]) => Error
}

const json = (value: unknown) => String(JSON.stringify(value))
/** An absolute path on Windows (`D:\…`, `\\server\…`) or elsewhere (`/…`); the page reaches here too, so no `node:path`. */
const ABSOLUTE = /^(?:[A-Za-z]:[\\/]|[\\/])/
export const at = ({ project }: Place, path: string) => (project === null ? path : `${project}.${path}`)

const boolean = (path: string) => (value: unknown, place: Place) => {
  if (typeof value !== 'boolean') throw fail('config.brief', { where: at(place, path) })
  return value
}

const statuses = (key: 'active' | 'terminal') => (value: unknown, place: Place) => (value === null ? null : labels(key)(value, place))

const labels = (key: string) => (value: unknown, place: Place) => {
  if (!Array.isArray(value) || value.some((name) => typeof name !== 'string' || name.trim() === '')) throw fail('config.ruleList', { where: at(place, 'chain'), key })
  return value.map((name: string) => name.trim())
}

const providerName = (path: string) => (value: unknown, place: Place) => {
  if (!isProvider(place.qualifier)) throw fail('config.providerKey', { where: at(place, path), key: place.qualifier, known: [...PROVIDERS] })
  return nameOf(path, value, place)
}

const nameOf = (path: string, value: unknown, place: Place) => {
  if (typeof value !== 'string') throw fail('config.providerName', { where: at(place, `${path}.${place.qualifier}`) })
  return value.trim() === '' ? undefined : value.trim()
}

const language = (path: string) => (value: unknown, place: Place) => {
  if (!isLanguage(value)) throw fail('config.language', { where: at(place, path), value: json(value), known: [...LANGUAGES] })
  return value
}

const percent = (value: unknown) => {
  if (!(typeof value === 'number' && value > 0 && value <= 100)) throw fail('config.contextPercents', {})
  return value
}

const COMPARE_LIMITS = { minTasks: 10_000, minSessions: 10_000, days: 365 } as const
/** The agent-bridge hook asks the service for its threshold only from this context size on. */
const CHECKPOINT_ASK_FROM = 100_000

const compare = (key: keyof typeof COMPARE_LIMITS): SettingDefinition => ({
  key: `stats.compare.${key}`,
  kind: 'integer',
  scopes: ['global'],
  lands: ['stats'],
  default: DEFAULT_COMPARE[key],
  check: (value) => {
    const limit = COMPARE_LIMITS[key]
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > limit) throw fail('config.compareValue', { key, limit, value: String(value) })
    return value
  },
})

/** A share is checked alone here; their order, on the values a project ends up with, in `parseConfig`. */
const checkpointShare = (key: keyof CheckpointShares): SettingDefinition => ({
  key: `stats.checkpointShares.${key}`,
  kind: 'integer',
  scopes: ['global', 'project'],
  lands: ['stats', 'settings'],
  default: DEFAULT_SHARES[key],
  check: (value, place) => {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 100) {
      throw fail('config.checkpointShare', { where: at(place, `stats.checkpointShares.${key}`), value: json(value) })
    }
    return value
  },
})

/** A norm of the Leaks page (BTN-2029): set on the page's "Norms" modal, by Even Keel and by a project. */
const leakNorm = (key: LeakNormKey): SettingDefinition => ({
  key: `stats.leaks.${key}`,
  kind: key === 'overEstimate' ? 'number' : 'integer',
  scopes: ['global', 'project'],
  lands: ['stats', 'settings'],
  default: DEFAULT_LEAK_NORMS[key],
  check: (value, place) => {
    if (!isLeakNorm(key, value)) throw fail('config.leakNorm', { where: at(place, `stats.leaks.${key}`), value: json(value), ...LEAK_NORM_LIMITS[key] })
    return value
  },
})

const command = (key: 'beforeStart' | 'check' | 'afterGreen'): SettingDefinition => ({
  key: `commands.${key}`,
  kind: 'list',
  scopes: ['project'],
  lands: ['settings'],
  default: [],
  check: (value, place) => {
    if (!Array.isArray(value) || value.some((line) => typeof line !== 'string')) throw fail('config.commandList', { where: at(place, `commands.${key}`) })
    return value.map((line: string) => line.trim()).filter((line) => line !== '')
  },
})

/** A slot's cleanup after Done (BTN-1315): `.gitignore` lines; `!` is refused, since `keep` is what keeps. */
const slotCleanup = (key: 'clean' | 'keep'): SettingDefinition => ({
  key: `slotCleanup.${key}`,
  kind: 'list',
  scopes: ['project'],
  lands: ['settings'],
  default: DEFAULT_SLOT_CLEANUP[key],
  check: (value, place) => {
    const problem = () => fail('config.slotCleanup', { where: at(place, `slotCleanup.${key}`) })
    if (!Array.isArray(value) || value.some((line) => typeof line !== 'string')) throw problem()
    const lines = value.map((line: string) => line.trim()).filter((line) => line !== '' && !line.startsWith('#'))
    if (lines.some((line) => line.startsWith('!'))) throw problem()
    return lines
  },
})

/** The sites a session's browser opens without a question (BTN-2209): the project's own, and those a person let it open. */
const browserSites = (key: 'own' | 'allowed'): SettingDefinition => ({
  key: `browser.${key}`,
  kind: 'list',
  scopes: ['project'],
  lands: ['settings'],
  default: [],
  check: (value, place) => {
    const problem = (entry: unknown) => fail('config.browserSites', { where: at(place, `browser.${key}`), value: json(entry) })
    if (!Array.isArray(value)) throw problem(value)
    const written = value.filter((entry) => typeof entry !== 'string' || entry.trim() !== '')
    const sites = written.map((entry) => {
      const site = typeof entry === 'string' ? siteEntry(entry) : undefined
      if (site === undefined) throw problem(entry)
      return site
    })
    return [...new Set(sites)]
  },
})

const ciSwitch = (key: 'guard' | 'recheckMain' | 'fixTask' | 'rerunFailed'): SettingDefinition => ({
  key: `ci.${key}`,
  kind: 'boolean',
  scopes: ['global', 'project'],
  lands: ['settings'],
  default: DEFAULT_CI[key],
  check: boolean(`ci.${key}`),
})

const minutes = (key: 'quietMinutes' | 'wakeMinutes', standard: number, from: number): SettingDefinition => ({
  key,
  kind: 'integer',
  scopes: ['global', 'project'],
  lands: [key, 'settings'],
  default: standard,
  check: (value, place) => {
    if (!Number.isInteger(value) || (value as number) < from) throw fail('config.minutes', { where: at(place, key), from, value: json(value) })
    return value
  },
})

const rule = (key: keyof ChainRules): SettingDefinition => ({
  key: `chain.${key}`,
  kind: 'list',
  scopes: ['global', 'project'],
  lands: ['chain', 'rules'],
  default: DEFAULT_RULES[key],
  check: key === 'active' || key === 'terminal' ? statuses(key) : labels(key),
})

const update = (key: 'check' | 'notify'): SettingDefinition => ({
  key: `updates.${key}`,
  kind: 'boolean',
  scopes: ['global'],
  lands: ['updates'],
  default: DEFAULT_UPDATES[key],
  check: boolean(`updates.${key}`),
})

const context = (key: 'warn' | 'danger'): SettingDefinition => ({
  key: `context.${key}`,
  kind: 'number',
  scopes: ['global'],
  lands: ['context'],
  default: DEFAULT_CONTEXT[key],
  check: percent,
})

/** Every setting of Even Keel, in the order of the file. Project record fields (`id`, `key`, `name`, `repo`, `branch`, the tracker's project) are not here. */
export const DEFINITIONS: readonly SettingDefinition[] = [
  { key: 'protection', kind: 'json', scopes: ['global', 'project'], lands: ['protection', 'settings'], default: DEFAULT_PROTECTION, check: (value, place) => {
    const invalid = () => fail('config.protection', { where: at(place, 'protection') })
    if (value === null || typeof value !== 'object' || Array.isArray(value)) throw invalid()
    const fields = value as Record<string, unknown>
    for (const [key, entries] of Object.entries(fields)) {
      if (!['disabled', 'claude', 'codex', 'copilot', 'opencode'].includes(key) || !Array.isArray(entries)) throw invalid()
      if (key === 'codex') {
        if (entries.some(entry => !Array.isArray(entry) || entry.length === 0 || entry.some(arg => typeof arg !== 'string' || arg.length === 0))) throw invalid()
      } else if (entries.some(entry => typeof entry !== 'string' || entry.trim() === '')) throw invalid()
      if (key === 'disabled' && entries.some(entry => !PROTECTION_GROUPS.includes(entry))) throw invalid()
    }
    return fields
  } },
  { key: 'allowedHosts', kind: 'list', scopes: ['global'], lands: ['allowedHosts'], default: [], check: (value) => {
    // A name copied with its port or as the whole address is kept as the name the guard compares (BTN-1980).
    const names = Array.isArray(value) ? value.map((name) => (typeof name === 'string' ? pageHostOf(name) : undefined)) : [undefined]
    if (names.some((name) => name === undefined)) throw fail('config.allowedHosts', {})
    return names as string[]
  } },
  // The name machines reach the hub by (BTN-1242): set, the hub listens for them; `null` — it does not.
  { key: 'machinesAddress', kind: 'string', scopes: ['global'], lands: ['machinesAddress'], default: null, check: (value) => {
    if (value === null || (typeof value === 'string' && value.trim() === '')) return null
    if (typeof value !== 'string' || hubUrlOf(value, MACHINES_PORT) === undefined) throw fail('config.machinesAddress', { value: json(value) })
    return value.trim().toLowerCase()
  } },
  // The remote repository the hub's memory repositories are copied to (BTN-1649); `null` — no mirror. A password in it
  // would be a credential among the settings: git signs in by its own means instead.
  { key: 'memoryMirror', kind: 'string', scopes: ['global'], lands: ['memoryMirror'], default: null, check: (value) => {
    if (value === null || (typeof value === 'string' && value.trim() === '')) return null
    if (typeof value !== 'string' || /\s/.test(value.trim()) || value.trim().startsWith('-')) throw fail('config.memoryMirror', { value: json(value) })
    if (/^[a-z][a-z0-9+.-]*:\/\/[^/@]*:[^/@]*@/i.test(value.trim())) throw fail('config.memoryMirrorPassword', {})
    return value.trim()
  } },
  { key: 'parallel', kind: 'integer', scopes: ['global'], lands: ['parallel'], default: 1, check: (value) => {
    if (!Number.isInteger(value) || (value as number) < 1) throw fail('config.parallel', { value: json(value) })
    return value
  } },
  // On for 2 hours (BTN-1401): on the hour-long cache at most two pings, on 5 minutes Claude's stop at `BREAK_EVEN`.
  { key: 'keepWarm', kind: 'integer', scopes: ['global'], lands: ['keepWarm'], default: DEFAULT_KEEP_WARM, check: (value) => {
    if (!Number.isInteger(value) || (value as number) < 0 || (value as number) > MAX_KEEP_WARM_HOURS) {
      throw fail('config.keepWarm', { value: json(value), max: String(MAX_KEEP_WARM_HOURS) })
    }
    return value
  } },
  // Live project chat sessions a machine keeps (BTN-1653): a new one past them stops the longest idle one.
  { key: 'chatSessions', kind: 'integer', scopes: ['global'], lands: ['chatSessions'], default: DEFAULT_CHAT_SESSIONS, check: (value) => {
    if (!Number.isInteger(value) || (value as number) < 1) throw fail('config.chatSessions', { value: json(value) })
    return value
  } },
  // The largest attachment of a built-in task, megabytes (BTN-773).
  { key: 'attachmentLimit', kind: 'integer', scopes: ['global'], lands: ['attachmentLimit'], default: ATTACHMENT_LIMIT_MB, check: (value) => {
    if (!Number.isInteger(value) || (value as number) < 1 || (value as number) > MAX_ATTACHMENT_LIMIT_MB) {
      throw fail('config.attachmentLimit', { value: json(value), max: String(MAX_ATTACHMENT_LIMIT_MB) })
    }
    return value
  } },
  // The automatic copies of the state database (BTN-1083): `null` — `backups/` in the state folder.
  { key: 'backup.dir', kind: 'string', scopes: ['global'], lands: ['backup'], default: DEFAULT_BACKUP.dir, check: (value) => {
    if (value === null || (typeof value === 'string' && value.trim() === '')) return null
    if (typeof value !== 'string' || !ABSOLUTE.test(value.trim())) throw fail('config.backupDir', { value: json(value) })
    return value.trim()
  } },
  { key: 'backup.keep', kind: 'integer', scopes: ['global'], lands: ['backup'], default: DEFAULT_BACKUP.keep, check: (value) => {
    if (!Number.isInteger(value) || (value as number) < 1 || (value as number) > MAX_BACKUP_KEEP) {
      throw fail('config.backupKeep', { value: json(value), max: String(MAX_BACKUP_KEEP) })
    }
    return value
  } },
  // The project wizard's mode for a new project, the setup's Git step answer (BTN-886); `null` — not asked yet.
  { key: 'defaultGit', kind: 'boolean', scopes: ['global'], lands: ['defaultGit'], default: null, check: (value, place) => (value === null ? null : boolean('defaultGit')(value, place)) },
  // The setup's steps gone past with no setting of their own (BTN-1023): the setup writes them, not a form.
  { key: 'setupPassed', kind: 'list', scopes: ['global'], lands: ['setupPassed'], default: [], check: (value) => {
    if (!Array.isArray(value) || value.some((step) => !(PASSABLE_STEPS as readonly unknown[]).includes(step))) throw fail('config.setupPassed', { known: [...PASSABLE_STEPS] })
    return [...new Set(value)]
  } },
  // Off for users: each run spends the account's limits (BTN-569).
  { key: 'cliCheck', kind: 'boolean', scopes: ['global'], lands: ['cliCheck'], default: false, check: boolean('cliCheck') },
  { key: 'switchOnLimit', kind: 'boolean', scopes: ['global'], lands: ['switchOnLimit'], default: false, check: boolean('switchOnLimit') },
  { key: 'claudeResets', kind: 'boolean', scopes: ['global'], lands: ['claudeResets'], default: false, check: boolean('claudeResets') },
  { key: 'unattended', kind: 'boolean', scopes: ['global'], lands: ['unattended'], default: false, check: boolean('unattended') },
  { key: 'trimTools', kind: 'boolean', scopes: ['global'], lands: ['trimTools'], default: true, check: boolean('trimTools') },
  // The "Test" fold of the projects list and the "Test projects" switch of /stats (BTN-1364): each on its own, hidden by default.
  { key: 'homeShowTests', kind: 'boolean', scopes: ['global'], lands: ['homeShowTests'], default: false, check: boolean('homeShowTests') },
  { key: 'statsShowTests', kind: 'boolean', scopes: ['global'], lands: ['statsShowTests'], default: false, check: boolean('statsShowTests') },
  // The page's warnings by kind (BTN-759): `false` — not shown; a project's entry over Even Keel's, only of a project's kind.
  { key: 'notices', kind: 'boolean', scopes: ['global', 'project'], qualifier: 'notice', lands: ['notices', 'settings'], default: {}, check: (value, place) => {
    if (RETIRED_NOTICE_KINDS.includes(place.qualifier)) return undefined
    const known = place.project === null ? Object.keys(NOTICE_KINDS) : PROJECT_KINDS
    if (!known.includes(place.qualifier)) throw fail('config.noticeKind', { where: at(place, 'notices'), key: place.qualifier, known })
    return boolean(`notices.${place.qualifier}`)(value, place)
  } },
  // The switches of Claude Code's rules files (BTN-2183), an entry a file; a project's entry merges over Even Keel's field by field (`inherit`).
  { key: 'ruleFiles', kind: 'json', scopes: ['global', 'project'], qualifier: 'rule', lands: ['ruleFiles', 'settings'], default: {}, check: (value, place) => {
    const rule = ruleOfKey(place.qualifier)
    const switches = ruleSwitchesOf(value)
    if (rule === undefined || switches === null || (place.project === null && rule.place === 'project')) throw fail('config.ruleFile', { where: at(place, 'ruleFiles'), key: place.qualifier })
    return switches
  } },
  // Notifications to outside channels (BTN-123): the channels without their secrets, quiet hours, how much a message says.
  { key: 'notifications', kind: 'json', scopes: ['global'], lands: ['notifications'], default: DEFAULT_NOTIFY, check: (value) => notifySettingsOf(value) },
  // A project that sends no notification at all, as a test one (BTN-123); what and where stay shared.
  { key: 'notify', kind: 'boolean', scopes: ['project'], lands: ['settings'], default: true, check: boolean('notify') },
  // The project's reports of a day and a week (BTN-2430): when they come and what they show.
  { key: 'reports', kind: 'json', scopes: ['project'], lands: ['settings'], default: DEFAULT_REPORTS, check: (value) => reportSettingsOf(value) },
  // A project's own only (BTN-345): a shared default silently moved every project that named none.
  { key: 'tracker', kind: 'enum', scopes: ['project'], lands: ['trackers'], default: DEFAULT_TRACKER, check: (value, place, { trackers }) => {
    const where = at(place, 'tracker')
    if (typeof value !== 'string' || value.trim() === '') throw fail('config.trackerName', { where })
    const name = value.trim().toLowerCase()
    if (!trackers.includes(name)) throw fail('config.trackerUnknown', { where, name, known: trackers })
    return name
  } },
  // `null` — on exactly when no package of the project brings its tracker's MCP server (BTN-225).
  { key: 'brief', kind: 'boolean', scopes: ['global', 'project'], lands: ['brief', 'briefs'], default: null, check: (value, place) => {
    if (value !== null && typeof value !== 'boolean') throw fail('config.briefValue', { where: at(place, 'brief') })
    return value
  } },
  rule('active'),
  rule('terminal'),
  rule('requiredLabels'),
  rule('excludedLabels'),
  rule('requiredMilestones'),
  rule('excludedMilestones'),
  { key: 'provider', kind: 'enum', scopes: ['global', 'project'], lands: ['provider', 'settings'], default: DEFAULT_PROVIDER, check: (value, place) => {
    const name = typeof value === 'string' ? value.trim().toLowerCase() : ''
    if (!isProvider(name)) throw fail('config.provider', { where: at(place, 'provider'), value: json(value), known: [...PROVIDERS] })
    return name
  } },
  // The launch profiles (BTN-2104) and the one a level runs on, by its id; whether that id is there — `configOf`.
  { key: 'profiles', kind: 'json', scopes: ['global'], lands: ['profiles'], default: [], check: profilesOf },
  { key: 'profile', kind: 'string', scopes: ['global', 'project'], lands: ['profile', 'settings'], default: null, check: (value, place) => {
    if (value !== null && (typeof value !== 'string' || value.trim() === '')) throw fail('config.profile', { where: at(place, 'profile'), value: json(value) })
    return value === null ? null : value.trim()
  } },
  { key: 'accounts', kind: 'string', scopes: ['global', 'project'], qualifier: 'provider', lands: ['accounts', 'settings'], default: DEFAULT_ACCOUNTS, check: providerName('accounts') },
  { key: 'execution', kind: 'enum', scopes: ['global'], qualifier: 'provider', lands: ['execution'], default: DEFAULT_EXECUTION, check: (value, { qualifier: provider }) => {
    const known = EXECUTION_MODES[provider]
    if (known === undefined) throw fail('config.providerKey', { where: 'execution', key: provider, known: Object.keys(EXECUTION_MODES) })
    if (typeof value !== 'string' || !known.includes(value)) throw fail('config.execution', { provider, value: json(value), known: [...known] })
    return value
  } },
  { key: 'cli', kind: 'enum', scopes: ['global'], qualifier: 'provider', lands: ['cli'], default: DEFAULT_CLI, check: (value, { qualifier: provider }) => {
    if (!PINNED_PROVIDERS.includes(provider)) throw fail('config.providerKey', { where: 'cli', key: provider, known: [...PINNED_PROVIDERS] })
    if (typeof value !== 'string' || !CLI_SOURCES.includes(value)) throw fail('config.cli', { provider, value: json(value), known: [...CLI_SOURCES] })
    return value
  } },
  { key: 'language', kind: 'enum', scopes: ['global'], lands: ['language', 'promptLanguage'], default: null, check: language('language') },
  { key: 'promptLanguage', kind: 'enum', scopes: ['global', 'project'], lands: ['promptLanguage', 'settings'], default: undefined, check: language('promptLanguage') },
  { key: 'hiddenSkills', kind: 'list', scopes: ['global'], lands: ['hiddenSkills'], default: DEFAULT_HIDDEN_SKILLS, check: (value) => {
    if (!Array.isArray(value) || value.some((name) => typeof name !== 'string' || name.trim() === '')) throw fail('config.hiddenSkills', {})
    return value.map((name: string) => name.trim())
  } },
  // Settings → Dictation (BTN-2565): the person's own words and replacements, and whether the sounds of a pause go.
  { key: 'dictation.words', kind: 'list', scopes: ['global'], lands: ['dictation'], default: [], check: (value) => {
    if (!Array.isArray(value) || value.length > MAX_OWN_WORDS || value.some((word) => typeof word !== 'string' || word.trim().length > MAX_WORD)) throw fail('config.dictationWords', { max: String(MAX_OWN_WORDS), length: String(MAX_WORD) })
    return [...new Set(value.map((word: string) => word.trim()).filter((word) => word !== ''))]
  } },
  { key: 'dictation.fixes', kind: 'json', scopes: ['global'], lands: ['dictation'], default: [], check: (value) => {
    const fixes = dictationFixesOf(value)
    if (fixes === null) throw fail('config.dictationFixes', {})
    return fixes
  } },
  { key: 'dictation.fillers', kind: 'boolean', scopes: ['global'], lands: ['dictation'], default: true, check: boolean('dictation.fillers') },
  { key: 'browser.risky', kind: 'list', scopes: ['global'], lands: ['browserRisky'], default: DEFAULT_RISKY, check: (value) => {
    if (!Array.isArray(value) || value.some((word) => typeof word !== 'string')) throw fail('config.browserRisky', {})
    return value.map((word: string) => word.trim()).filter((word) => word !== '')
  } },
  { key: 'browser.askForeign', kind: 'boolean', scopes: ['global'], lands: ['browserAskForeign'], default: false, check: boolean('browser.askForeign') },
  { key: 'browser.askRisky', kind: 'boolean', scopes: ['global'], lands: ['browserAskRisky'], default: true, check: boolean('browser.askRisky') },
  { key: 'browser.askSend', kind: 'boolean', scopes: ['global'], lands: ['browserAskSend'], default: true, check: boolean('browser.askSend') },
  { key: 'browser.askFiles', kind: 'boolean', scopes: ['global'], lands: ['browserAskFiles'], default: true, check: boolean('browser.askFiles') },
  { key: 'browser.video', kind: 'boolean', scopes: ['global'], lands: ['browserVideo'], default: false, check: boolean('browser.video') },
  // Chain sessions only (BTN-1401): `null`, the default — the CLI decides (BTN-1993); project chats are always on the hour (`machine-chats.ts`).
  { key: 'cacheTtl', kind: 'enum', scopes: ['global', 'project'], lands: ['cacheTtl', 'settings'], default: DEFAULT_CACHE_TTL, check: (value) => {
    if (value !== null && value !== '5m' && value !== '1h') throw fail('config.cacheTtl', { value: json(value) })
    return value
  } },
  // A measuring tool, written by hand (BTN-1412): on, a numbered chain task's lifetime is `trialTtl` over `cacheTtl`.
  { key: 'cacheTrial', kind: 'boolean', scopes: ['global'], lands: ['cacheTrial'], default: false, check: boolean('cacheTrial') },
  context('warn'),
  context('danger'),
  compare('minTasks'),
  compare('minSessions'),
  compare('days'),
  { key: 'stats.moves', kind: 'json', scopes: ['global'], lands: ['stats'], default: {}, check: (value) => {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) throw fail('config.notObject', { where: 'stats.moves' })
    for (const [from, to] of Object.entries(value)) {
      if (from.trim() === '' || typeof to !== 'string' || to.trim() === '') throw fail('config.statsMove', { from })
    }
    return value
  } },
  { key: 'stats.otherBelow', kind: 'number', scopes: ['global'], lands: ['stats'], default: 0, check: (value) => {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw fail('config.otherBelow', { value: json(value) })
    return value
  } },
  // Off — the agent-bridge hook asks for no handoff by context size, the agent's own compaction keeps the context (BTN-255).
  { key: 'contextHandoffs', kind: 'boolean', scopes: ['global', 'project'], lands: ['contextHandoffs', 'settings'], default: true, check: boolean('contextHandoffs') },
  { key: 'stats.checkpointTokens', kind: 'integer', scopes: ['global', 'project'], taskLabel: 'checkpoint', lands: ['stats', 'settings'], default: null, check: (value) => {
    if (value !== null && (!Number.isInteger(value) || (value as number) < CHECKPOINT_ASK_FROM)) throw fail('config.checkpointTokens', { from: CHECKPOINT_ASK_FROM, value: json(value) })
    return value
  } },
  checkpointShare('first'),
  checkpointShare('late'),
  checkpointShare('hard'),
  ...LEAK_NORM_KEYS.map(leakNorm),
  // `null` — not chosen yet: Tally collects nothing and creates nothing until the page's setup or the settings choose (BTN-247).
  { key: 'tally', kind: 'enum', scopes: ['global'], lands: ['tally'], default: null, check: (value) => {
    if (value !== null && !isTallyMode(value)) throw fail('tally.mode', { value: json(value) })
    return value
  } },
  update('check'),
  update('notify'),
  { key: 'slot', kind: 'integer', scopes: ['project'], lands: ['slots'], default: false, check: (value, { project }) => {
    if (typeof value !== 'boolean' && !(Number.isInteger(value) && (value as number) > 0)) throw fail('config.slot', { key: project ?? '' })
    return value
  } },
  slotCleanup('clean'),
  slotCleanup('keep'),
  browserSites('own'),
  browserSites('allowed'),
  // No default: a project without its own color gets a free one (`colorsOf`).
  { key: 'color', kind: 'json', scopes: ['project'], lands: ['colors'], default: undefined, check: (value, { project }) => {
    const color = projectColorOf(value)
    if (color === undefined) throw fail('config.color', { key: project ?? '' })
    return color
  } },
  // The levels add up rather than override (BTN-338): a project's `settings.prompt` is only its own row, Even Keel's is `prompt`.
  { key: 'prompt', kind: 'string', scopes: ['global', 'project'], lands: ['prompt', 'settings'], default: null, check: (value, place) => {
    if (typeof value !== 'string') throw fail('config.projectPrompt', { where: at(place, 'prompt') })
    return value.trim() === '' ? null : value.trim()
  } },
  command('beforeStart'),
  command('check'),
  command('afterGreen'),
  ciSwitch('guard'),
  { key: 'ci.kinds', kind: 'list', scopes: ['global', 'project'], lands: ['settings'], default: DEFAULT_CI.kinds, check: (value, place) => {
    if (!Array.isArray(value) || value.some((kind) => !(CI_KINDS as readonly unknown[]).includes(kind))) throw fail('config.ciKinds', { where: at(place, 'ci.kinds'), known: [...CI_KINDS] })
    return CI_KINDS.filter((kind) => value.includes(kind))
  } },
  { key: 'ci.waitMinutes', kind: 'integer', scopes: ['global', 'project'], lands: ['settings'], default: DEFAULT_CI.waitMinutes, check: (value, place) => {
    if (value !== null && !(Number.isInteger(value) && (value as number) >= 0)) throw fail('config.ciWait', { where: at(place, 'ci.waitMinutes') })
    return value
  } },
  ciSwitch('recheckMain'),
  ciSwitch('fixTask'),
  // The first red verdict on a commit reruns its failed jobs once before a fix (BTN-846).
  ciSwitch('rerunFailed'),
  { key: 'remoteProfiles', kind: 'json', scopes: ['project'], lands: ['settings'], default: {}, check: (value, place) => {
    const problem = () => fail('config.remoteProfiles', { where: at(place, 'remoteProfiles'), known: [...CI_KINDS] })
    if (typeof value !== 'object' || value === null || Array.isArray(value)) throw problem()
    const chosen: RemoteProfiles = {}
    for (const [kind, id] of Object.entries(value)) {
      if (!(CI_KINDS as readonly string[]).includes(kind) || (id !== null && typeof id !== 'string')) throw problem()
      if (typeof id === 'string' && id.trim() !== '') chosen[kind as CiKind] = id.trim()
    }
    return chosen
  } },
  // A release project (BTN-172): the key of the project its branch merges into; `null` — a main project. Checked against the other projects in `parseConfig`.
  { key: 'mergeInto', kind: 'string', scopes: ['project'], lands: ['settings'], default: null, check: (value, place) => {
    if (value !== null && typeof value !== 'string') throw fail('config.mergeIntoValue', { where: at(place, 'mergeInto') })
    return value === null || value.trim() === '' ? null : value.trim()
  } },
  // A release project's carry conflict goes to the agent's session by itself (BTN-370); unattended mode does so too.
  { key: 'carryAgent', kind: 'boolean', scopes: ['project'], lands: ['settings'], default: false, check: boolean('carryAgent') },
  { key: 'testProject', kind: 'boolean', scopes: ['project'], lands: ['settings'], default: false, check: boolean('testProject') },
  { key: 'pullRequests', kind: 'boolean', scopes: ['project'], lands: ['settings'], default: false, check: boolean('pullRequests') },
  // `false` — a project without git (BTN-883): its folder is no repository, one session works in it, a task closes by the `TASK DONE` mark.
  { key: 'git', kind: 'boolean', scopes: ['project'], lands: ['settings'], default: true, check: boolean('git') },
  // The GitHub label whose issues the project takes into its tracker (BTN-262); `null` — none.
  { key: 'intakeLabel', kind: 'string', scopes: ['project'], lands: ['settings'], default: null, check: (value, place) => {
    if (value !== null && typeof value !== 'string') throw fail('config.intakeLabel', { where: at(place, 'intakeLabel') })
    return value === null || value.trim() === '' ? null : value.trim()
  } },
  // The statuses the project's main tracker moves its tasks into (BTN-554), over its profile's; a feed keeps its own.
  { key: 'statusMoves', kind: 'json', scopes: ['project'], lands: ['settings'], default: {}, check: (value, place) => statusMovesOf(value, at(place, 'statusMoves')) },
  { key: 'fillMilestone', kind: 'boolean', scopes: ['global', 'project'], lands: ['settings'], default: false, check: boolean('fillMilestone') },
  { key: 'landingHold', kind: 'boolean', scopes: ['global', 'project'], lands: ['landingHold', 'settings'], default: true, check: boolean('landingHold') },
  // The two waits of unattended mode (BTN-2462): of a quiet session, and of one that set itself a turn ahead.
  minutes('quietMinutes', DEFAULT_QUIET.quiet, 1),
  minutes('wakeMinutes', DEFAULT_QUIET.wake, 0),
  // Which project takes a free place on a machine first (BTN-2665): the higher one.
  { key: 'priority', kind: 'integer', scopes: ['project'], lands: ['settings'], default: DEFAULT_PRIORITY, check: (value, place) => {
    if (!Number.isSafeInteger(value) || (value as number) < 0) throw fail('config.priority', { where: at(place, 'priority') })
    return value
  } },
  // A chain that ran out of tasks waits for the next one in the queue, taking no place (BTN-2666).
  { key: 'waitForTasks', kind: 'boolean', scopes: ['project'], lands: ['settings'], default: false, check: boolean('waitForTasks') },
  // How many of the project's tasks run at once, each on a machine with a free place (BTN-993).
  { key: 'width', kind: 'integer', scopes: ['project'], lands: ['settings'], default: 1, check: (value, place) => {
    if (!Number.isInteger(value) || (value as number) < 1) throw fail('config.width', { where: at(place, 'width') })
    return value
  } },
  // A lane takes no task of the tracker component a sibling lane of the project runs (BTN-1273).
  { key: 'componentLanes', kind: 'boolean', scopes: ['project'], lands: ['settings'], default: false, check: boolean('componentLanes') },
  // Sessions may make a label of the built-in tracker, with its meaning (BTN-2279).
  { key: 'sessionLabels', kind: 'boolean', scopes: ['project'], lands: ['settings'], default: true, check: boolean('sessionLabels') },
  // The same of components, with a description (BTN-2514).
  { key: 'sessionComponents', kind: 'boolean', scopes: ['project'], lands: ['settings'], default: true, check: boolean('sessionComponents') },
  // The tasks server requires `component` of `tasks_create`, on any tracker that names components (BTN-2615).
  { key: 'componentRequired', kind: 'boolean', scopes: ['project'], lands: ['settings'], default: false, check: boolean('componentRequired') },
  // "Continue a broken-off turn" (BTN-1970), invariant 1's exception 15: off — only the chat's "Continue".
  { key: 'continueCutOff', kind: 'boolean', scopes: ['project'], lands: ['settings'], default: false, check: boolean('continueCutOff') },
  // The project's own milestone order by label (BTN-792), over the automatic one; `[]` — automatic.
  { key: 'milestoneOrder', kind: 'list', scopes: ['project'], lands: ['settings'], default: [], check: (value, place) => {
    if (!Array.isArray(value) || value.some((label) => typeof label !== 'string')) throw fail('config.milestoneOrder', { where: at(place, 'milestoneOrder') })
    const labels = value.map((label: string) => label.trim()).filter((label) => label !== '')
    return labels.filter((label, index) => labels.indexOf(label) === index)
  } },
  // The README badge (BTN-915): whether the project publishes its chain, to which Worker, under which name, what fields.
  { key: 'badge', kind: 'json', scopes: ['project'], lands: ['settings'], default: null, check: (value, place) => badgeSettingsOf(value, at(place, 'badge')) },
  { key: 'changelog', kind: 'string', scopes: ['project'], lands: ['settings'], default: DEFAULT_CHANGELOG, check: (value, place) => {
    const path = typeof value === 'string' ? changelogPath(value) : null
    if (path === null) throw fail('config.changelogPath', { where: at(place, 'changelog'), value: json(value) })
    return path
  } },
  // The project's standards (BTN-359): a document of the repository and the files it guards; read by the `agent-bridge` plugin's hooks.
  { key: 'standards', kind: 'json', scopes: ['project'], lands: ['settings'], default: [], check: (value, place) => {
    const found = standardsOf(value)
    if (found === null) throw fail('config.standards', { where: at(place, 'standards') })
    return found
  } },
]

export const CHECKPOINT_SHARE_KEYS = ['stats.checkpointShares.first', 'stats.checkpointShares.late', 'stats.checkpointShares.hard'] as const satisfies readonly OwnKey[]

/** The keys of `ProjectSettings.own`: set at both levels, shown by the project's panel as its own or "as shared". */
export const OWN_KEYS: readonly OwnKey[] = ['protection', 'ci.guard', 'ci.kinds', 'ci.waitMinutes', 'ci.recheckMain', 'ci.fixTask', 'ci.rerunFailed', 'fillMilestone', 'landingHold', 'quietMinutes', 'wakeMinutes', 'promptLanguage', 'cacheTtl', 'contextHandoffs', 'stats.checkpointTokens', ...CHECKPOINT_SHARE_KEYS]

/** The nested objects of the file whose parts are settings of their own. */
export const OBJECTS: Readonly<Record<string, ObjectDefinition>> = {
  chain: { unknown: (where, key) => fail('config.ruleKey', { where, key }) },
  context: {},
  stats: {},
  'stats.compare': { unknown: (_, key) => fail('config.compareKey', { key }) },
  'stats.checkpointShares': { unknown: (where, key, known) => fail('config.checkpointShareKey', { where, key, known }) },
  'stats.leaks': { unknown: (where, key, known) => fail('config.leakNormKey', { where, key, known }) },
  updates: { unknown: (_, key, known) => fail('config.updatesKey', { key, known }) },
  backup: {},
  commands: { unknown: (where, key, known) => fail('config.commandKey', { where, key, known }) },
  ci: { unknown: (where, key, known) => fail('config.ciKey', { where, key, known }) },
}

const BY_KEY = new Map(DEFINITIONS.map((definition) => [definition.key, definition]))

export function definitionOf(key: string): SettingDefinition {
  const definition = BY_KEY.get(key)
  if (definition === undefined) throw new Error(`settings: no setting ${key}`)
  return definition
}

/** The built-in value of the key, a fresh copy; of one entry for a qualified key. */
export function defaultOf(key: string, qualifier = ''): unknown {
  const { default: value, qualifier: qualified } = definitionOf(key)
  const own = qualified === undefined ? value : (value as Record<string, unknown>)[qualifier]
  return own === undefined ? undefined : structuredClone(own)
}

/** A value a task's label sets: one entry of a qualified key, or a whole value with qualifier `''`. */
export interface LabelValue {
  key: string
  qualifier: string
  value: unknown
}

export interface LabelParser {
  /** The setting that switches the parser on; it reads nothing while that is off. */
  switch?: string
  /** The values the labels set, or the labels that contradict each other. */
  read: (labels: string[]) => { values: LabelValue[] } | { clash: string[] }
}

export const LABEL_PARSERS: Readonly<Record<TaskLabel, LabelParser>> = {
  checkpoint: {
    read: (labels) => {
      const found = labels.filter((label) => ['break | compaction', 'break | handoff'].includes(label.trim().toLowerCase()))
      const choices = new Set(found.map((label) => label.trim().toLowerCase()))
      if (choices.size > 1) return { clash: found }
      return { values: choices.has('break | compaction') ? [{ key: 'stats.checkpointTokens', qualifier: '', value: 999_999 }] : [] }
    },
  },
}
