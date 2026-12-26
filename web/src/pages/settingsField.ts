import { EXECUTION_MODES, PINNED_PROVIDERS, PROVIDERS } from '../../../src/agent/providers.js'
import type { Notice } from '../../../src/notice/notice.js'

/** The field of the settings a config error points at: of a project's panel, or of the shared page when `project` is null. */
export interface FieldError {
  project: string | null
  field: string
}

const RULES = ['active', 'terminal', 'requiredLabels', 'excludedLabels', 'requiredMilestones', 'excludedMilestones']
const NAMED = ['protection', 'branch', 'prompt', 'tracker', 'brief', 'pullRequests', 'intakeLabel', 'mergeInto', 'carryAgent', 'fillMilestone', 'landingHold', 'quietMinutes', 'wakeMinutes', 'changelog', 'standards', 'provider', 'profile', 'language', 'promptLanguage', 'contextHandoffs', 'context', 'stats']
/** Maps by provider: an error points at the provider's own field, or the first one for a key that names no provider. */
const BY_PROVIDER: Record<string, readonly string[]> = { accounts: PROVIDERS, execution: Object.keys(EXECUTION_MODES), cli: PINNED_PROVIDERS }
const PROJECT_WHERE = /^([A-Z][A-Z0-9_]{0,4})\.(.+)$/

const SHARED: Partial<Record<Notice['code'], string>> = {
  'config.parallel': 'parallel',
  'config.keepWarm': 'keepWarm',
  'config.chatSessions': 'chatSessions',
  'config.attachmentLimit': 'attachmentLimit',
  'config.backupDir': 'backupDir',
  'config.backupDirFile': 'backupDir',
  'config.backupKeep': 'backupKeep',
  'config.dictationWords': 'dictationWords',
  'config.dictationFixes': 'dictationFixes',
  'config.memoryMirror': 'memoryMirror',
  'config.memoryMirrorPassword': 'memoryMirror',
  'config.hiddenSkills': 'hiddenSkills',
  'config.browserRisky': 'browserRisky',
  'config.cacheTtl': 'cacheTtl',
  'config.allowedHosts': 'allowedHosts',
  'config.contextPercents': 'context',
  'config.compareKey': 'stats',
  'config.compareValue': 'stats',
  'config.statsMove': 'stats',
  'config.otherBelow': 'stats',
  'config.checkpointTokens': 'checkpointTokens',
}

/** The shared keys of `browser`; the rest of it is a project's. */
const BROWSER_SHARED: Record<string, string> = {
  askForeign: 'browserAskForeign',
  askRisky: 'browserAskRisky',
  askSend: 'browserAskSend',
  askFiles: 'browserAskFiles',
  video: 'browserVideo',
  risky: 'browserRisky',
}

/** Where a config error belongs; `null` — no field of the settings, the banner alone shows it. `trackerKeys` — the project keys of the trackers (`github`, `linear`). */
export function fieldOf(notice: Notice, trackerKeys: string[]): FieldError | null {
  const params = notice.params as Record<string, unknown>
  const shared = SHARED[notice.code]
  if (shared !== undefined) return { project: null, field: shared }
  if (notice.code === 'config.repoEmpty') return { project: notice.params.key, field: 'repo' }
  if (notice.code === 'config.slot') return { project: notice.params.key, field: 'slot' }
  if (notice.code === 'config.color') return { project: notice.params.key, field: 'color' }
  if (notice.code === 'config.trackerLocked' || notice.code === 'config.builtinLocked') return { project: notice.params.key, field: 'tracker' }
  if (notice.code === 'config.statusBoth') return { project: notice.params.project, field: 'chain.terminal' }
  if (notice.code === 'config.labelBoth') return { project: notice.params.project, field: 'chain.excludedLabels' }
  if (notice.code === 'config.milestoneBoth') return { project: notice.params.project, field: 'chain.excludedMilestones' }
  if (notice.code === 'config.trackerProjectShared') return { project: notice.params.project, field: 'trackerProject' }
  if (notice.code === 'config.mergeInto' || notice.code === 'config.mergeIntoForeign') return { project: notice.params.project, field: 'mergeInto' }
  if (notice.code === 'config.execution' || notice.code === 'config.executionCli') return { project: null, field: `execution.${notice.params.provider}` }
  if (notice.code === 'config.cli') return { project: null, field: `cli.${notice.params.provider}` }
  if (typeof params.where !== 'string') return null
  const own = PROJECT_WHERE.exec(params.where)
  const project = own?.[1] ?? null
  const [head, sub] = (own?.[2] ?? params.where).split('.')
  if (head === 'chain') return { project, field: `chain.${RULES.includes(String(params.key)) ? params.key : 'active'}` }
  if (head === 'commands') return { project, field: sub === 'check' || sub === 'afterGreen' ? sub : 'beforeStart' }
  if (head === 'ci') return { project, field: 'ci' }
  const asked = head === 'browser' && sub !== undefined ? BROWSER_SHARED[sub] : undefined
  if (asked !== undefined) return { project, field: asked }
  if (head === 'browser') return { project, field: sub === 'allowed' ? 'browserAllowed' : 'browserOwn' }
  if (head === 'stats' && sub === 'checkpointShares') return { project, field: 'checkpointShares' }
  const providers = head === undefined ? undefined : BY_PROVIDER[head]
  if (providers !== undefined) return { project, field: `${head}.${sub !== undefined && providers.includes(sub) ? sub : providers[0]}` }
  if (head !== undefined && trackerKeys.includes(head)) return { project, field: 'trackerProject' }
  if (head !== undefined && NAMED.includes(head)) return { project, field: head }
  return null
}
