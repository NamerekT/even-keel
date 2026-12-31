import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { BuiltinStore } from '../builtin/store.js'
import type { StepJob } from '../jobs/model.js'
import type { ProjectPool } from '../link/view.js'
import { commitAndMerge } from './agent.fixture.js'
import { Elsewhere } from './elsewhere.fixture.js'
import { Harness, PROJECT_ID } from './service.fixture.js'
import { isTrusted } from '../projects/check.js'
import { samePath } from '../paths.js'
import { scaled } from '../../test/slow-runner.js'

const TASKS = 'tasks@even-keel'

/** A project the wizard makes on its main machine elsewhere, its folder without a remote: the hub has none (BTN-2091). */
describe("a project whose main machine is a machine elsewhere", { timeout: scaled(240_000) }, () => {
  let run: Harness
  let elsewhere: Elsewhere

  beforeEach(() => {
    run = new Harness()
    elsewhere = new Elsewhere(run)
  })

  afterEach(async () => {
    await elsewhere.stop()
    await run.stop()
  })

  const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-C', cwd, ...args], { stdio: 'pipe' }).toString().trim()

  /** The bench with the machine joined: its id. */
  async function joined(prepared?: () => void): Promise<string> {
    run.forge = true
    run.project.tracker = 'builtin'
    await run.start(() => {
      elsewhere.prepare()
      prepared?.()
    })
    // The tasks package on the hub, so that the new project's packages step finds it installed.
    await run.post('packages/plugin', { plugin: 'tasks', marketplace: 'even-keel', project: PROJECT_ID })
    await run.until(() => run.service.packages.view().packages.some((each) => each.name === TASKS && each.installed), 'the tasks package installed on the hub')
    return elsewhere.join()
  }

  /** The bench with the machine joined and `solo` of its folder of projects made the project SOLO: the machine and the job, done or failed. */
  async function added(solo: string, prepared?: () => void): Promise<{ machine: string; job: StepJob }> {
    const machine = await joined(prepared)
    return { machine, job: await addSolo(solo, { main: machine, here: false }) }
  }

  /** The wizard's job that makes `solo` the project SOLO, on the machines `where` names; done or failed. */
  async function addSolo(solo: string, where: Record<string, unknown>): Promise<StepJob> {
    run.checkouts.push(solo)
    await run.post('project/add', {
      repo: '', target: solo, branch: '', key: 'SOLO', name: 'Solo', tracker: 'builtin', trackerProject: '',
      profile: null, slot: 0, milestones: [], provider: null, ...where,
    })
    let job: StepJob | undefined
    await run.until(() => {
      // One project is made at a time; its job is about the hub's folder, which is not `solo` with a main machine elsewhere.
      job = run.service.getState().jobs?.find((each) => each.kind === 'project')
      return job !== undefined && (job.done || job.failure !== null)
    }, `the project's job: ${JSON.stringify(job)}`, { step: 500, limitMs: 3 * 60_000 })
    return job!
  }

  it('takes a repository already there that Claude Code does not trust yet, and marks it (BTN-2438)', async () => {
    const solo = join(elsewhere.root, 'solo')
    const { machine, job } = await added(solo, () => {
      execFileSync('git', ['init', '-q', '-b', 'main', solo], { stdio: 'pipe' })
      git(solo, 'commit', '-q', '--allow-empty', '-m', 'first')
    })
    expect(job).toMatchObject({ done: true, failure: null })
    expect(job.steps[0]?.id).toBe('project')
    expect(job.steps.find((step) => step.id === `machine-enable@${machine}`)?.state).toBe('done')
    expect(elsewhere.context.claudeConfigs().map((file) => isTrusted(JSON.parse(readFileSync(file, 'utf8')), solo))).not.toContain(false)

    // Removed, the project no longer takes the folder: it is added again as a new one (BTN-2410).
    const projects = () => Object.entries(run.service.configStore.current.keys).filter(([, key]) => key === 'SOLO').map(([project]) => project)
    const [removed] = projects()
    await run.post('project/remove', { project: removed })
    await run.until(() => !run.service.getState().jobs?.some((each) => samePath(each.subject, solo)), 'the job gone with its project')
    expect(await addSolo(solo, { main: machine, here: false })).toMatchObject({ done: true, failure: null })
    expect(projects()).toEqual([expect.not.stringMatching(removed!)])
  })

  /** An empty repository on a git server, its default branch not the project's (BTN-2728). */
  function gitServer(): string {
    const bare = join(elsewhere.root, '..', 'server.git')
    execFileSync('git', ['init', '-q', '--bare', '-b', 'other', bare], { stdio: 'pipe' })
    return bare
  }

  const soloProject = () => Object.entries(run.service.configStore.current.keys).find(([, key]) => key === 'SOLO')![0]
  const soloHub = () => run.service.configStore.current.projects[soloProject()]!

  it('is sent from the machine to the git server it was given, and the hub clones it from there (BTN-2728)', async () => {
    const solo = join(elsewhere.root, 'solo')
    let server = ''
    const machine = await joined(() => (server = gitServer()))
    const job = await addSolo(solo, { main: machine, here: false, send: true, address: server })
    expect(job).toMatchObject({ done: true, failure: null })
    expect(job.steps.slice(0, 2).map((step) => step.id)).toEqual([`machine-init@${machine}`, 'machine-send'])
    expect(git(server, 'rev-parse', 'main')).toBe(git(solo, 'rev-parse', 'main'))
    expect(git(solo, 'remote', 'get-url', 'origin')).toBe(server)
    expect(git(soloHub(), 'symbolic-ref', '--short', 'HEAD')).toBe('main')
    const pool = await run.answer<ProjectPool>('machines/pool', { project: soloProject() })
    expect(pool.machines.find((each) => each.id === run.service.machineLink.own())?.enabled).toBe(false)
    expect(pool.machines.find((each) => each.id === machine)?.enabled).toBe(true)
  })

  it('made on the hub, is sent to the git server after its entry, and the other machine clones it from there (BTN-2728)', async () => {
    let server = ''
    const machine = await joined(() => (server = gitServer()))
    const solo = join(run.dir, 'solo')
    const job = await addSolo(solo, { send: true, address: server, machines: [{ machine }] })
    expect(job).toMatchObject({ done: true, failure: null })
    const steps = job.steps.map((step) => step.id)
    expect(steps.indexOf('machine-send')).toBe(steps.indexOf('project') + 1)
    expect(git(server, 'rev-parse', 'main')).toBe(git(solo, 'rev-parse', 'main'))
    expect(git(join(elsewhere.root, 'solo'), 'remote', 'get-url', 'origin')).toBe(server)
  })

  it('is made on the machine with no hub folder, and its chain merges there and cleans up after Done without a push', async () => {
    const solo = join(elsewhere.root, 'solo')
    run.agent.script('SOLO-1', commitAndMerge('SOLO-1.txt'))
    const { machine, job } = await added(solo)
    expect(job).toMatchObject({ done: true, failure: null })
    expect(job.steps[0]?.id).toBe(`machine-init@${machine}`)

    const project = Object.entries(run.service.configStore.current.keys).find(([, key]) => key === 'SOLO')![0]
    const hubFolder = run.service.configStore.current.projects[project]!
    expect(existsSync(hubFolder)).toBe(false)
    expect(git(solo, 'rev-list', '--count', 'HEAD')).toBe('1')
    expect(git(solo, 'remote')).toBe('')

    await run.post('builtin/create', { project, title: 'Work on the machine' })
    await run.startChain(project)
    const status = async () => (await new BuiltinStore(run.service.db).get({ project, number: 1 }))?.status.name
    let last: string | undefined
    await run.until(() => {
      void status().then((each) => (last = each))
      return last === 'Done'
    }, 'SOLO-1 done', { limitMs: 10 * 60_000 })
    const lane = () => run.service.dispatcher.state.active.find((chain) => chain.project === project)
    await run.until(() => lane() === undefined || lane()!.current === null, `the lane past SOLO-1: ${JSON.stringify(lane())}`, { limitMs: 5 * 60_000 })

    const launches = run.agent.calls.filter((call) => call.kind === 'launch')
    expect(launches.map((call) => call.task)).toEqual(['SOLO-1'])
    expect(launches[0]!.cwd.startsWith(solo)).toBe(true)
    expect(git(solo, 'log', '-1', '--format=%s', 'main')).toBe('[SOLO-1] Work')
    expect(existsSync(hubFolder)).toBe(false)
    // The cleanup after Done has no remote to push to: it removes the task's worktree all the same.
    await run.until(() => git(solo, 'worktree', 'list').split('\n').length === 1, `the worktree removed: ${git(solo, 'worktree', 'list')}`, { limitMs: 5 * 60_000 })
    expect(lane()?.error ?? null).toBeNull()
    expect(run.log.join('\n')).not.toMatch(/chain: \S+ paused/)

    // The hub has no folder of it (BTN-2466): it is not turned on, its settings name the machine's folder, git is not asked.
    const own = run.service.machineLink.own()
    const pool = () => run.answer<ProjectPool>('machines/pool', { project })
    const name = (await pool()).machines.find((each) => each.id === machine)!.name
    expect((await pool()).home).toEqual({ id: machine, name, folder: solo })
    expect(await run.refused('machines/enable', { project, machine: own, enabled: true })).toEqual({ code: 'pool.hubNoFolder', params: { name } })
    expect((await pool()).machines.find((each) => each.id === own)?.enabled).toBe(false)
    expect(await run.answer('project/branches', { project })).toBeNull()
    expect(run.log.join('\n')).not.toMatch(/were not read/)

    // Another main branch moves the machine's folder alone (BTN-2468), saved in the settings or taken from the folder.
    const form = () => run.service.configStore.view().projects[project]!
    const save = (branch: string) => ({ project, ...form(), branch, base: form() })
    expect(await run.refused('project/settings', save('bad..name'))).toMatchObject({ code: 'config.branch' })
    await run.post('project/settings', save('next'))
    expect(form().branch).toBe('next')
    expect(git(solo, 'symbolic-ref', '--short', 'HEAD')).toBe('next')
    const drift = () => run.service.getState().machineDrift?.[project]?.[machine]
    // The save's answer comes after the folder's new branch: no drift is left from the branch before it (BTN-2629).
    expect(drift()).toBeUndefined()
    git(solo, 'switch', '-q', 'main')
    await run.until(() => drift()?.current === 'main', `the machine's folder off the branch: ${JSON.stringify(drift())}`)
    await run.post('project/branch/adopt', { project, machine })
    expect(form().branch).toBe('main')
    expect(git(solo, 'symbolic-ref', '--short', 'HEAD')).toBe('main')
    expect(existsSync(hubFolder)).toBe(false)

    // A clone made in its place is a folder of the hub's like any other.
    git(elsewhere.root, 'clone', '-q', solo, hubFolder)
    expect((await pool()).home).toBeUndefined()
    await run.post('machines/enable', { project, machine: own, enabled: true })
    expect(await run.answer('project/branches', { project })).toMatchObject({ current: 'main' })
  })
})
