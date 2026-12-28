import type { EvenKeelConfig } from '../config.js'
import type { ProjectForm, ProjectSettings, SharedForm } from '../state.js'

// Deliberately independent of the parser and registry: a wrong default must still fail their tests.
const common = {
  prompt: null,
  promptLanguage: 'en' as const,
  cacheTtl: null,
  contextHandoffs: true,
  protection: { disabled: [], claude: [], codex: [], copilot: [], opencode: [] },
  ci: { guard: true, kinds: ['forgejo', 'github', 'gitlab'], waitMinutes: null, recheckMain: true, fixTask: false, rerunFailed: true },
  fillMilestone: false,
  landingHold: true,
  quietMinutes: 10,
  wakeMinutes: 60,
  notices: {},
} satisfies Partial<ProjectSettings>

const shares = { first: 72, late: 85, hard: 95 }
const leaks = { startTokens: 40_000, rampTokens: 80_000, rereadShare: 10, loopRepeats: 3, overEstimate: 3, smallTaskMinutes: 10, hookTokens: 500, heavyTokens: 20_000, instructionBytes: 13_000, fileLines: 800, unusedShare: 5 }
const checkpoint = { checkpointTokens: null, checkpointShares: shares, leaks }
const chain = { active: null, terminal: null, requiredLabels: [], excludedLabels: [], requiredMilestones: [], excludedMilestones: [] }
const project: ProjectSettings = {
  ...common,
  branch: 'main',
  beforeStart: [],
  check: [],
  afterGreen: [],
  remoteProfiles: {},
  pullRequests: false,
  testProject: false,
  intakeLabel: null,
  mergeInto: null,
  carryAgent: false,
  git: true,
  milestoneOrder: [],
  priority: 1000,
  width: 1,
  componentLanes: false,
  componentRequired: false,
  sessionComponents: true,
  sessionLabels: true,
  notify: true,
  reports: {
    on: false,
    zone: null,
    day: { on: true, at: '08:00', from: '08:00', to: '08:00' },
    week: { on: false, day: 1, at: '08:00' },
    blocks: { waits: true, done: true, limits: true, code: true, red: false, cost: false },
  },
  continueCutOff: false,
  waitForTasks: false,
  slotCleanup: { clean: ['.temp/**'], keep: [] },
  browser: { own: [], allowed: [] },
  badge: null,
  changelog: 'CHANGELOG.md',
  standards: [],
  profile: null,
  provider: null,
  accounts: {},
  ...checkpoint,
  ownLeaks: {},
  ruleFiles: {},
  ownRuleFiles: {},
  own: {},
}

export const projectDefaults = (overrides: Partial<ProjectSettings> = {}): ProjectSettings => ({ ...structuredClone(project), ...overrides })

export function configDefaults(projects: Record<string, string> = {}): EvenKeelConfig {
  const each = <T>(value: (id: string, index: number) => T): Record<string, T> => Object.fromEntries(Object.keys(projects).map((id, index) => [id, structuredClone(value(id, index))]))
  return structuredClone({
    ...common,
    allowedHosts: [],
    machinesAddress: null,
    memoryMirror: null,
    dictation: { words: [], fixes: [], fillers: true },
    ruleFiles: {},
    notifications: { channels: [], quiet: { on: false, from: '23:00', to: '08:00', zone: null, urgent: false }, preview: 'full', resetDays: 3 },
    projects,
    keys: each((id) => id),
    names: {},
    rules: each(() => chain),
    ownRules: each(() => ({})),
    slots: {},
    colors: each((_, index) => index + 1),
    chain,
    trackers: each(() => 'github'),
    trackerProjects: {},
    feeds: {},
    moves: {},
    brief: null,
    briefs: each(() => null),
    settings: each(() => projectDefaults()),
    context: { warn: 50, danger: 80 },
    profiles: [],
    profile: null,
    provider: 'claude',
    accounts: { claude: 'global', codex: 'codex' },
    execution: { claude: 'auto', codex: 'sandbox' },
    cli: { claude: 'system', codex: 'system', opencode: 'system', copilot: 'system' },
    stats: { compare: { minTasks: 5, minSessions: 10, days: 7 }, moves: {}, otherBelow: 0, ...checkpoint },
    language: null,
    hiddenSkills: ['update-config', 'keybindings-help', 'fewer-permission-prompts', 'loop', 'schedule', 'init', 'claude-api', 'claude-in-chrome', 'plugin-authoring', 'artifact-design', 'artifact-diagramming', 'artifact-capabilities', 'dataviz', 'steward', 'ship-local', 'run', 'claude-approvals'],
    browserRisky: [
      'отправ*', 'послать', 'оплат*', 'заплат*', 'купить', 'заказать', 'оформить', 'пожертвовать', 'перевести деньги', 'списать', 'удал*', 'стереть', 'опублик*', 'разместить', 'подпис*', 'подтверд*', 'забронировать',
      'send', 'submit', 'pay', 'buy', 'order', 'purchase', 'checkout', 'check out', 'donate', 'transfer', 'withdraw', 'delete', 'remove', 'erase', 'publish', 'post', 'tweet', 'sign', 'subscribe', 'confirm', 'book now', 'place bid',
      'senden', 'absenden', 'abschicken', 'versenden', 'zahlen', 'bezahl*', 'zahlungspflichtig*', 'kaufen', 'bestell*', 'spenden', 'überweis*', 'lösch*', 'entfern*', 'veröffentlich*', 'posten', 'unterschreib*', 'unterzeichn*', 'signieren', 'abonnieren', 'bestätig*', 'buchen',
    ],
    browserAskForeign: false,
    browserVideo: false,
    browserAskRisky: true,
    browserAskSend: true,
    browserAskFiles: true,
    parallel: 1,
    keepWarm: 2,
    chatSessions: 3,
    cacheTrial: false,
    attachmentLimit: 25,
    defaultGit: null,
    setupPassed: [],
    cliCheck: false,
    switchOnLimit: false,
    claudeResets: false,
    updates: { check: true, notify: true },
    backup: { dir: null, keep: 14 },
    unattended: false,
    trimTools: true,
    homeShowTests: false,
    statsShowTests: false,
    tally: null,
  })
}

export const projectFormDefaults = (overrides: Partial<ProjectForm> = {}): ProjectForm => ({
  ...projectDefaults(), name: null, repo: 'C:\\abc', tracker: 'huly', trackerProject: null, slot: 0, color: 1,
  brief: null, chain: structuredClone(chain), ownRules: [], ...overrides,
})

export function sharedFormDefaults(): SharedForm {
  const { projects, keys, names, rules, ownRules, slots, colors, trackers, trackerProjects, feeds, moves, briefs, settings, unattended, trimTools, homeShowTests, statsShowTests, tally, cacheTrial, profiles, ...shared } = configDefaults()
  return shared
}
