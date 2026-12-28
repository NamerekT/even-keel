import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { cp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { loadLedger } from '../account/ledger.js'
import { fixEpisodes, isLaunch } from '../chain/launches.js'
import { parseSdkSession } from '../claude/sdk/registry.js'
import { loadChainState, loadQuestions, readLaunches } from '../chain/store.js'
import { parseSession } from '../codex/turns.js'
import { parseConfig, runSettings } from '../config.js'
import { root } from '../locations.js'
import { enabledPackages, installsFor, settingsOf } from '../packages/model.js'
import { loadPackages } from '../packages/store.js'
import { upgradeStorage } from './migrations.js'
import { SCHEMA_VERSION } from './schema.js'
import { prepareDatabase } from './state-files.js'

// Frozen samples of the files as the current schema version writes them: a change of the format that breaks reading
// them needs a new version, a migration step and a new sample next to this one, not an edit of this one.
const samples = join(root, 'test', 'fixtures', `schema-v${SCHEMA_VERSION}`)
const sample = (name: string) => join(samples, name)
const json = (name: string) => JSON.parse(readFileSync(sample(name), 'utf8'))

const ABC = '11111111-1111-4111-8111-111111111111'
const XYZ = '22222222-2222-4222-8222-222222222222'

describe(`frozen samples of schema v${SCHEMA_VERSION}`, { timeout: 60_000 }, () => {
  let dir: string | undefined
  afterEach(() => {
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true })
    dir = undefined
  })

  it('reads the config', () => {
    const config = parseConfig(json('even-keel.config.json'))
    expect(config.colors).toEqual({ [ABC]: 1, [XYZ]: '#8e6bd1' })
    expect(config.keys).toEqual({ [ABC]: 'ABC', [XYZ]: 'XYZ' })
    expect(config.projects).toEqual({ [ABC]: 'C:\\repos\\example-project', [XYZ]: 'C:\\repos\\other-project' })
    expect(config.slots).toEqual({ [XYZ]: 2 })
    expect(config.settings[ABC]?.afterGreen).toEqual(['npm run build', 'pwsh -File service/restart.ps1'])
    expect(config.settings[ABC]).toMatchObject({ provider: null, accounts: {} })
    expect(config.profiles).toHaveLength(5)
    expect(config.profile).toBe(config.profiles[0]?.id)
    expect(runSettings(config, ABC).profile).toMatchObject({ provider: 'claude', model: 'sonnet', window: 400_000, prompt: 'Check every change.' })
    expect(runSettings(config, XYZ).profile).toMatchObject({ provider: 'codex', model: 'gpt-5.6-luna', window: 400_000, prompt: 'Use the project rules.' })
    expect(config.settings[ABC]?.ci.rerunFailed).toBe(true)
    expect(config.settings[XYZ]?.ci.rerunFailed).toBe(false)
    expect(config.settings[XYZ]?.own['ci.rerunFailed']).toBe(false)
    expect(config.settings[ABC]?.milestoneOrder).toEqual(['Beta', 'MVP'])
    expect(config.settings[XYZ]?.milestoneOrder).toEqual([])
    expect(config.settings[ABC]?.badge).toEqual({ on: true, url: 'https://badge.example.com', slug: 'example', fields: ['chain', 'milestone'] })
    expect(config.settings[XYZ]?.badge).toBeNull()
    expect(config.ownRules[ABC]).toEqual({ excludedLabels: ['Later', 'Manual', 'Вручную'] })
    expect(config.rules[XYZ]?.excludedLabels).toEqual(['Manual', 'Вручную'])
    expect(config.feeds[ABC]?.map((feed) => feed.chain)).toEqual([{ requiredLabels: ['agent'] }])
    expect(config.moves).toEqual({ [ABC]: { start: 'In Progress', review: null, done: 'Done' } })
    expect(config.settings[XYZ]).toMatchObject({ provider: 'codex', accounts: { codex: 'codex' } })
    expect(config).toMatchObject({
      provider: 'claude',
      accounts: { claude: 'team-api', codex: 'codex' },
      execution: { claude: 'sdk', codex: 'bypass' },
    })
  })

  it('reads the record of a Codex session', () => {
    const session = parseSession(readFileSync(sample('state/codex/sessions/00000000-0000-4000-8000-0000000000c1.json'), 'utf8'))
    expect(session).toMatchObject({ sessionId: '00000000-0000-4000-8000-0000000000c1', name: 'XYZ-7', account: 'codex', pid: 4242, contextWindow: 400_000 })
    expect(session?.major).toBeUndefined()
  })

  it('reads the record of an OpenCode session with the major version of its CLI', () => {
    const session = parseSession(readFileSync(sample('state/opencode/sessions/ses_00000000000000000000000000.json'), 'utf8'))
    expect(session).toMatchObject({ sessionId: 'ses_00000000000000000000000000', name: 'XYZ-8', account: 'opencode', pid: 4243, major: 2 })
  })

  // The chain, the questions and the launches are read the way the service gets them: imported into the database.
  const imported = async () => {
    dir = mkdtempSync(join(tmpdir(), 'even-keel-samples-'))
    await cp(samples, dir, { recursive: true })
    return prepareDatabase({ stateDir: join(dir, 'state'), log: () => {} })
  }

  it('reads the chain naming projects by their ids', async () => {
    const { db, close } = await imported()
    const state = await loadChainState(db)
    await close()
    expect(state.active.map((chain) => [chain.project, chain.current?.task])).toEqual([[ABC, 'ABC-2']])
    expect(state.queue).toEqual([XYZ])
    expect(state.orders).toEqual({ [ABC]: ['ABC-1', 'ABC-2', 'ABC-3'], [XYZ]: ['XYZ-7'] })
    expect(Object.keys(state.skipped)).toEqual([ABC])
    expect(state.leftovers[XYZ]?.[0]?.task).toBe('XYZ-1')
    expect(state.released).toEqual({ [ABC]: ['ABC-1'] })
    expect(state.shelved).toEqual({ [ABC]: [{ task: 'ABC-1', sessionId: '00000000-0000-4000-8000-0000000000a0', at: '2026-10-01T09:00:00.000Z', reason: 'postpone', blockers: ['ABC-3'] }] })
    expect(Object.keys(state.ci)).toEqual([ABC])
    expect(state.ci[ABC]?.afterGreen).toBe(state.ci[ABC]?.green)
    expect(state.ci[ABC]?.afterGreenRun).toEqual({
      commit: state.ci[ABC]?.green,
      since: '2026-10-01T09:30:00.000Z',
      end: { at: '2026-10-01T09:31:00.000Z', state: 'failed', command: 'npm run deploy', code: 1 },
    })
    expect(state.ci[ABC]?.carry).toMatchObject({ task: 'ABC-CARRY', into: XYZ, commits: 2 })
    expect(state.ci[ABC]?.carry?.conflict).toEqual([
      { path: 'src/a.ts', lines: 3 },
      { path: 'src/b.ts', lines: null },
    ])
    expect(state.ci[ABC]?.late).toMatchObject({ push: { tasks: ['ABC-1'] }, unanswered: true })
    expect(Object.values(state.ci[ABC]?.retries ?? {})).toMatchObject([{ attempts: 3, counted: true, stopped: 'refused' }])
  })

  it('reads the questions, the launches and the accounts', async () => {
    const { db, close } = await imported()
    expect((await loadQuestions(db)).map((question) => question.task)).toEqual(['ABC-2'])
    const launches = await readLaunches(db)
    expect(launches.filter(isLaunch).map((entry) => [entry.project, entry.task])).toEqual([
      [ABC, 'ABC-1'],
      [ABC, 'ABC-2'],
      [ABC, 'ABC-FIX'],
      [ABC, 'ABC-FIX'],
    ])
    expect(launches[0]?.fallback).toBe('codex')
    expect(fixEpisodes(launches).episodes[ABC]?.map((episode) => [episode.id, episode.red?.slice(0, 7), episode.end?.how, episode.end?.commit?.slice(0, 7)])).toEqual([
      ['ABC-FIX.1', 'c6b3956', 'landed', '15945fe'],
      ['ABC-FIX.2', 'd00d000', 'dropped', undefined],
    ])
    await close()
    const ledger = loadLedger(sample('state/account.json'))
    expect(ledger.accounts.global?.email).toBe('john.doe@example.com')
    expect(ledger.accounts['team-api']?.name).toBe('Team API')
    expect(ledger.transports).toEqual({ global: 'sdk', 'team-api': 'bg' })
  })

  it('reads the record of an SDK session', () => {
    const session = parseSdkSession(readFileSync(sample('state/claude-sdk/sessions/00000000-0000-4000-8000-0000000000d1.json'), 'utf8'))
    expect(session).toMatchObject({ sessionId: '00000000-0000-4000-8000-0000000000d1', name: 'ABC-3', account: 'team-api', executor: 5100, cli: 5101, bridge: 'cse_01EXAMPLE' })
    expect(session?.settings).toBe('{"autoCompactWindow":400000}')
  })

  it('reads the packages naming projects by their ids', () => {
    const file = loadPackages(sample('state/packages.json'))!
    expect(Object.keys(file.packages)).toEqual(['huly@even-keel', 'github'])
    expect(file.packages['huly@even-keel']?.installs.map((install) => install.version)).toEqual(['0.4.1', '0.4.2'])
    expect(file.packages['huly@even-keel']?.scripts).toBe(true)
    expect(file.packages['huly@even-keel']?.installs.map((install) => install.scripts)).toEqual([undefined, true])
    expect(file.packages.github?.scripts).toBeUndefined()
    expect(enabledPackages(file, ABC)).toEqual(['huly@even-keel'])
    expect(enabledPackages(file, XYZ)).toEqual(['huly@even-keel', 'github'])
    expect(settingsOf(file, XYZ, 'huly@even-keel')).toEqual({ TOOLSETS: 'issues' })
    expect(installsFor(file, ABC, 'ABC-2')).toEqual({ 'huly@even-keel': 'a1b2c3' })
  })

  it('is current: the migration writes nothing', async () => {
    dir = mkdtempSync(join(tmpdir(), 'even-keel-samples-'))
    await cp(samples, dir, { recursive: true })
    const before = filesOf(dir)
    const logs: string[] = []
    upgradeStorage({ configFile: join(dir, 'even-keel.config.json'), stateDir: join(dir, 'state'), log: (line) => logs.push(line) })
    expect(logs).toEqual([])
    expect(filesOf(dir)).toEqual(before)
  })

  it('matches the example config of the repository', () => {
    const example = JSON.parse(readFileSync(join(root, 'even-keel.config.example.json'), 'utf8'))
    expect(example.version).toBe(SCHEMA_VERSION)
    expect(Object.values(parseConfig(example).keys)).toEqual(['ABC', 'XYZ', 'GHB'])
  })
})

function filesOf(dir: string): Record<string, string> {
  const files: Record<string, string> = {}
  for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue
    const path = join(entry.parentPath, entry.name)
    files[relative(dir, path)] = readFileSync(path, 'utf8')
  }
  return files
}
