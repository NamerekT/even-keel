import { rmSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import { serverFixture, STANDARD } from '../test/server.fixture.js'
import type { ChainRules } from './chain/rules.js'
import type { ServerDeps } from './server-control.js'
import { SECRET_USE_PATH } from './secret-requests/exec.js'
import { projectFormDefaults, sharedFormDefaults } from './settings/expectations.fixture.js'
import type { ProjectForm, SharedForm } from './state.js'

let ended: () => Promise<void> = async () => {}
afterEach(() => ended())

async function serve(overrides: Partial<ServerDeps> = {}) {
  const { base, calls, publicDir, close } = await serverFixture(overrides)
  ended = async () => {
    await close()
    rmSync(publicDir, { recursive: true, force: true })
  }
  const post = (path: string, body: unknown) =>
    fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  return { base, calls, post }
}

const RULES: ChainRules = {
  active: ['Ready'],
  terminal: ['Shipped'],
  requiredLabels: ['chain'],
  excludedLabels: ['Manual'],
  requiredMilestones: ['v1.0'],
  excludedMilestones: ['Someday'],
}
const RULE_CASES = Object.entries(RULES) as [keyof ChainRules, string[]][]
const CI: SharedForm['ci'] = { guard: false, kinds: ['github'], waitMinutes: 15, recheckMain: false, fixTask: true, rerunFailed: false }
const PROTECTION: NonNullable<SharedForm['protection']> = { disabled: ['ownAddress'], claude: ['Bash(rm *)'], codex: [], copilot: [], opencode: [] }
const SHARES = { first: 60, late: 80, hard: 90 }

/** Every field the page's settings form sends, with a value that is not the default. */
const SHARED: Required<SharedForm> = {
  protection: PROTECTION,
  parallel: 4,
  brief: true,
  chain: RULES,
  provider: 'codex',
  profile: 'sol',
  accounts: { claude: 'claude-2' },
  execution: { claude: 'bypass' },
  cli: { claude: 'checked' },
  prompt: 'Answer in English.',
  language: 'ru',
  promptLanguage: 'ru',
  hiddenSkills: ['example-skill'],
  browserRisky: ['launch'],
  browserAskForeign: true,
  browserAskRisky: false,
  browserAskSend: false,
  browserAskFiles: false,
  browserVideo: true,
  cacheTtl: '1h',
  contextHandoffs: false,
  keepWarm: 5,
  chatSessions: 7,
  attachmentLimit: 40,
  defaultGit: false,
  setupPassed: ['tracker'],
  cliCheck: true,
  switchOnLimit: true,
  claudeResets: true,
  ci: CI,
  fillMilestone: true,
  landingHold: false,
  quietMinutes: 25,
  wakeMinutes: 0,
  allowedHosts: ['keel.example.com'],
  machinesAddress: 'hub.example.com',
  memoryMirror: 'https://forge.example.com/team/memory.git',
  dictation: { words: ['Acme'], fixes: [['Open Cart', 'OpenCode']], fillers: false },
  context: { warn: 40, danger: 70 },
  stats: { compare: { minTasks: 2, minSessions: 3, days: 14 }, moves: { old: 'new' }, otherBelow: 4, checkpointTokens: 150_000, checkpointShares: SHARES },
  updates: { check: false, notify: false },
  backup: { dir: '/srv/backup', keep: 3 },
} as never

const PROJECT: Omit<ProjectForm, 'ownRules'> = {
  name: 'Web shop',
  repo: '/srv/shop',
  tracker: 'github',
  trackerProject: 'octo-org/shop',
  slot: 2,
  color: 5,
  brief: false,
  chain: RULES,
  prompt: 'Run npm test.',
  promptLanguage: 'ru',
  cacheTtl: '1h',
  contextHandoffs: false,
  ci: CI,
  fillMilestone: true,
  landingHold: false,
  quietMinutes: 25,
  wakeMinutes: 0,
  branch: 'trunk',
  beforeStart: ['npm ci'],
  check: ['npm test'],
  afterGreen: ['npm run build'],
  remoteProfiles: { forgejo: 'own' },
  pullRequests: true,
  testProject: true,
  intakeLabel: 'intake',
  mergeInto: 'DEF',
  carryAgent: true,
  git: false,
  priority: 500,
  width: 3,
  componentLanes: true,
  componentRequired: true,
  sessionLabels: false,
  sessionComponents: false,
  continueCutOff: true,
  waitForTasks: true,
  browser: { own: ['shop.example.com'], allowed: ['docs.example.com'] },
  changelog: 'docs/CHANGELOG.md',
  standards: [STANDARD],
  profile: 'opus',
  provider: 'codex',
  accounts: { codex: 'codex-2' },
  checkpointTokens: 180_000,
  checkpointShares: SHARES,
  own: { cacheTtl: '1h' },
} as never

/** The form with the defaults of the fields `cases` names: the routes read no other. */
const defaultsOf = (cases: object, defaults: object): Record<string, unknown> =>
  Object.fromEntries(Object.entries(defaults).filter(([key]) => key in cases))

const FORMS = [
  { name: 'the shared settings', path: '/api/settings', sent: {}, call: ['shared'], values: SHARED, defaults: { ...defaultsOf(SHARED, sharedFormDefaults()), stats: withoutLeaks(sharedFormDefaults().stats) }, added: {} },
  { name: "a project's settings", path: '/api/project/settings', sent: { project: 'ABC' }, call: ['settings', 'ABC'], values: PROJECT, defaults: defaultsOf(PROJECT, projectFormDefaults()), added: { ownRules: [] } },
]

/** The Leaks norms have their own route, `leaks/norms`. */
function withoutLeaks({ leaks, ...stats }: SharedForm['stats'] & { leaks?: unknown }) {
  return stats
}

describe.each(FORMS)('$name reach the service field by field (BTN-2297)', ({ path, sent, call, values, defaults, added }) => {
  it('names every field the route passes on, each with a value that is not the default', async () => {
    const { calls, post } = await serve()
    expect((await post(path, { ...sent, ...values, base: defaults })).status).toBe(200)
    expect(calls).toEqual([[...call, { ...values, ...added }, { ...defaults, ...added }]])
    expect(Object.keys(calls[0]!.at(-2) as object).sort()).toEqual(Object.keys({ ...values, ...added }).sort())
    for (const [field, value] of Object.entries(values)) expect(defaults[field], field).not.toEqual(value)
  })

  it.each(Object.entries(values))('%s', async (field, value) => {
    const { calls, post } = await serve()
    expect((await post(path, { ...sent, ...defaults, [field]: value, base: defaults })).status).toBe(200)
    expect(calls).toEqual([[...call, { ...defaults, ...added, [field]: value }, { ...defaults, ...added }]])
  })

  it.each(RULE_CASES)('the rule %s alone', async (rule, value) => {
    const { calls, post } = await serve()
    const chain = { ...(defaults.chain as ChainRules), [rule]: value }
    expect((await post(path, { ...sent, ...defaults, chain, base: defaults })).status).toBe(200)
    expect(calls).toEqual([[...call, { ...defaults, ...added, chain }, { ...defaults, ...added }]])
  })

  it('takes rules without milestones, from a page open since before them', async () => {
    const { calls, post } = await serve()
    const { requiredMilestones, excludedMilestones, ...chain } = RULES
    expect((await post(path, { ...sent, ...defaults, chain, base: defaults })).status).toBe(200)
    expect(calls).toEqual([[...call, { ...defaults, ...added, chain: { ...chain, requiredMilestones: [], excludedMilestones: [] } }, { ...defaults, ...added }]])
  })
})

it('gives the shared settings a page did not know their defaults', async () => {
  const { calls, post } = await serve()
  const { protection, stats, ...defaults } = sharedFormDefaults()
  const known = ['parallel', 'brief', 'chain', 'provider', 'accounts', 'execution', 'cli', 'language', 'promptLanguage', 'hiddenSkills', 'allowedHosts', 'context'] as const
  const old = { ...Object.fromEntries(known.map((key) => [key, defaults[key]])), stats }
  expect((await post('/api/settings', { ...old, base: old })).status).toBe(200)
  const { cacheTtl, ...rest } = defaultsOf(SHARED, defaults)
  // `cacheTtl` is compared apart: the parser gives `DEFAULT_CACHE_TTL`, the form's own default is `null`.
  expect(calls).toEqual([['shared', expect.objectContaining({ ...rest, stats: withoutLeaks(stats) }), expect.objectContaining(rest)]])
  expect(cacheTtl).toBeNull()
})

const PARTIAL_RULES = [
  { name: "a feed's own rules", path: '/api/project/feed/rules', sent: { project: 'ABC', feed: 'feed-1' }, call: ['feedRules', 'ABC', 'feed-1'], cases: RULE_CASES },
  { name: "a tracker profile's rules", path: '/api/profiles/rules', sent: { id: 'p-1' }, call: ['profileRules', 'p-1'], cases: RULE_CASES.filter(([rule]) => !rule.endsWith('Milestones')) },
]

describe.each(PARTIAL_RULES)('$name (BTN-2297)', ({ path, sent, call, cases }) => {
  it.each(cases)('passes %s on alone', async (rule, value) => {
    const { calls, post } = await serve()
    expect((await post(path, { ...sent, rules: { [rule]: value } })).status).toBe(200)
    expect(calls).toEqual([[...call, { [rule]: value }]])
  })

  it('passes every rule on at once, and none when none is sent', async () => {
    const { calls, post } = await serve()
    const rules = Object.fromEntries(cases)
    expect((await post(path, { ...sent, rules })).status).toBe(200)
    expect((await post(path, { ...sent, rules: {} })).status).toBe(200)
    expect(calls).toEqual([[...call, rules], [...call, {}]])
  })

  it('takes null for a list of statuses only', async () => {
    const { calls, post } = await serve()
    expect((await post(path, { ...sent, rules: { active: null, terminal: null } })).status).toBe(200)
    expect(calls).toEqual([[...call, { active: null, terminal: null }]])
    expect((await post(path, { ...sent, rules: { excludedLabels: null } })).status).toBe(400)
  })
})

describe('routes behind an optional dependency (BTN-2297)', () => {
  it('answers "Admit" with the id of the machine let in', async () => {
    const asked: string[] = []
    const { post } = await serve({ machineRequests: { admit: async (request) => (asked.push(request), 'machine-1'), decline: () => {} } })
    const response = await post('/api/machines/admit', { request: 'request-1' })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ machine: 'machine-1' })
    expect(asked).toEqual(['request-1'])
  })

  it('refuses "Admit" where no machine can ask', async () => {
    const { post } = await serve({ machineRequests: undefined })
    const response = await post('/api/machines/admit', { request: 'request-1' })
    expect(response.status).toBe(400)
    expect((await response.json()).notice.code).toBe('machines.requestGone')
  })

  it("answers a mail receipt 204 for a session of the chain and 404 for any other", async () => {
    const told: unknown[] = []
    const { calls, post } = await serve({ mailReceipt: (id, receipt) => (told.push([id, receipt]), id === 'chain-session') })
    const receipt = { got: [{ event: 'PostToolUse', ids: [2] }], lost: ['ask-1'] }
    expect((await post('/api/sessions/chain-session/mail', receipt)).status).toBe(204)
    expect((await post('/api/sessions/by-hand/mail', receipt)).status).toBe(404)
    expect(told).toEqual([['chain-session', receipt], ['by-hand', receipt]])
    expect(calls).toEqual([])
  })

  it('gives a secret only to a POST on its own path', async () => {
    const { base, calls, post } = await serve()
    const body = { key: 'fake-key', name: 'TOKEN' }
    const response = await post(SECRET_USE_PATH, body)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ value: 'fake-secret' })
    expect(calls).toEqual([['secretUse', body]])
    await (await fetch(base + SECRET_USE_PATH)).arrayBuffer()
    expect((await post('/api/chain/start', { project: 'ABC' })).status).toBe(200)
    expect(await (await fetch(`${base}/api/state`)).json()).toEqual({ chain: [] })
    expect(calls).toEqual([['secretUse', body], ['start', 'ABC']])
  })

  it('knows no secret route where the service gives none', async () => {
    const { post } = await serve({ secretUse: undefined })
    expect((await post(SECRET_USE_PATH, {})).status).toBe(404)
  })
})
