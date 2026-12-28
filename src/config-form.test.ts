import { describe, expect, it } from 'vitest'
import { formsOf, trackerChoices, withFeed, withFeedRules, withNewProject, withoutFeed, withoutProject, withProjectForm, withRunAccount, withReplacedAccount, withSharedAccount, withExecution, withSharedForm, withUpdates, withSwitches, withNotice, withRuleFile, withNotifications, withNotifyProject, withReports, withSavedMilestoneOrder, withRenamedLabel, withRenamedMilestone, withBadge, withLeakNorms, withTally, yieldedMilestones } from './config-form.js'
import { parseConfig, runSettings } from './config.js'
import type { AccountHome } from './account/homes.js'
import { ModelsDev } from './agent/models-dev.js'
import { MODELS_DEV } from './agent/models-dev.fixture.js'
import { wireModelNames, type NamesContext } from './service/model-names.js'
import type { ProjectDraft, ProjectForm, SharedForm } from './state.js'

/** The launch's own word on what an account folder can not run, over a fake set of folders with no lists read. */
function refusals(catalogue: Iterable<unknown> = MODELS_DEV) {
  const homes = ['work', 'second', 'codex', 'copilot'].map((key) => ({ key, agent: key === 'work' || key === 'second' ? 'claude' : key, dir: '' }) as AccountHome)
  return wireModelNames({
    homes: { list: () => homes, find: (key: string) => homes.find((home) => home.key === key) },
    models: { kept: () => null, missing: () => null, readLater: () => undefined },
    modelsDev: { current: new ModelsDev([...catalogue] as never) },
    machineChanged: () => {},
  } as unknown as NamesContext)
}

const formOf = (raw: Record<string, unknown>, project: string): ProjectForm => formsOf(parseConfig(raw)).projects[project]!
const sharedOf = (raw: Record<string, unknown>): SharedForm => formsOf(parseConfig(raw)).shared
/** On Huly unless the fields name another tracker: a project's tracker is its own (BTN-345). */
const abc = (fields: Record<string, unknown> = {}) => ({ id: 'id-abc', key: 'ABC', tracker: 'huly', repo: 'C:\\abc', ...fields })
const xyz = (fields: Record<string, unknown> = {}) => ({ id: 'id-xyz', key: 'XYZ', tracker: 'huly', repo: 'C:\\xyz', ...fields })

describe('formsOf', () => {
  it('fills a project in with what it inherits', () => {
    const raw = { brief: false, chain: { requiredLabels: ['Auto'] }, projects: [abc({ tracker: 'github', github: 'octo-org/abc', slot: true })] }
    expect(formOf(raw, 'id-abc')).toMatchObject({
      repo: 'C:\\abc',
      branch: 'main',
      tracker: 'github',
      trackerProject: 'octo-org/abc',
      slot: 1,
      brief: false,
      chain: { active: null, terminal: null, requiredLabels: ['Auto'], excludedLabels: [] },
    })
    expect(formOf({ projects: [abc()] }, 'id-abc')).toMatchObject({ name: null, tracker: 'huly', trackerProject: null, slot: 0, brief: null })
  })

  it('names the project key of each tracker, the built-in one first, and those that import a whole history', () => {
    expect(trackerChoices()).toEqual([
      { name: 'builtin', title: 'Even Keel', projectKey: null },
      { name: 'huly', title: 'Huly', projectKey: { key: 'huly', example: 'ABC', optional: true, alias: true }, imports: true },
      { name: 'github', title: 'GitHub', projectKey: { key: 'github', example: 'octo-org/example', optional: false, alias: false }, imports: true },
      { name: 'linear', title: 'Linear', projectKey: { key: 'linear', example: 'Web app', optional: true, alias: false }, imports: true },
      { name: 'gitlab', title: 'GitLab', projectKey: { key: 'gitlab', example: 'group/subgroup/project', optional: false, alias: false }, imports: true },
      { name: 'jira', title: 'Jira', projectKey: null, imports: true },
      { name: 'forgejo', title: 'Forgejo', projectKey: { key: 'forgejo', example: 'owner/name', optional: false, alias: false }, imports: true },
    ])
  })
})

describe('withProjectForm', () => {
  it('writes only what differs from what the project inherits, into the entry with the id', () => {
    const raw = { tracker: 'huly', projects: [abc(), xyz()], custom: 1 }
    const form: ProjectForm = {
      ...formOf(raw, 'id-abc'),
      repo: ' D:\\abc ',
      branch: 'master',
      tracker: 'github',
      trackerProject: 'octo-org/abc',
      slot: 3,
      brief: false,
      chain: { active: ['Todo', ' '], terminal: [], requiredLabels: [], excludedLabels: [] },
    }
    const next = withProjectForm(raw, 'id-abc', form, formOf(raw, 'id-abc'))
    expect(next).toEqual({
      tracker: 'huly',
      projects: [
        abc({ repo: 'D:\\abc', branch: 'master', slot: 3, tracker: 'github', brief: false, chain: { active: ['Todo'] }, github: 'octo-org/abc' }),
        xyz(),
      ],
      custom: 1,
    })
    expect(parseConfig(next).slots['id-abc']).toBe(3)
  })

  it('keeps keys the form leaves as they were, even when they repeat the shared value', () => {
    const entry = abc({ tracker: 'huly', slot: true, chain: { excludedLabels: ['Manual', 'Вручную'] } })
    const raw = { projects: [entry] }
    const form = { ...formOf(raw, 'id-abc'), prompt: 'Hi.' }
    expect(withProjectForm(raw, 'id-abc', form, formOf(raw, 'id-abc'))).toEqual({ projects: [{ ...entry, prompt: 'Hi.' }] })
  })

  it('removes the keys that go back to what is inherited, and the project key of the tracker left', () => {
    const raw = { brief: false, projects: [abc({ tracker: 'github', github: 'octo-org/abc', brief: true, slot: 2, chain: { requiredLabels: ['Auto'] } })] }
    const form: ProjectForm = { ...formOf(raw, 'id-abc'), tracker: 'huly', trackerProject: null, brief: false, slot: 0, chain: { active: null, terminal: null, requiredLabels: [], excludedLabels: [] } }
    expect(withProjectForm(raw, 'id-abc', form, formOf(raw, 'id-abc'))).toEqual({ brief: false, projects: [abc()] })
  })

  it('writes the tracker it moves to even when it is the default, so that no later default moves the project (BTN-345)', () => {
    const raw = { projects: [abc({ tracker: 'linear' })] }
    const form: ProjectForm = { ...formOf(raw, 'id-abc'), tracker: 'github', trackerProject: 'octo-org/abc' }
    expect(withProjectForm(raw, 'id-abc', form, formOf(raw, 'id-abc'))).toEqual({ projects: [abc({ tracker: 'github', github: 'octo-org/abc' })] })
  })

  it('writes null for statuses by category over a shared list', () => {
    const raw = { chain: { terminal: ['Done'] }, projects: [abc()] }
    const form = { ...formOf(raw, 'id-abc'), chain: { ...formOf(raw, 'id-abc').chain, terminal: [] } }
    const next = withProjectForm(raw, 'id-abc', form, formOf(raw, 'id-abc'))
    expect(next.projects).toEqual([abc({ chain: { terminal: null } })])
    expect(parseConfig(next).rules['id-abc']?.terminal).toBeNull()
  })

  it('names the rule keys the project sets itself', () => {
    expect(formOf({ chain: { requiredLabels: ['Auto'] }, projects: [abc({ chain: { terminal: ['Done'] } })] }, 'id-abc').ownRules).toEqual(['terminal'])
  })

  it("shows the main tracker's own status moves, none when it sets none", () => {
    expect(formOf({ projects: [abc({ statusMoves: { review: 'In Review' } })] }, 'id-abc').moves).toEqual({ review: 'In Review' })
    expect(formOf({ projects: [abc()] }, 'id-abc')).not.toHaveProperty('moves')
  })

  it('compares a changed rule with what the project inherits from its profile', () => {
    const raw = { chain: { active: ['Todo'] }, projects: [abc()] }
    const base = { ...formOf(raw, 'id-abc'), chain: { ...formOf(raw, 'id-abc').chain, active: ['Ready'] } }
    const shared = { ...base, chain: { ...base.chain, active: ['Todo'] } }
    expect(withProjectForm(raw, 'id-abc', shared, base, { active: ['Ready'] }).projects).toEqual([abc({ chain: { active: ['Todo'] } })])
    const own = { projects: [abc({ chain: { active: ['Mine'] } })] }
    const back = { ...formOf(own, 'id-abc'), chain: { ...formOf(own, 'id-abc').chain, active: ['Ready'] } }
    expect(withProjectForm(own, 'id-abc', back, formOf(own, 'id-abc'), { active: ['Ready'] }).projects).toEqual([abc()])
  })

  it('leaves a hand edit of the file alone where the form kept the value it started from', () => {
    const base = formOf({ projects: [abc()] }, 'id-abc')
    const entry = abc({ prompt: 'Hand.', slot: 2, branch: 'trunk', ci: { waitMinutes: 5 }, commands: { check: ['npm test'] } })
    const form: ProjectForm = { ...base, beforeStart: ['npm ci'], brief: false }
    expect(withProjectForm({ projects: [entry] }, 'id-abc', form, base)).toEqual({
      projects: [{ ...entry, commands: { check: ['npm test'], beforeStart: ['npm ci'] }, brief: false }],
    })
  })

  it('shows the color a project ends up with and writes a changed one as its own', () => {
    const raw = { projects: [abc(), xyz({ color: 1 })] }
    expect(formOf(raw, 'id-abc').color).toBe(2)
    expect(formOf({ projects: Array.from({ length: 9 }, (_, index) => abc({ id: `id-${index}`, key: `P${index}` })) }, 'id-8').color).toBeNull()
    const next = withProjectForm(raw, 'id-abc', { ...formOf(raw, 'id-abc'), color: 5 }, formOf(raw, 'id-abc'))
    expect(next.projects).toEqual([abc({ color: 5 }), xyz({ color: 1 })])
    expect(withProjectForm(raw, 'id-abc', { ...formOf(raw, 'id-abc'), prompt: 'Hi.' }, formOf(raw, 'id-abc')).projects).toEqual([abc({ prompt: 'Hi.' }), xyz({ color: 1 })])
  })

  it('writes an own color of a project and shows it back', () => {
    const raw = { projects: [abc(), xyz({ color: 1 })] }
    const next = withProjectForm(raw, 'id-abc', { ...formOf(raw, 'id-abc'), color: '#1a2b3c' }, formOf(raw, 'id-abc'))
    expect(next.projects).toEqual([abc({ color: '#1a2b3c' }), xyz({ color: 1 })])
    expect(formOf(next, 'id-abc').color).toBe('#1a2b3c')
  })

  it('writes a field changed both in the form and in the file over the file', () => {
    const base = formOf({ projects: [abc()] }, 'id-abc')
    const form: ProjectForm = { ...base, prompt: 'Mine.', slot: 4 }
    expect(withProjectForm({ projects: [abc({ prompt: 'Hand.', slot: 2 })] }, 'id-abc', form, base)).toEqual({ projects: [abc({ prompt: 'Mine.', slot: 4 })] })
  })

  it('writes the name of a project trimmed, and removes it when emptied', () => {
    const raw = { projects: [abc()] }
    const named = withProjectForm(raw, 'id-abc', { ...formOf(raw, 'id-abc'), name: '  Web shop ' }, formOf(raw, 'id-abc'))
    expect(named).toEqual({ projects: [abc({ name: 'Web shop' })] })
    expect(formOf(named, 'id-abc').name).toBe('Web shop')
    expect(withProjectForm(named, 'id-abc', { ...formOf(named, 'id-abc'), name: ' ' }, formOf(named, 'id-abc'))).toEqual({ projects: [abc()] })
  })

  it('takes each key Even Keel sets too from the project when it has one, else from the shared value', () => {
    const raw = {
      ci: { waitMinutes: 15, fixTask: true, kinds: ['github'] },
      fillMilestone: true,
      promptLanguage: 'ru',
      cacheTtl: '1h',
      stats: { checkpointTokens: 220_000 },
      projects: [abc({ ci: { waitMinutes: null, guard: false }, promptLanguage: 'en', stats: { checkpointTokens: 160_000 } }), xyz()],
    }
    const config = parseConfig(raw)
    expect(config.settings['id-abc']).toMatchObject({
      ci: { guard: false, kinds: ['github'], waitMinutes: null, recheckMain: true, fixTask: true },
      fillMilestone: true,
      promptLanguage: 'en',
      cacheTtl: '1h',
      checkpointTokens: 160_000,
      own: { 'ci.guard': false, 'ci.waitMinutes': null, promptLanguage: 'en', 'stats.checkpointTokens': 160_000 },
    })
    expect(config.settings['id-xyz']).toMatchObject({ ci: { guard: true, waitMinutes: 15, fixTask: true }, promptLanguage: 'ru', checkpointTokens: 220_000, own: {} })
  })

  it('writes an own value set back to "as shared" as a removed key, leaving the other own keys', () => {
    const raw = { ci: { waitMinutes: 15 }, projects: [abc({ ci: { waitMinutes: 5, guard: false }, cacheTtl: '5m' })] }
    const base = formOf(raw, 'id-abc')
    const form: ProjectForm = { ...base, own: { 'ci.guard': false, cacheTtl: '5m', fillMilestone: true } }
    expect(withProjectForm(raw, 'id-abc', form, base).projects).toEqual([abc({ ci: { guard: false }, cacheTtl: '5m', fillMilestone: true })])
  })

  it('refuses a project the config does not know', () => {
    const raw = { projects: [abc()] }
    expect(() => withProjectForm(raw, 'id-xyz', formOf(raw, 'id-abc'), formOf(raw, 'id-abc'))).toThrow(/id-xyz/)
  })
})

describe('withSharedForm', () => {
  it('writes what differs from the defaults and removes what goes back to them', () => {
    const profiles = ['p-1', 'p-2'].map((id) => ({ id, name: id, provider: null, model: null, effort: null, window: null, prompt: null }))
    const raw = { projects: [abc()], profiles, profile: 'p-1', accounts: { claude: 'work' }, hiddenSkills: ['a'], custom: true, stats: { compare: { days: 14 }, extra: 1 } }
    const form: SharedForm = {
      ...sharedOf(raw),
      parallel: 2,
      profile: 'p-2',
      accounts: { claude: 'global', codex: ' codex-2 ' },
      execution: { codex: 'bypass' },
      hiddenSkills: formsOf(parseConfig({ projects: [] })).shared.hiddenSkills,
      language: 'ru',
      promptLanguage: 'ru',
      allowedHosts: [' Box.Example.com '],
      context: { warn: 60, danger: 80 },
      chain: { active: null, terminal: null, requiredLabels: ['Auto'], excludedLabels: [] },
      stats: { ...sharedOf(raw).stats, compare: { minTasks: 5, minSessions: 10, days: 7 }, otherBelow: 2 },
      ci: { ...sharedOf(raw).ci, kinds: ['github'], waitMinutes: 15 },
      fillMilestone: true,
    }
    expect(withSharedForm(raw, form, sharedOf(raw))).toEqual({
      projects: [abc()],
      custom: true,
      parallel: 2,
      profiles,
      profile: 'p-2',
      accounts: { codex: 'codex-2' },
      execution: { codex: 'bypass' },
      language: 'ru',
      allowedHosts: ['box.example.com'],
      context: { warn: 60 },
      chain: { requiredLabels: ['Auto'] },
      stats: { extra: 1, otherBelow: 2 },
      ci: { kinds: ['github'], waitMinutes: 15 },
      fillMilestone: true,
    })
  })

  it("writes Even Keel's prompt trimmed, removes a blank one and keeps a project's own", () => {
    const raw = { projects: [abc({ prompt: 'Own.' })] }
    const set = withSharedForm(raw, { ...sharedOf(raw), prompt: ' # Rules\n\n- Be brief. ' }, sharedOf(raw))
    expect(set).toEqual({ projects: [abc({ prompt: 'Own.' })], prompt: '# Rules\n\n- Be brief.' })
    expect(formsOf(parseConfig(set)).projects['id-abc']?.prompt).toBe('Own.')
    expect(withSharedForm(set, { ...sharedOf(set), prompt: ' ' }, sharedOf(set))).toEqual(raw)
  })

  it("writes the Git step's answer for new projects and removes it when set back to not asked (BTN-886)", () => {
    const raw = { projects: [abc()] }
    const off = withSharedForm(raw, { ...sharedOf(raw), defaultGit: false }, sharedOf(raw))
    expect(off).toEqual({ projects: [abc()], defaultGit: false })
    expect(parseConfig(off).defaultGit).toBe(false)
    expect(parseConfig(withSharedForm(off, { ...sharedOf(off), defaultGit: true }, sharedOf(off))).defaultGit).toBe(true)
    expect(withSharedForm(off, { ...sharedOf(off), defaultGit: null }, sharedOf(off))).toEqual(raw)
  })

  it('keeps shared keys the form leaves as they were', () => {
    const raw = { projects: [], models: { claude: 'opus' }, parallel: 1, promptLanguage: 'en' }
    expect(withSharedForm(raw, sharedOf(raw), sharedOf(raw))).toEqual(raw)
  })

  it('leaves a hand edit of the file alone and writes a field changed in both over it', () => {
    const base = sharedOf({ projects: [] })
    const edited = { projects: [], model: 'opus', parallel: 2, chain: { requiredLabels: ['Auto'] } }
    const form: SharedForm = { ...base, parallel: 3, chain: { ...base.chain, excludedLabels: ['Later'] } }
    expect(withSharedForm(edited, form, base)).toEqual({ projects: [], model: 'opus', parallel: 3, chain: { requiredLabels: ['Auto'], excludedLabels: ['Later'] } })
  })

  it('writes the update switches', () => {
    const raw = { projects: [], updates: { notify: false } }
    const base = sharedOf(raw)
    expect(base.updates).toEqual({ check: true, notify: false })
    expect(withSharedForm(raw, { ...base, updates: { check: false, notify: true } }, base)).toEqual({ projects: [], updates: { check: false } })
    expect(withSharedForm({ projects: [], updates: { check: false } }, { ...base, updates: { check: true, notify: true } }, base)).toEqual({ projects: [] })
  })
})

describe('withUpdates', () => {
  it('sets the given update settings and removes what goes back to the defaults', () => {
    expect(withUpdates({ projects: [] }, { check: false })).toEqual({ projects: [], updates: { check: false } })
    expect(withUpdates({ projects: [], updates: { check: false } }, { notify: false })).toEqual({ projects: [], updates: { check: false, notify: false } })
    expect(withUpdates({ projects: [], updates: { notify: false } }, { notify: true })).toEqual({ projects: [] })
  })
})

describe('withSwitches', () => {
  it('sets the chain switches and removes what goes back to the defaults', () => {
    expect(withSwitches({ projects: [] }, { unattended: true })).toEqual({ projects: [], unattended: true })
    expect(withSwitches({ projects: [], unattended: true }, { trimTools: false })).toEqual({ projects: [], unattended: true, trimTools: false })
    expect(withSwitches({ projects: [], unattended: true, trimTools: false }, { unattended: false, trimTools: true })).toEqual({ projects: [] })
  })

  it('sets the switches of test projects in the projects list and on /stats, each on its own', () => {
    expect(withSwitches({ projects: [] }, { homeShowTests: true })).toEqual({ projects: [], homeShowTests: true })
    expect(withSwitches({ projects: [], homeShowTests: true }, { statsShowTests: true })).toEqual({ projects: [], homeShowTests: true, statsShowTests: true })
    expect(withSwitches({ projects: [], homeShowTests: true, statsShowTests: true }, { homeShowTests: false })).toEqual({ projects: [], statsShowTests: true })
  })
})

describe('withNotice', () => {
  it('turns a kind off for Even Keel and back, its default leaving no row (BTN-759)', () => {
    const off = withNotice({ projects: [] }, null, 'cli.versions', false)
    expect(off).toEqual({ projects: [], notices: { 'cli.versions': false } })
    expect(withNotice(off, null, 'cli.versions', true)).toEqual({ projects: [] })
    expect(parseConfig(off).notices).toEqual({ 'cli.versions': false })
  })

  it('gives a project its own value over Even Keel\'s, and null takes it back', () => {
    const own = withNotice({ projects: [abc()], notices: { 'protection.remote': false } }, 'id-abc', 'protection.remote', true)
    expect(own.projects).toEqual([abc({ notices: { 'protection.remote': true } })])
    const config = parseConfig(own)
    expect(config.notices).toEqual({ 'protection.remote': false })
    expect(config.settings['id-abc']!.notices).toEqual({ 'protection.remote': true })
    expect(withNotice(own, 'id-abc', 'protection.remote', null).projects).toEqual([abc()])
  })

  it('refuses a kind a project cannot turn off, and a kind that is none', () => {
    expect(() => parseConfig({ projects: [abc({ notices: { 'cli.versions': false } })] })).toThrow('ABC.notices.cli.versions is no notice that can be turned off here')
    expect(() => parseConfig({ projects: [], notices: { 'chain.paused': false } })).toThrow('notices.chain.paused is no notice')
  })
})

describe('withRuleFile', () => {
  const shared = { place: 'user', file: 'ts/style.md' } as const
  const own = { place: 'project', file: 'api.md' } as const

  it('keeps only what Even Keel changed, and a project\'s own over it field by field (BTN-2183)', () => {
    const strict = withRuleFile({ projects: [abc()] }, null, shared, { strict: true, except: [' *.test.ts '] })
    expect(strict).toEqual({ projects: [abc()], ruleFiles: { 'user:ts/style.md': { strict: true, except: ['*.test.ts'] } } })
    const off = withRuleFile(strict, 'id-abc', shared, { strict: false })
    expect(off.projects).toEqual([abc({ ruleFiles: { 'user:ts/style.md': { strict: false } } })])
    const config = parseConfig(off)
    expect(config.ruleFiles).toEqual({ 'user:ts/style.md': { strict: true, except: ['*.test.ts'] } })
    expect(config.settings['id-abc']).toMatchObject({ ruleFiles: { 'user:ts/style.md': { strict: false, except: ['*.test.ts'] } }, ownRuleFiles: { 'user:ts/style.md': { strict: false } } })
    expect(formsOf(config).shared.ruleFiles).toEqual(config.ruleFiles)
    expect(withRuleFile(withRuleFile(off, 'id-abc', shared, { strict: null }), null, shared, { strict: false, except: [] })).toEqual({ projects: [abc()] })
  })

  it('keeps the switches of a project\'s rule with the project', () => {
    const off = withRuleFile({ projects: [abc()] }, 'id-abc', own, { on: false })
    expect(off.projects).toEqual([abc({ ruleFiles: { 'project:api.md': { on: false } } })])
    expect(withRuleFile(off, 'id-abc', own, { on: true }).projects).toEqual([abc()])
  })

  it('survives a save of the forms, which do not send the switches', () => {
    const raw = withRuleFile({ projects: [abc({ ruleFiles: { 'project:api.md': { on: false } } })] }, null, shared, { strict: true })
    const { projects, shared: defaults } = formsOf(parseConfig(raw))
    const { ruleFiles, ownRuleFiles, ...form } = projects['id-abc']!
    const { ruleFiles: own, ...sharedForm } = defaults
    const saved = withSharedForm(withProjectForm(raw, 'id-abc', { ...form, prompt: 'Hi.' }, form), { ...sharedForm, parallel: 2 }, sharedForm)
    expect(saved).toMatchObject({ parallel: 2, ruleFiles: own, projects: [{ prompt: 'Hi.', ruleFiles: ownRuleFiles }] })
    expect(ruleFiles).toEqual({ ...own, ...ownRuleFiles })
  })

  it('refuses a project\'s rule for Even Keel, a path out of the folder and a field of another kind', () => {
    expect(() => parseConfig({ projects: [], ruleFiles: { 'project:api.md': { on: false } } })).toThrow('ruleFiles["project:api.md"]')
    expect(() => parseConfig({ projects: [abc({ ruleFiles: { 'user:../a.md': { on: false } } })] })).toThrow('ABC.ruleFiles["user:../a.md"]')
    expect(() => parseConfig({ projects: [], ruleFiles: { 'user:a.md': { on: 'no' } } })).toThrow('ruleFiles["user:a.md"]')
  })
})

describe('withNotifications', () => {
  const channel = { id: 'ch-1', kind: 'ntfy', name: 'Phone', address: 'ntfy.example.com/topic', events: ['ask', 'red'] }

  it('writes the whole key, and the defaults leave no row (BTN-123)', () => {
    const settings = { ...parseConfig({ projects: [] }).notifications, channels: [channel] }
    const raw = withNotifications({ projects: [] }, settings)
    expect(parseConfig(raw).notifications.channels).toEqual([channel])
    expect(withNotifications(raw, parseConfig({ projects: [] }).notifications)).toEqual({ projects: [] })
  })

  it('refuses settings the key does not take', () => {
    const settings = { ...parseConfig({ projects: [] }).notifications, preview: 'loud' as never }
    expect(() => withNotifications({ projects: [] }, settings)).toThrow()
  })
})

describe('withNotifyProject', () => {
  it('turns a project\'s notifications off and back on, on leaving no row (BTN-123)', () => {
    const off = withNotifyProject({ projects: [abc()] }, 'id-abc', false)
    expect(off.projects).toEqual([abc({ notify: false })])
    expect(parseConfig(off).settings['id-abc']!.notify).toBe(false)
    expect(withNotifyProject(off, 'id-abc', true).projects).toEqual([abc()])
  })
})

describe('withReports', () => {
  it('writes the project\'s reports whole; off and as they come, they leave no row (BTN-2430)', () => {
    const base = parseConfig({ projects: [abc()] }).settings['id-abc']!.reports!
    const on = withReports({ projects: [abc()] }, 'id-abc', { ...base, on: true, zone: 'Europe/Kyiv' })
    expect(parseConfig(on).settings['id-abc']!.reports).toEqual({ ...base, on: true, zone: 'Europe/Kyiv' })
    expect(withReports(on, 'id-abc', { ...base, zone: 'Europe/Kyiv' }).projects).toEqual([abc()])
  })

  it('keeps what a person set while the reports are off', () => {
    const base = parseConfig({ projects: [abc()] }).settings['id-abc']!.reports!
    const off = { ...base, zone: 'Europe/Kyiv', week: { on: true, day: 5, at: '18:00' } }
    expect(parseConfig(withReports({ projects: [abc()] }, 'id-abc', off)).settings['id-abc']!.reports).toEqual(off)
  })
})

describe('withBadge', () => {
  it('writes the project\'s badge as the dialog sends it, address and name trimmed, and null drops the row (BTN-917)', () => {
    const own = withBadge({ projects: [abc(), xyz()] }, 'id-abc', { on: true, url: ' https://badge.example.com ', slug: ' ABC ', fields: ['context', 'chain'] })
    const config = parseConfig(own)
    expect(config.settings['id-abc']!.badge).toEqual({ on: true, url: 'https://badge.example.com', slug: 'abc', fields: ['context', 'chain'] })
    expect(config.settings['id-xyz']!.badge).toBeNull()
    expect(withBadge(own, 'id-abc', null).projects).toEqual([abc(), xyz()])
  })

  it('refuses a badge the config would not read', () => {
    expect(() => withBadge({ projects: [abc()] }, 'id-abc', { on: true, url: 'badge.example.com', slug: 'abc', fields: [] })).toThrow()
  })
})

describe('withLeakNorms', () => {
  it('writes the project\'s own norms over Even Keel\'s, null goes back to Even Keel\'s, and a norm left out stays (BTN-2029)', () => {
    const raw = { stats: { leaks: { startTokens: 50_000 } }, projects: [abc(), xyz()] }
    const own = withLeakNorms(raw, 'id-abc', { startTokens: 30_000, overEstimate: 2.5 })
    const config = parseConfig(own)
    expect(config.stats.leaks).toMatchObject({ startTokens: 50_000, overEstimate: 3 })
    expect(config.settings['id-abc']!.leaks).toMatchObject({ startTokens: 30_000, overEstimate: 2.5, rampTokens: 80_000 })
    expect(config.settings['id-abc']!.ownLeaks).toEqual({ startTokens: 30_000, overEstimate: 2.5 })
    expect(config.settings['id-xyz']!.leaks).toMatchObject({ startTokens: 50_000 })
    expect(config.settings['id-xyz']!.ownLeaks).toEqual({})
    const back = parseConfig(withLeakNorms(own, 'id-abc', { startTokens: null }))
    expect(back.settings['id-abc']!.ownLeaks).toEqual({ overEstimate: 2.5 })
    expect(back.settings['id-abc']!.leaks!.startTokens).toBe(50_000)
  })

  it('refuses a norm out of its range, a fractional count and an unknown norm', () => {
    expect(() => withLeakNorms({ projects: [abc()] }, 'id-abc', { startTokens: 10 })).toThrow('ABC.stats.leaks.startTokens must be a number from 1000 to 1000000')
    expect(() => withLeakNorms({ projects: [abc()] }, 'id-abc', { loopRepeats: 2.5 })).toThrow('stats.leaks.loopRepeats')
    expect(() => parseConfig({ stats: { leaks: { files: 800 } }, projects: [] })).toThrow('stats.leaks.files is not a norm of the Leaks page')
  })

  it('survives a save of the project\'s settings panel, which knows nothing of the norms', () => {
    const own = withLeakNorms({ projects: [abc()] }, 'id-abc', { rampTokens: 60_000 })
    const form = formOf(own, 'id-abc')
    const saved = parseConfig(withProjectForm(own, 'id-abc', { ...form, leaks: undefined, ownLeaks: undefined, slot: 2 }, form))
    expect(saved.settings['id-abc']!.ownLeaks).toEqual({ rampTokens: 60_000 })
  })
})

describe('withSavedMilestoneOrder', () => {
  it('writes the project\'s milestone order, trimmed, each label once, and an empty one goes back to automatic (BTN-792)', () => {
    const own = withSavedMilestoneOrder({ projects: [abc(), xyz()] }, 'id-abc', [' Beta ', 'MVP', 'Beta', ''])
    expect(own.projects).toEqual([abc({ milestoneOrder: ['Beta', 'MVP'] }), xyz()])
    const config = parseConfig(own)
    expect(config.settings['id-abc']!.milestoneOrder).toEqual(['Beta', 'MVP'])
    expect(config.settings['id-xyz']!.milestoneOrder).toEqual([])
    expect(withSavedMilestoneOrder(own, 'id-abc', []).projects).toEqual([abc(), xyz()])
  })

  it('refuses an order that is no list of names', () => {
    expect(() => parseConfig({ projects: [abc({ milestoneOrder: 'v1' })] })).toThrow('ABC.milestoneOrder must be a list of milestone names')
    expect(() => parseConfig({ projects: [abc({ milestoneOrder: ['v1', 2] })] })).toThrow('ABC.milestoneOrder must be a list of milestone names')
  })
})

describe('withRenamedMilestone', () => {
  const ruled = () => abc({ milestoneOrder: ['v2', 'V1', 'v3'], chain: { requiredMilestones: ['v1', 'v2'], excludedMilestones: ['v1'], requiredLabels: ['Auto'] } })

  it('renames the milestone in the project\'s chain rules and saved order, whatever the case, each name once (BTN-1287)', () => {
    const renamed = withRenamedMilestone({ chain: { excludedMilestones: ['v1'] }, projects: [ruled(), xyz({ milestoneOrder: ['v1'] })] }, 'id-abc', 'v1', 'v2')
    expect(renamed.chain).toEqual({ excludedMilestones: ['v1'] })
    expect(renamed.projects).toEqual([
      abc({ milestoneOrder: ['v2', 'v3'], chain: { requiredMilestones: ['v2'], excludedMilestones: ['v2'], requiredLabels: ['Auto'] } }),
      xyz({ milestoneOrder: ['v1'] }),
    ])
  })

  it('drops a deleted milestone and a list it leaves empty', () => {
    const raw = { projects: [abc({ milestoneOrder: ['v1'], chain: { requiredMilestones: ['v1', 'v2'], excludedMilestones: ['v1'] } })] }
    expect(withRenamedMilestone(raw, 'id-abc', 'v1', null).projects).toEqual([abc({ chain: { requiredMilestones: ['v2'] } })])
    expect(withRenamedMilestone({ projects: [abc()] }, 'id-abc', 'v1', null).projects).toEqual([abc()])
  })

  it('refuses to delete the only milestone the chain is limited to', () => {
    const raw = { projects: [abc({ chain: { requiredMilestones: ['V1'] } })] }
    expect(() => withRenamedMilestone(raw, 'id-abc', 'v1', null)).toThrow(expect.objectContaining({ notice: expect.objectContaining({ code: 'builtin.milestoneRequired' }) }))
    expect(withRenamedMilestone(raw, 'id-abc', 'v1', 'v9').projects).toEqual([abc({ chain: { requiredMilestones: ['v9'] } })])
  })
})

describe('withRenamedLabel (BTN-2279)', () => {
  it('renames the label in the project\'s own chain rules, each name once, and leaves the other projects', () => {
    const raw = { projects: [abc({ chain: { requiredLabels: ['auto'], excludedLabels: ['Вручную', 'Manual'] } }), xyz({ chain: { excludedLabels: ['Вручную'] } })] }
    expect(withRenamedLabel(raw, 'id-abc', 'вручную', 'Manual').projects).toEqual([abc({ chain: { requiredLabels: ['auto'], excludedLabels: ['Manual'] } }), xyz({ chain: { excludedLabels: ['Вручную'] } })])
    expect(withRenamedLabel(raw, 'id-abc', 'Auto', 'Agent').projects).toEqual([abc({ chain: { requiredLabels: ['Agent'], excludedLabels: ['Вручную', 'Manual'] } }), raw.projects[1]])
  })

  it('makes a shared list the project\'s own only where the new name would fall out of it', () => {
    const raw = { chain: { excludedLabels: ['Вручную', 'Manual'] }, projects: [abc()] }
    expect(withRenamedLabel(raw, 'id-abc', 'Вручную', 'Manual').projects).toEqual([abc()])
    expect(withRenamedLabel(raw, 'id-abc', 'Вручную', null).projects).toEqual([abc()])
    const renamed = withRenamedLabel(raw, 'id-abc', 'Вручную', 'By hand')
    expect(renamed.chain).toEqual(raw.chain)
    expect(renamed.projects).toEqual([abc({ chain: { excludedLabels: ['By hand', 'Manual'] } })])
  })

  it('a deleted label leaves an empty list of its own, not the shared one, and the only required label is not deleted', () => {
    const raw = { chain: { excludedLabels: ['Shared'] }, projects: [abc({ chain: { excludedLabels: ['Manual'] } })] }
    expect(withRenamedLabel(raw, 'id-abc', 'Manual', null).projects).toEqual([abc({ chain: { excludedLabels: [] } })])
    expect(() => withRenamedLabel({ projects: [abc({ chain: { requiredLabels: ['Auto'] } })] }, 'id-abc', 'auto', null)).toThrow(
      expect.objectContaining({ notice: expect.objectContaining({ code: 'builtin.labelRequired' }) }),
    )
  })
})

describe('withTally', () => {
  it('sets where Tally writes, off included, and leaves the rest', () => {
    expect(withTally({ projects: [], unattended: true }, 'off')).toEqual({ projects: [], unattended: true, tally: 'off' })
    expect(withTally({ projects: [], tally: 'off' }, 'server')).toEqual({ projects: [], tally: 'server' })
  })
})

describe('withNewProject', () => {
  const draft: ProjectDraft = { repo: ' D:\\new ', branch: 'main', key: 'NEW', name: '', tracker: 'huly', trackerProject: '', profile: null, slot: 0, milestones: [], provider: null }

  it("writes the draft's agent only when it is not the shared one (BTN-310)", () => {
    expect((withNewProject({ projects: [] }, { ...draft, provider: 'codex' }, 'id-new').projects as Record<string, unknown>[])[0]).toMatchObject({ provider: 'codex' })
    expect((withNewProject({ provider: 'codex', projects: [] }, { ...draft, provider: 'codex' }, 'id-new').projects as Record<string, unknown>[])[0]).not.toHaveProperty('provider')
    expect((withNewProject({ projects: [] }, { ...draft, provider: 'claude' }, 'id-new').projects as Record<string, unknown>[])[0]).not.toHaveProperty('provider')
    expect(parseConfig(withNewProject({ projects: [] }, { ...draft, provider: 'codex' }, 'id-new')).settings['id-new']?.provider).toBe('codex')
  })

  it("gives a project on another agent that agent's account, and a profile of it where the shared one is of another (BTN-2104)", () => {
    const opus = { id: 'opus', name: 'Opus', provider: 'claude', model: 'claude-opus-5-5', effort: null, window: null, prompt: null }
    const sol = { ...opus, id: 'sol', name: 'Sol', provider: 'codex', model: 'gpt-6.1-sol' }
    const raw = { accounts: { codex: 'work' }, profiles: [opus, sol], profile: 'opus', projects: [] }
    const add = (from: Record<string, unknown>) => withNewProject(from, { ...draft, provider: 'codex' }, 'id-new', undefined, refusals())
    const added = add(raw)
    expect(added).toMatchObject({ profiles: [opus, sol], projects: [{ provider: 'codex', accounts: { codex: 'work' }, profile: 'sol' }] })
    const made = parseConfig(add({ ...raw, profiles: [opus] }))
    expect(runSettings(made, 'id-new')).toMatchObject({ provider: 'codex', profile: { provider: 'codex' } })
    expect((add({ accounts: { codex: 'work' }, projects: [] }).projects as object[])[0]).not.toHaveProperty('profile')
    const kept = withNewProject({ ...raw, profiles: [{ ...opus, provider: 'copilot', model: 'claude-opus-5.5' }] }, { ...draft, provider: 'claude' }, 'id-new', undefined, refusals())
    expect((kept.projects as object[])[0]).not.toHaveProperty('profile')
    const other = withNewProject({ ...raw, provider: 'codex', profiles: [{ ...opus, provider: 'copilot', model: 'claude-opus-5.5' }] }, { ...draft, provider: 'claude' }, 'id-new', undefined, refusals())
    expect((other.projects as object[])[0]).not.toHaveProperty('profile')
  })

  it('writes a project without git with neither a branch nor slots (BTN-883)', () => {
    const next = withNewProject({ projects: [] }, { ...draft, git: false, branch: 'master', slot: 2 }, 'id-new')
    expect(next.projects).toEqual([{ id: 'id-new', key: 'NEW', repo: 'D:\\new', git: false, tracker: 'huly', color: 1 }])
    expect(parseConfig(next).settings['id-new']?.git).toBe(false)
  })

  it('appends an entry with only what differs from what the project would inherit', () => {
    const raw = { projects: [abc()], custom: 1 }
    const next = withNewProject(raw, draft, 'id-new')
    expect(next).toEqual({ projects: [abc(), { id: 'id-new', key: 'NEW', repo: 'D:\\new', tracker: 'huly', color: 2 }], custom: 1 })
    expect(parseConfig(next).projects).toEqual({ 'id-abc': 'C:\\abc', 'id-new': 'D:\\new' })
  })

  it('gives the new project the first color no project has', () => {
    const next = withNewProject({ projects: [abc({ color: 1 }), xyz({ color: 3 })] }, draft, 'id-new')
    expect((next.projects as Record<string, unknown>[])[2]).toMatchObject({ key: 'NEW', color: 2 })
    const full = { projects: Array.from({ length: 8 }, (_, index) => abc({ id: `id-${index}`, key: `P${index}`, color: index + 1 })) }
    expect((withNewProject(full, draft, 'id-new').projects as Record<string, unknown>[])[8]).not.toHaveProperty('color')
  })

  it('writes the name, the branch, the project in the tracker and the slots when they are the project own, and the tracker always (BTN-345)', () => {
    const next = withNewProject({ projects: [] }, { ...draft, name: ' New ', branch: 'master', tracker: 'github', trackerProject: ' octo-org/new ', slot: 2 }, 'id-new')
    expect(next.projects).toEqual([{ id: 'id-new', key: 'NEW', repo: 'D:\\new', name: 'New', branch: 'master', tracker: 'github', github: 'octo-org/new', slot: 2, color: 1 }])
    expect(withNewProject({ projects: [] }, { ...draft, tracker: 'github', trackerProject: 'octo-org/new' }, 'id-new').projects).toEqual([
      { id: 'id-new', key: 'NEW', repo: 'D:\\new', tracker: 'github', github: 'octo-org/new', color: 1 },
    ])
  })

  it('starts the list of projects in a config that has none', () => {
    expect(withNewProject({}, draft, 'id-new')).toEqual({ projects: [{ id: 'id-new', key: 'NEW', repo: 'D:\\new', tracker: 'huly', color: 1 }] })
  })

  it("splits a shared tracker project by the draft's milestones: they leave the projects on it (BTN-306)", () => {
    const release = { ...draft, key: 'ABC', milestones: [' v1.0.1 ', ''] }
    const raw = { projects: [abc({ chain: { excludedMilestones: ['v0.9'] } }), xyz()] }
    const next = withNewProject(raw, release, 'id-new')
    expect(next.projects).toEqual([abc({ chain: { excludedMilestones: ['v0.9', 'v1.0.1'] } }), xyz(), expect.objectContaining({ key: 'ABC', chain: { requiredMilestones: ['v1.0.1'] } })])
    expect(parseConfig(next).rules['id-new']?.requiredMilestones).toEqual(['v1.0.1'])
    expect(yieldedMilestones(raw, release, 'id-new')).toEqual({ 'id-abc': { excludedMilestones: ['v0.9', 'v1.0.1'] } })
  })

  it('takes the milestones out of the required ones of a project that names its own, and leaves one that splits already', () => {
    const release = { ...draft, key: 'ABC', milestones: ['V1.0.1'] }
    expect(yieldedMilestones({ projects: [abc({ chain: { requiredMilestones: ['v2', 'v1.0.1'] } })] }, release, 'id-new')).toEqual({ 'id-abc': { requiredMilestones: ['v2'] } })
    expect(yieldedMilestones({ projects: [abc({ chain: { requiredMilestones: ['v2'] } })] }, release, 'id-new')).toEqual({})
    expect(yieldedMilestones({ projects: [abc({ chain: { excludedMilestones: ['v1.0.1'] } })] }, release, 'id-new')).toEqual({})
    expect(yieldedMilestones({ projects: [abc()] }, { ...release, milestones: [] }, 'id-new')).toEqual({})
  })
})

describe('withoutProject', () => {
  it('drops the entry with the id and keeps the rest of the file', () => {
    expect(withoutProject({ projects: [abc(), xyz()], parallel: 2 }, 'id-abc')).toEqual({ projects: [xyz()], parallel: 2 })
  })

  it('refuses an id the file does not have', () => {
    expect(() => withoutProject({ projects: [abc()] }, 'id-xyz')).toThrow(expect.objectContaining({ notice: expect.objectContaining({ code: 'config.unknownProject' }) }))
  })
})

describe('withFeed and withoutFeed (BTN-66)', () => {
  const feed = { id: 'feed-1', tracker: 'github', key: 'ABCGH', place: ' octo-org/ideas ' }

  it("appends the feed to the project's entry, its place under its tracker's project key", () => {
    const next = withFeed({ projects: [abc(), xyz()] }, 'id-abc', feed)
    expect(next.projects).toEqual([abc({ feeds: [{ id: 'feed-1', tracker: 'github', key: 'ABCGH', github: 'octo-org/ideas' }] }), xyz()])
    expect(parseConfig(next).feeds).toEqual({ 'id-abc': [{ id: 'feed-1', tracker: 'github', key: 'ABCGH', place: 'octo-org/ideas' }] })
  })

  it('writes no place that only repeats the key it stands in for', () => {
    const next = withFeed({ projects: [abc({ tracker: 'github', github: 'octo-org/abc' })] }, 'id-abc', { id: 'feed-1', tracker: 'huly', key: 'HUL', place: 'HUL' })
    expect(next.projects).toEqual([abc({ tracker: 'github', github: 'octo-org/abc', feeds: [{ id: 'feed-1', tracker: 'huly', key: 'HUL' }] })])
  })

  it('drops the feed with the id and the list once it is empty', () => {
    const raw = { projects: [abc({ feeds: [{ id: 'feed-1', tracker: 'github', key: 'ABCGH', github: 'octo-org/ideas' }] })] }
    expect(withoutFeed(raw, 'id-abc', 'feed-1')).toEqual({ projects: [abc()] })
    expect(() => withoutFeed(raw, 'id-abc', 'feed-2')).toThrow(expect.objectContaining({ notice: expect.objectContaining({ code: 'config.unknownFeed' }) }))
  })
})

describe('withFeedRules (BTN-553)', () => {
  const ideas = { id: 'feed-1', tracker: 'github', key: 'ABCGH', github: 'octo-org/ideas' }

  it("writes the feed's own rule keys, cleaned, the other feeds and the project left as they are", () => {
    const other = { id: 'feed-2', tracker: 'huly', key: 'HUL', chain: { active: ['Todo'] } }
    const raw = { projects: [abc({ chain: { active: ['Ready'] }, feeds: [ideas, other] })] }
    const next = withFeedRules(raw, 'id-abc', 'feed-1', { active: [' triage ', '', 'triage'], terminal: null, requiredLabels: undefined, excludedMilestones: ['Someday'] })
    expect(next.projects).toEqual([abc({ chain: { active: ['Ready'] }, feeds: [{ ...ideas, chain: { active: ['triage'], terminal: null, excludedMilestones: ['Someday'] } }, other] })])
    expect(parseConfig(next).feeds['id-abc']![0]!.chain).toEqual({ active: ['triage'], terminal: null, excludedMilestones: ['Someday'] })
  })

  it('drops the key once the feed sets no rule, and refuses a feed the project lacks', () => {
    const raw = { projects: [abc({ feeds: [{ ...ideas, chain: { active: ['triage'] } }] })] }
    expect(withFeedRules(raw, 'id-abc', 'feed-1', {}).projects).toEqual([abc({ feeds: [ideas] })])
    expect(() => withFeedRules(raw, 'id-abc', 'feed-2', {})).toThrow(expect.objectContaining({ notice: expect.objectContaining({ code: 'config.unknownFeed' }) }))
  })
})

describe('withRunAccount', () => {
  const raw = { projects: [abc({ provider: 'claude', accounts: { claude: 'own' } })], accounts: { claude: 'work' } }
  const names = refusals()

  it('moves the shared provider to the account and sets its pool entry, leaving projects alone', () => {
    const next = withRunAccount(raw, 'codex', 'codex', names)
    expect(next).toEqual({ ...raw, provider: 'codex', accounts: { claude: 'work' } })
    expect(parseConfig(next).provider).toBe('codex')
  })

  it('writes no provider for the default one and keeps the other providers entries', () => {
    expect(withRunAccount({ ...raw, provider: 'codex', accounts: { claude: 'work', codex: 'codex-2' } }, 'claude', 'second', names)).toEqual({
      ...raw,
      accounts: { claude: 'second', codex: 'codex-2' },
    })
  })

  const deep = { id: 'p-1', name: 'Opus deep', provider: 'claude', model: 'claude-opus-5-5', effort: 'high', window: null, prompt: null }
  const sol = { id: 'p-2', name: 'Sol', provider: 'codex', model: 'gpt-6.1-sol', effort: null, window: null, prompt: null }
  const copilot = { ...deep, id: 'p-3', name: 'Latest Opus', provider: 'copilot', model: 'latest:claude-opus' }
  const on = (profile: string, profiles = [deep, sol, copilot]) => ({ ...raw, profiles, profile })

  it("keeps a profile written by another agent's name while the account runs its model (BTN-2550)", () => {
    expect(withRunAccount(on('p-3'), 'claude', 'work', names)).toMatchObject({ profile: 'p-3' })
    expect(withRunAccount(on('p-3'), 'claude', 'second', names)).toMatchObject({ profile: 'p-3' })
    expect(withRunAccount(on('p-1'), 'copilot', 'copilot', names)).toMatchObject({ profile: 'p-1' })
  })

  it("moves a profile the account surely does not run to the first one of the account's agent", () => {
    expect(withRunAccount(on('p-1'), 'codex', 'codex', names)).toMatchObject({ provider: 'codex', profile: 'p-2' })
    expect(withRunAccount(on('p-2'), 'claude', 'second', names)).toMatchObject({ profile: 'p-1' })
  })

  it('keeps the profile while the catalogue is not downloaded or does not know the model', () => {
    expect(withRunAccount(on('p-2'), 'claude', 'work', refusals([]))).toMatchObject({ profile: 'p-2' })
    expect(withRunAccount(on('p-2', [deep, { ...sol, model: 'gpt-unknown' }]), 'claude', 'work', names)).toMatchObject({ profile: 'p-2' })
  })

  it('makes a profile of the agent where there is none to move to', () => {
    const { profiles, profile } = parseConfig(withRunAccount(on('p-1', [deep]), 'codex', 'codex', names))
    expect(profiles).toEqual([deep, { id: profile, name: 'Codex', provider: 'codex', model: null, effort: null, window: null, prompt: null }])
  })
})

describe('withSharedAccount', () => {
  it("sets the shared pool's entry of the provider, leaving the shared provider and the projects alone", () => {
    const raw = { projects: [abc({ accounts: { codex: 'own' } })], accounts: { claude: 'work' } }
    const next = withSharedAccount(raw, 'codex', 'john')
    expect(next).toMatchObject({ ...raw, accounts: { claude: 'work', codex: 'john' } })
    expect(parseConfig(next).provider).toBe('claude')
  })

  it('adds a profile of an agent that has none, and none of one that has', () => {
    const next = withSharedAccount({ projects: [] }, 'codex', 'john')
    expect(parseConfig(next).profiles).toEqual([{ id: expect.any(String), name: 'Codex', provider: 'codex', model: null, effort: null, window: null, prompt: null }])
    expect(withSharedAccount(next, 'codex', 'jane').profiles).toEqual(next.profiles)
  })
})

describe('withExecution', () => {
  it("sets the provider's execution mode alone, and drops it back to the default", () => {
    const raw = { projects: [abc()], execution: { codex: 'bypass' }, cli: { claude: 'checked' } }
    const next = withExecution(raw, 'claude', 'sdk')
    expect(next).toEqual({ ...raw, execution: { codex: 'bypass', claude: 'sdk' } })
    expect(parseConfig(next).execution).toEqual({ claude: 'sdk', codex: 'bypass' })
    expect(withExecution(next, 'claude', 'auto')).toEqual(raw)
  })
})

describe('withReplacedAccount (BTN-2587)', () => {
  const raw = { projects: [abc({ accounts: { claude: 'global', codex: 'global' } }), abc({ id: 'id-other', key: 'XYZ', folder: 'D:/other', accounts: { claude: 'own' } })] }

  it("hands the shared entry, the default one too, and each project's to the folder that replaced theirs", () => {
    const next = parseConfig(withReplacedAccount(raw, 'claude', 'global', 'john'))
    expect(next.accounts.claude).toBe('john')
    expect(next.settings['id-abc']!.accounts).toEqual({ claude: 'john', codex: 'global' })
    expect(next.settings['id-other']!.accounts).toEqual({ claude: 'own' })
  })

  it('writes nothing where no entry names the folder', () => {
    expect(withReplacedAccount(raw, 'claude', 'gone', 'john')).toBeNull()
  })
})
