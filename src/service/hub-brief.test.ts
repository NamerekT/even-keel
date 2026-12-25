import { describe, expect, it, vi } from 'vitest'
import { CheckReports } from '../chain/checkreports.js'
import { emptyChainState, type ChainState } from '../chain/model.js'
import { parseConfig } from '../config.js'
import { BriefCopy } from '../machine/brief.js'
import { BriefSender, hubBrief, trackerServer, type BriefSources } from './hub-brief.js'

const TREE = 'a'.repeat(40)

function sources(over: Partial<BriefSources> = {}): BriefSources {
  const config = parseConfig({ projects: [{ id: 'project-1', key: 'ABC', repo: '/hub/one', tracker: 'huly' }, { id: 'project-2', key: 'DEF', repo: '/hub/two', tracker: 'huly' }] })
  const reports = new CheckReports()
  reports.report('project-1', 'ABC-1', { tree: TREE, commands: ['npm test'] })
  const state: ChainState = emptyChainState()
  return {
    config: () => config,
    folders: () => ({ 'project-1': '/machine/one' }),
    runsOf: (project) => (project === 'project-1' ? { 'ABC-2': { provider: 'claude', model: 'opus', effort: null } } : {}),
    tasksOf: (project) => (project === 'project-1' ? ['ABC-1', 'ABC-2'] : ['DEF-1']),
    state: () => state,
    demoOwns: () => false,
    reports,
    ...over,
  }
}

describe('the hub brief', () => {
  it('holds only the machine projects, each in its folder there, with their runs, lists and reports', () => {
    const brief = hubBrief(sources())
    expect(brief.config.projects).toEqual({ 'project-1': '/machine/one' })
    expect(brief.runs).toEqual({ 'project-1': { 'ABC-2': { provider: 'claude', model: 'opus', effort: null } } })
    expect(brief.tasks).toEqual({ 'project-1': ['ABC-1', 'ABC-2'] })
    expect(brief.reports['project-1']?.['ABC-1']?.tree).toBe(TREE)
    expect(brief.reports['project-2']).toBeUndefined()
  })

  it("carries a machine elsewhere's folders bound to memory, only of the hub's projects, and none without the source (BTN-1648)", () => {
    const memory = () => [{ project: 'project-2', folder: '/hand/two' }, { project: 'gone', folder: '/hand/gone' }]
    expect(hubBrief(sources({ memory })).memory).toEqual([{ project: 'project-2', folder: '/hand/two' }])
    expect(hubBrief(sources())).not.toHaveProperty('memory')
  })

  it("carries a machine elsewhere's launch levels, and none without the source (BTN-2106)", () => {
    const own = { profile: 'opus', account: null }
    const there = { profile: null, account: { provider: 'codex', key: 'codex' } }
    const brief = hubBrief(sources({ levels: () => ({ own, projects: { 'project-1': there } }) }))
    const copy = new BriefCopy()
    copy.take(brief)
    expect(copy.levelsOf('project-1')).toEqual({ machine: own, project: there })
    expect(copy.levelsOf(undefined)).toEqual({ machine: own })
    copy.take(hubBrief(sources()))
    expect(copy.levelsOf('project-1')).toEqual({})
  })

  it("carries the address of the hub's page to a machine elsewhere, and none that is not known (BTN-2377)", () => {
    expect(hubBrief(sources({ page: () => 'https://hub.example.com' })).page).toBe('https://hub.example.com')
    expect(hubBrief(sources({ page: () => null }))).not.toHaveProperty('page')
    expect(hubBrief(sources())).not.toHaveProperty('page')
  })

  it('says "Own configuration" of a machine elsewhere only while it is on (BTN-1745)', () => {
    expect(hubBrief(sources({ ownConfig: () => true })).ownConfig).toBe(true)
    expect(hubBrief(sources({ ownConfig: () => false }))).not.toHaveProperty('ownConfig')
    expect(hubBrief(sources())).not.toHaveProperty('ownConfig')
  })

  it("runs the machine's own commands and server commands in its projects, the rest the project's (BTN-994)", () => {
    const own = { 'project-1': { check: ['make check'], servers: { files: { files: { command: '/opt/example/files-mcp' } } } }, 'project-2': { check: ['never'] } }
    const brief = hubBrief(sources({ machineSettings: () => own }))
    expect(brief.config.settings['project-1']).toMatchObject({ check: ['make check'], beforeStart: [], afterGreen: [] })
    expect(brief.config.settings['project-2']?.check).toEqual([])
    expect(brief.servers).toEqual({ 'project-1': own['project-1'].servers })
    const copy = new BriefCopy()
    copy.take(brief)
    expect(copy.serverOf('project-1', 'files', 'files')).toEqual({ command: '/opt/example/files-mcp' })
    expect(copy.configStore.current.settings['project-1']?.check).toEqual(['make check'])
    expect(hubBrief(sources()).config.settings['project-1']?.check).toEqual([])
  })

  it("carries the hub's consent to checked CLI copies, none before the hub names it (BTN-1516)", () => {
    const copy = new BriefCopy()
    expect(copy.cliConsent()).toEqual([])
    copy.take(hubBrief(sources({ cliConsent: () => ['claude'] })))
    expect(copy.cliConsent()).toEqual(['claude'])
  })

  it('gives the machine copy the project of a listed task and of a chain current one', () => {
    const state = emptyChainState()
    state.active.push({ project: 'project-1', current: { task: 'ABC-9' } } as unknown as ChainState['active'][number])
    const copy = new BriefCopy()
    expect(copy.received).toBe(false)
    copy.take(hubBrief(sources({ state: () => state })))
    expect(copy.received).toBe(true)
    expect(copy.projectOf('ABC-1')).toBe('project-1')
    expect(copy.projectOf('ABC-9')).toBe('project-1')
    expect(copy.projectOf('DEF-1')).toBeUndefined()
    expect(copy.configStore.current.projects['project-1']).toBe('/machine/one')
  })

  it('names the projects whose every tracker the hub has read, none from a source that does not say (BTN-1994)', () => {
    expect(hubBrief(sources())).not.toHaveProperty('read')
    expect(hubBrief(sources({ readOf: () => false })).read).toEqual([])
    expect(hubBrief(sources({ readOf: (project) => project === 'project-1' })).read).toEqual(['project-1'])
  })

  it("tells a task the hub's trackers no longer hold open: closed or not listed, never a chain's current one or a fix (BTN-1994)", () => {
    const state = emptyChainState()
    state.active.push({ project: 'project-1', current: { task: 'ABC-7' } } as unknown as ChainState['active'][number])
    const copy = new BriefCopy()
    copy.take(hubBrief(sources({ state: () => state, closedOf: () => ['ABC-2'], readOf: () => true })))
    expect(copy.dropped('project-1', 'ABC-1')).toBe(false)
    expect(copy.dropped('project-1', 'ABC-2')).toBe(true)
    expect(copy.dropped('project-1', 'ABC-5')).toBe(true)
    expect(copy.dropped('project-1', 'ABC-7')).toBe(false)
    expect(copy.dropped('project-1', 'ABC-FIX')).toBe(false)
    expect(copy.dropped('project-2', 'DEF-5')).toBe(false)
  })

  it('tells nothing dropped of a project the hub has not read every tracker of, or from a hub that does not say (BTN-1994)', () => {
    const copy = new BriefCopy()
    expect(copy.dropped('project-1', 'ABC-5')).toBe(false)
    copy.take(hubBrief(sources({ closedOf: () => ['ABC-2'], readOf: () => false })))
    expect(copy.dropped('project-1', 'ABC-2')).toBe(false)
    copy.take(hubBrief(sources({ closedOf: () => ['ABC-2'] })))
    expect(copy.dropped('project-1', 'ABC-2')).toBe(false)
    copy.take(hubBrief(sources({ readOf: () => true })))
    expect(copy.dropped('project-1', 'ABC-5')).toBe(false)
  })

  it("carries what the sessions' launch keys are signed with, none before the hub names it (BTN-2077)", () => {
    const copy = new BriefCopy()
    expect(copy.runKey()).toBeUndefined()
    copy.take(hubBrief(sources()))
    expect(copy.runKey()).toBeUndefined()
    copy.take(hubBrief(sources({ runKey: 'signing-secret' })))
    expect(copy.runKey()).toBe('signing-secret')
  })

  it('drops a project chat only once the hub says which chats are active and leaves it out (EKR-215)', () => {
    const [active, closed] = ['chat-123456abcdef', 'chat-abcdef123456']
    const copy = new BriefCopy()
    copy.take(hubBrief(sources({ closedOf: () => [], readOf: () => true })))
    expect(copy.dropped('project-1', active)).toBe(false)
    expect(hubBrief(sources({ chats: () => undefined }))).not.toHaveProperty('chats')
    // A chat is no tracker's: whether the hub has read the project's trackers does not matter.
    copy.take(hubBrief(sources({ chats: () => [active] })))
    expect(copy.dropped('project-1', active)).toBe(false)
    expect(copy.dropped('project-1', closed)).toBe(true)
  })

  it('reads a brief kept from before without counting it as the hub own, and gives way to the hub own (BTN-1226)', () => {
    const state = emptyChainState()
    state.active.push({ project: 'project-1', current: { task: 'ABC-9' }, paused: false } as unknown as ChainState['active'][number])
    const copy = new BriefCopy()
    expect(copy.held).toBe(false)
    copy.keep(hubBrief(sources({ state: () => state })))
    expect(copy).toMatchObject({ received: false, held: true })
    expect(copy.currentOf('ABC-9')).toBe('project-1')
    expect(copy.configStore.current.projects['project-1']).toBe('/machine/one')
    copy.take(hubBrief(sources()))
    copy.keep(hubBrief(sources({ state: () => state })))
    expect(copy.received).toBe(true)
    expect(copy.currentOf('ABC-9')).toBeUndefined()
  })

  it('sends the brief only when it changed, and again after a failed send or a new connection', async () => {
    let unattended = false
    const tell = vi.fn(async () => {})
    const sender = new BriefSender(() => ({ ...hubBrief(sources()), unattended }), tell)
    await sender.send()
    await sender.send()
    expect(tell).toHaveBeenCalledTimes(1)
    unattended = true
    await sender.send()
    expect(tell).toHaveBeenCalledTimes(2)
    sender.forget()
    await sender.send()
    expect(tell).toHaveBeenCalledTimes(3)
    tell.mockRejectedValueOnce(new Error('offline'))
    unattended = false
    await expect(sender.send()).rejects.toThrow('offline')
    await sender.send()
    expect(tell).toHaveBeenCalledTimes(5)
  })
})

describe("a project's tracker server from the hub's config (EKR-195)", () => {
  const config = parseConfig({ projects: [
    { id: 'project-1', key: 'ABC', repo: '/hub/one', tracker: 'builtin' },
    { id: 'project-2', key: 'DEF', repo: '/hub/two', tracker: 'huly' },
    { id: 'project-3', key: 'GHI', repo: '/hub/three', tracker: 'github', github: 'octo-org/example' },
  ] })

  it("names the built-in tracker's own tasks server, required while the project has no brief", () => {
    expect(trackerServer(config, () => false, 'project-1')).toEqual({ server: 'tasks', required: true })
    expect(trackerServer(config, () => true, 'project-1')).toEqual({ server: 'tasks', required: false })
  })

  it("names the tasks server besides a tracker's own one where it serves the tracker", () => {
    expect(trackerServer(config, () => false, 'project-2')).toEqual({ server: 'huly', required: true, also: 'tasks' })
    expect(trackerServer(config, () => false, 'project-3')).toEqual({ server: 'github', required: true, also: 'tasks' })
  })

  it('names none for a project the config does not hold', () => {
    expect(trackerServer(config, () => false, 'project-9')).toBeUndefined()
  })
})
