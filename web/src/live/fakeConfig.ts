import { DEFAULT_RULES } from '../../../src/chain/rules.js'
import { fail, notice } from '../../../src/notice/notice.js'
import { DEFAULT_EXCEPT, INTERFACE_FILES } from '../../../src/projects/standards.js'
import type { RunProfile } from '../../../src/sessions/profiles.js'
import type { ConfigView, EvenKeelState, ProjectForm, SharedForm } from '../../../src/state.js'
import { DEFAULT_SHARES } from '../../../src/stats/checkpoint.js'
import { DEFAULT_LEAK_NORMS } from '../../../src/stats/leaks.js'
import type { TrackerVocabulary } from '../../../src/tracker/source.js'
import { GITHUB_PROFILE } from './fakeProfiles.js'
import { FAKE_SHARED_SWITCHES, fakeRuled } from './fakeRuleFiles.js'

/** The fake projects; the id of each is its key, so the fakes need no map between them. */
export const FAKE_PROJECTS = ['ABC', 'DEMO', 'XYZ', 'OPS']

/** The state's maps by the key of each project (`keys`): a key two projects share is shown with the name, as the service does. */
export function fakeProjectMaps(
  keys: Record<string, string> = Object.fromEntries(FAKE_PROJECTS.map((project) => [project, project])),
  names: Record<string, string | null> = {},
): Pick<EvenKeelState, 'projectKeys' | 'projectLabels' | 'taskPrefixes'> {
  const shared = (project: string) => Object.keys(keys).some((other) => other !== project && keys[other] === keys[project])
  const labels = Object.fromEntries(Object.entries(keys).map(([project, key]) => [project, shared(project) ? `${key} (${names[project] ?? project})` : key]))
  return { projectKeys: keys, projectLabels: labels, taskPrefixes: keys }
}

/** ABC and XYZ are clones of one repository; OPS has no remote. */
export const FAKE_REMOTES: EvenKeelState['remotes'] = {
  ABC: [{ id: 'git.example.com/john/app', path: 'john/app' }],
  DEMO: [{ id: 'git.example.com/john/demo', path: 'john/demo' }],
  XYZ: [
    { id: 'git.example.com/john/app', path: 'john/app' },
    { id: 'github.com/octo-org/app', path: 'octo-org/app' },
  ],
  OPS: [],
}

/** No profile has a token for DEMO's Forgejo remote, so it offers "Add profile"; OPS has no remote to open pull requests on. */
export const FAKE_PULL_READINESS: EvenKeelState['pullReadiness'] = {
  ABC: null,
  DEMO: notice('review.noToken', { remote: 'origin', kind: 'forgejo', web: 'https://git.example.com' }),
  XYZ: null,
  OPS: notice('review.noRemote', { project: 'OPS' }),
}

/** The fake's shared chain rules: one label of the user's own that the chain does not take. */
const FAKE_RULES = { ...DEFAULT_RULES, excludedLabels: ['Later'] }

/** What the fake tracker names for every project: some of it no fake task carries (`?vocabulary=none|fail`). */
export const FAKE_VOCABULARY: TrackerVocabulary = {
  statuses: [
    { name: 'Backlog', category: 'UnStarted' },
    { name: 'Todo', category: 'ToDo' },
    { name: 'In Progress', category: 'Active' },
    { name: 'In Review', category: 'Active' },
    { name: 'Done', category: 'Won' },
    { name: 'Canceled', category: 'Lost' },
    { name: 'Blocked', category: 'Active' },
  ],
  labels: ['Bug', 'Feature', 'Docs', 'Later', 'Question', 'Research', 'UI'],
  milestones: ['v1.0', 'v1.1', 'v2.0'],
  components: ['Server', 'UI'],
}

const CI_ALL: ProjectForm['ci'] = { guard: true, kinds: ['forgejo', 'github', 'gitlab'], waitMinutes: null, recheckMain: true, fixTask: false, rerunFailed: true }

/** The launch profiles of the fake (BTN-2104): one a level runs on, one a task names, one of each other agent. */
export const FAKE_LAUNCH_PROFILES: RunProfile[] = [
  { id: 'main', name: 'Основной', provider: 'claude', model: 'opus', effort: null, window: null, prompt: null },
  { id: 'deep', name: 'Глубокий', provider: 'claude', model: 'opus', effort: 'high', window: 300_000, prompt: 'Plan first, then change the code.' },
  { id: 'quick', name: 'Быстрый', provider: 'claude', model: 'haiku', effort: null, window: null, prompt: 'Keep answers short.' },
  { id: 'sol', name: 'Sol', provider: 'codex', model: 'gpt-6.1-sol', effort: 'high', window: null, prompt: null },
  { id: 'free', name: 'Бесплатный', provider: 'opencode', model: 'opencode/big-pickle', effort: null, window: null, prompt: null },
]

export const FAKE_SHARED: SharedForm = {
  parallel: 1,
  brief: null,
  chain: FAKE_RULES,
  provider: 'claude',
  profile: 'main',
  accounts: { claude: 'global', codex: 'codex' },
  execution: { claude: 'auto', codex: 'sandbox' },
  cli: { claude: 'checked', codex: 'checked', opencode: 'checked', copilot: 'checked' },
  prompt: null,
  language: null,
  promptLanguage: 'en',
  hiddenSkills: ['update-config', 'keybindings-help', 'loop', 'schedule', 'init'],
  browserRisky: ['отправ*', 'оплат*', 'удал*', 'send', 'pay', 'delete', 'publish', 'sign'],
  browserAskForeign: false,
  browserVideo: false,
  browserAskRisky: true,
  browserAskSend: true,
  browserAskFiles: true,
  cacheTtl: null,
  contextHandoffs: true,
  keepWarm: 2,
  chatSessions: 3,
  attachmentLimit: 25,
  backup: { dir: null, keep: 14 },
  defaultGit: null,
  setupPassed: [],
  cliCheck: false,
  switchOnLimit: false,
  claudeResets: false,
  allowedHosts: [],
  machinesAddress: null,
  memoryMirror: null,
  dictation: {
    words: ['Acme', 'Demo Shop', 'Kubernetes'],
    fixes: [['OpenCart', 'OpenCode'], ['опенкод', 'OpenCode'], ['гид хаб', 'GitHub'], ['тайпскрипт', 'TypeScript'], ['ворк три', 'worktree'], ['реакт', 'React'], ['пул реквест', 'pull request'], ['клод код', 'Claude Code'], ['эвен кил', 'Even Keel']],
    fillers: true,
  },
  context: { warn: 50, danger: 80 },
  stats: { compare: { minTasks: 5, minSessions: 10, days: 7 }, moves: {}, otherBelow: 0, checkpointTokens: null, checkpointShares: DEFAULT_SHARES, leaks: DEFAULT_LEAK_NORMS },
  updates: { check: true, notify: true },
  ci: CI_ALL,
  fillMilestone: false,
  landingHold: true,
  quietMinutes: 10,
  wakeMinutes: 60,
  ruleFiles: FAKE_SHARED_SWITCHES,
}

const project = (repo: string, change: Partial<ProjectForm>): ProjectForm => ({
  testProject: false,
  name: null,
  repo,
  branch: 'main',
  tracker: 'huly',
  trackerProject: null,
  slot: 0,
  color: null,
  brief: null,
  chain: FAKE_RULES,
  ownRules: [],
  prompt: null,
  beforeStart: [],
  check: [],
  afterGreen: [],
  ci: CI_ALL,
  remoteProfiles: {},
  pullRequests: false,
  git: true,
  intakeLabel: null,
  mergeInto: null,
  carryAgent: false,
  fillMilestone: false,
  landingHold: true,
  quietMinutes: 10,
  wakeMinutes: 60,
  changelog: 'CHANGELOG.md',
  standards: [],
  provider: null,
  profile: null,
  accounts: {},
  promptLanguage: 'en',
  cacheTtl: null,
  contextHandoffs: true,
  checkpointTokens: null,
  checkpointShares: DEFAULT_SHARES,
  own: {},
  ...fakeRuled({}),
  ...change,
})

export function fakeConfig(account?: string | null): ConfigView {
  return {
    shared: { ...FAKE_SHARED, brief: false, ...(account === 'opencodeCopilot' && { provider: 'opencode', profile: 'free', accounts: { ...FAKE_SHARED.accounts, opencode: 'opencode-2' } }) },
    profiles: FAKE_LAUNCH_PROFILES,
    projects: {
      ABC: project('D:/Projects/abc', { color: 1, name: 'Storefront', brief: false, prompt: 'Run npm test before merging.', beforeStart: ['npm ci'], fillMilestone: true, own: { fillMilestone: true },
        ...fakeRuled({ 'user:comments.md': { strict: false }, 'user:language.md': { on: false } }),
        standards: [{ doc: 'docs/design.md', files: INTERFACE_FILES, except: DEFAULT_EXCEPT, shots: true }, { doc: 'docs/api-style.md', files: ['src/api/**/*.ts'], except: [], shots: false }],
        browser: { own: ['staging.example.com'], allowed: ['docs.example.org', 'fonts.example.net'] } }),
      DEMO: project('D:/Projects/demo', {
        testProject: true,
        color: 2,
        branch: 'master',
        tracker: 'github',
        trackerProject: 'octo-org/demo',
        afterGreen: ['npm run build', 'pwsh -File service/restart.ps1'],
        ci: { guard: true, kinds: ['github'], waitMinutes: 15, recheckMain: true, fixTask: true, rerunFailed: true },
        promptLanguage: 'ru',
        checkpointTokens: 180_000,
        ...fakeRuled({ 'user:comments.md': { shots: true }, 'project:api.md': { strict: true, except: ['src/api/generated/**'] } }),
        own: { 'ci.kinds': ['github'], 'ci.waitMinutes': 15, 'ci.fixTask': true, promptLanguage: 'ru', 'stats.checkpointTokens': 180_000 },
      }),
      XYZ: project('D:/Projects/xyz', {
        ...{ color: 3, slot: 2, chain: { ...FAKE_RULES, requiredLabels: ['Auto'], terminal: ['Done', 'Canceled', 'Wont do'] }, ownRules: ['requiredLabels', 'terminal'], provider: 'codex', profile: 'sol', remoteProfiles: { github: GITHUB_PROFILE } },
        checkpointShares: { first: 65, late: 80, hard: 90 },
        own: { 'stats.checkpointShares.first': 65, 'stats.checkpointShares.late': 80, 'stats.checkpointShares.hard': 90 },
      }),
      OPS: project('D:/Projects/ops', { color: 4, beforeStart: ['npm ci'], check: ['npm run typecheck', 'npm test'], ci: { guard: false, kinds: [], waitMinutes: 0, recheckMain: false, fixTask: false, rerunFailed: false },
        own: { 'ci.guard': false, 'ci.kinds': [], 'ci.waitMinutes': 0, 'ci.recheckMain': false },
      }),
    },
    trackers: [
      { name: 'builtin', title: 'Even Keel', projectKey: null },
      { name: 'huly', title: 'Huly', projectKey: { key: 'huly', example: 'ABC', optional: true, alias: true }, imports: true },
      { name: 'github', title: 'GitHub', projectKey: { key: 'github', example: 'octo-org/example', optional: false, alias: false }, imports: true },
      { name: 'linear', title: 'Linear', projectKey: { key: 'linear', example: 'Web app', optional: true, alias: false }, imports: true },
      { name: 'gitlab', title: 'GitLab', projectKey: { key: 'gitlab', example: 'group/subgroup/app', optional: false, alias: false }, imports: true },
      { name: 'jira', title: 'Jira', projectKey: null, imports: true },
      { name: 'forgejo', title: 'Forgejo', projectKey: { key: 'forgejo', example: 'owner/name', optional: false, alias: false }, imports: true },
    ],
    feeds: {
      ABC: [
        { id: 'feed-abc-gh', tracker: 'github', key: 'ABCGH', place: 'octo-org/storefront-ideas' },
        { id: 'feed-abc-lin', tracker: 'linear', key: 'WEB', place: 'Web app', chain: { terminal: ['Done', 'Canceled', 'Duplicate'] } },
      ],
    },
    trackerLocked: ['ABC', 'DEMO', 'feed-abc-gh'],
  }
}

/** `?config=edited`, a few seconds after the page opens — the file edited by hand under the forms: ABC's prompt and branch, the shared launch profile. */
export const fakeHandEdit = (config: ConfigView): ConfigView => {
  const abc = config.projects.ABC!
  return {
    ...config,
    shared: { ...config.shared, profile: 'quick' },
    projects: { ...config.projects, ABC: { ...abc, branch: 'trunk', prompt: 'Run npm test and npm run lint before merging.' } },
  }
}

/** What the service would save: the form as it came, lines trimmed; an empty repository path is refused, as the service does. */
export function fakeSettingsCommand(state: EvenKeelState, name: string, body: Record<string, unknown>): EvenKeelState | null {
  const lines = (list: unknown) => (list as string[]).map((line) => line.trim()).filter((line) => line !== '')
  const { base: _base, ...sent } = body
  if (name === 'settings') {
    // The page's language follows the setting at once, as the service's state does.
    const shared: SharedForm = { ruleFiles: state.config.shared.ruleFiles, ...(sent as unknown as SharedForm) }
    return { ...state, language: shared.language, config: { ...state.config, shared } }
  }
  if (name !== 'project/settings') return null
  const { project: key, ...form } = sent as unknown as ProjectForm & { project: string }
  if (form.repo.trim() === '') throw fail('config.repoEmpty', { key })
  const prompt = form.prompt?.trim() ?? ''
  const title = form.name?.trim() ?? ''
  const { ruleFiles, ownRuleFiles } = state.config.projects[key] ?? {}
  const saved: ProjectForm = {
    ruleFiles,
    ownRuleFiles,
    ...form,
    name: title === '' ? null : title,
    prompt: prompt === '' ? null : prompt,
    beforeStart: lines(form.beforeStart),
    check: lines(form.check),
    afterGreen: lines(form.afterGreen),
  }
  return { ...state, config: { ...state.config, projects: { ...state.config.projects, [key]: saved } } }
}
