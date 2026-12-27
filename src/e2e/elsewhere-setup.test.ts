import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { commitAndMerge } from './agent.fixture.js'
import type { StepJob } from '../jobs/model.js'
import { joinHub } from '../link/machine-transport.js'
import { isRefusal, parseToken } from '../link/protocol.js'
import type { HubBuild, MachineAbout, MachineCard } from '../link/view.js'
import { MARK_FILE } from '../machine/marks.js'
import { isTrusted } from '../projects/check.js'
import { Elsewhere } from './elsewhere.fixture.js'
import { ACCOUNT, FORGE_URL, Harness, PROJECT_ID } from './service.fixture.js'
import { scaled } from '../../test/slow-runner.js'

/** A machine elsewhere joined and connected to the project: its clone, its folder's checks, its build (BTN-1867). */
describe('a machine elsewhere set up for a project', { timeout: scaled(180_000) }, () => {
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

  /** The hub on the forge, `prepared` run on its checkouts, and the machine joined but connected to nothing. */
  async function joined(prepared?: () => void, options?: Parameters<Elsewhere['join']>[0]): Promise<string> {
    run.forge = true
    await run.start(() => {
      elsewhere.prepare()
      prepared?.()
    })
    return elsewhere.join(options)
  }

  /** "Connect" of the project's section "Machines": the job once it is done or stopped on a failed step; no `clone` — the folder decides, as from the page. */
  async function connect(machine: string, clone?: boolean): Promise<StepJob> {
    await run.post('machines/connect', { project: PROJECT_ID, machine, clone })
    let job: StepJob | undefined
    await run.until(() => {
      job = run.service.getState().jobs?.find((each) => each.kind === 'machine' && each.project === PROJECT_ID)
      return job !== undefined && (job.done || job.failure !== null)
    }, `the connection's job: ${JSON.stringify(job)}`, { step: 500 })
    return job!
  }

  /**
   * `prepared` of a project whose main branch is `dev`, while the remote's default branch stays `main`. The config is
   * written before `prepared` runs: `run.project.branch` is set at once.
   */
  const onDev = () => {
    run.project.branch = 'dev'
    return () => {
      git(run.repo, 'switch', '-q', '-c', 'dev')
      git(run.repo, 'push', '-q', '-u', 'origin', 'dev')
    }
  }

  it("clones the project onto its main branch, not the remote's default one (BTN-1566)", async () => {
    const machine = await joined(onDev())
    const job = await connect(machine, true)

    expect(job).toMatchObject({ done: true, failure: null })
    expect(git(elsewhere.checkout, 'branch', '--show-current')).toBe('dev')
    // The clone itself stands there: the check of the branch had nothing to switch.
    expect(run.log.join('\n')).not.toContain('switched from main to dev')
  })

  it("switches a clean folder there on the remote's default branch to the project's main branch (BTN-1566)", async () => {
    const dev = onDev()
    const machine = await joined(() => {
      dev()
      execFileSync('git', ['clone', '-q', '-c', 'core.autocrlf=false', '-b', 'main', run.remote, elsewhere.checkout], { stdio: 'pipe' })
      git(elsewhere.checkout, 'remote', 'set-url', 'origin', FORGE_URL)
    })
    expect(git(elsewhere.checkout, 'branch', '--show-current')).toBe('main')
    const job = await connect(machine, false)

    expect(job).toMatchObject({ done: true, failure: null })
    expect(git(elsewhere.checkout, 'branch', '--show-current')).toBe('dev')
    expect(git(elsewhere.checkout, 'rev-parse', '--abbrev-ref', 'dev@{upstream}')).toBe('origin/dev')
  })

  it('takes a clone already there that Claude Code does not trust yet, and marks it (BTN-2438)', async () => {
    const machine = await joined(() => {
      execFileSync('git', ['clone', '-q', '-c', 'core.autocrlf=false', run.remote, elsewhere.checkout], { stdio: 'pipe' })
      git(elsewhere.checkout, 'remote', 'set-url', 'origin', FORGE_URL)
    })
    const files = elsewhere.context.claudeConfigs()
    const trusted = () => files.map((file) => existsSync(file) && isTrusted(JSON.parse(readFileSync(file, 'utf8')), elsewhere.checkout))
    expect(trusted()).not.toContain(true)
    const job = await connect(machine)

    expect(job).toMatchObject({ done: true, failure: null })
    expect(job.steps.find((step) => step.id === 'machine-trust')?.state).toBe('done')
    expect(trusted()).not.toContain(false)
  })

  it("asks a machine run from a checkout of another commit, the version string the same, to come to the hub's commit (BTN-1609)", async () => {
    const asked: HubBuild[] = []
    const behind = '0'.repeat(40)
    const machine = await joined(undefined, {
      about: { commit: behind },
      update: {
        follow: async (build) => {
          asked.push(build)
          return null
        },
      },
    })
    const hub = git(process.cwd(), 'rev-parse', 'HEAD')
    // The hub logs the move only once the machine's answer is back over the link, after `follow` ran.
    const moves = `machine ${machine} (Elsewhere) moves to the hub's ${hub}`
    await run.until(() => run.log.some((line) => line.includes(moves)), 'the hub logged the machine moving to its build')

    expect(asked).toEqual([expect.objectContaining({ commit: hub })])
    // Another commit on the same API still works: the machine takes the project.
    expect(await connect(machine, true)).toMatchObject({ done: true, failure: null })
    expect(asked).toHaveLength(1)
  })

  /** The project's hub folder gone, as after a hub moved to another computer (BTN-1554): no repository to read remotes from. */
  const hubFolderGone = () => renameSync(run.repo, `${run.repo}-moved`)

  it('takes the clone already on the machine for a project whose hub folder is gone (BTN-1554)', async () => {
    const machine = await joined(() => {
      execFileSync('git', ['clone', '-q', '-c', 'core.autocrlf=false', run.remote, elsewhere.checkout], { stdio: 'pipe' })
      git(elsewhere.checkout, 'remote', 'set-url', 'origin', FORGE_URL)
    })
    hubFolderGone()
    const job = await connect(machine, false)

    expect(job).toMatchObject({ done: true, failure: null })
    expect(JSON.stringify(job)).not.toContain('pool.foreignRepo')
  })

  it('refuses a clone for a project whose hub folder is gone, naming the missing repository, not a blank remote (BTN-1554)', async () => {
    const machine = await joined()
    hubFolderGone()
    const job = await connect(machine, true)

    expect(JSON.stringify(job.failure)).toContain('pool.hubNoRepository')
    expect(JSON.stringify(job)).not.toContain('pool.hubNoRemote')
  })

  it('takes over a folder with the mark of a machine revoked here, and the machine goes on posting (BTN-1555)', async () => {
    const machine = await joined(() => {
      execFileSync('git', ['clone', '-q', '-c', 'core.autocrlf=false', run.remote, elsewhere.checkout], { stdio: 'pipe' })
      git(elsewhere.checkout, 'remote', 'set-url', 'origin', FORGE_URL)
    }, { marks: true })
    // The folder still has the mark of a machine that served it before it moved and was revoked.
    const invite = await run.answer<{ line: string }>('machines/invite', { name: 'Old desktop', address: '127.0.0.1' })
    const about: MachineAbout = { host: 'old-desktop', os: 'linux test', evenKeel: '0.0.0', node: process.versions.node, git: '2.47.0', agents: {}, gitUser: true, root: elsewhere.root }
    const old = await joinHub(parseToken(invite.line)!, about, 5_000)
    if (isRefusal(old)) throw new Error(`refused: ${old.refused}`)
    await run.post('machines/revoke', { machine: old.machine })
    const mark = join(elsewhere.checkout, '.git', MARK_FILE)
    writeFileSync(mark, `${JSON.stringify({ machine: old.machine, name: 'old-desktop' })}\n`)

    // The checks after the take-over are answered by the machine's later posts: a queue stood behind it never ends the job.
    const job = await connect(machine, false)

    expect(job).toMatchObject({ done: true, failure: null })
    expect(run.log.join('\n')).toContain(`has the mark of machine ${old.machine} (Old desktop), revoked here: it is taken over`)
    expect(JSON.parse(readFileSync(mark, 'utf8'))).toMatchObject({ machine })
  })

  it("marks a machine whose snapshot is over the link's limit and fails its connection at once, till a snapshot reaches the hub (BTN-1560)", async () => {
    let heavy = false
    const bytes = 9 * 1024 * 1024
    const machine = await joined(undefined, {
      transport: (transport) => ({
        ...transport,
        snapshot: async (post) => {
          if (!heavy) return transport.snapshot(post)
          // The class of the service's modules, loaded anew by the bench: the machine's end tells it by `instanceof`.
          const { SNAPSHOT_PATH, TooLarge } = await import('../link/protocol.js')
          throw new TooLarge(SNAPSHOT_PATH, bytes, 'facts.sessions 9.0 MB')
        },
      }),
    })
    // Back on the link its state is over 8 MB, as on a computer that served the project as a hub: the transport does not send it.
    elsewhere.offLink()
    heavy = true
    await elsewhere.backOnLink()
    const mark = () => run.service.machineLink.network.stateTooLarge(machine)
    await run.until(() => mark() !== undefined, 'the machine marked over the limit')
    expect(mark()).toMatchObject({ bytes })
    const cards = await run.answer<MachineCard[]>('machines/cards', {})
    expect(cards.find((card) => card.id === machine)?.stateTooLarge).toMatchObject({ bytes })

    // Its service calls are refused at once: the connection's steps neither wait for it nor stand running.
    const job = await connect(machine, true)
    expect(job.failure).toMatchObject({ code: 'machines.tooLarge' })

    heavy = false
    await run.until(() => mark() === undefined, 'the mark gone with the next snapshot')
  })

  it("offers the machine's global Claude folder, signed in to the hub's account but not added, and adds it on \"Use it\" (BTN-1568)", async () => {
    // The machine's CLI folder is signed in to the account the hub's folder is.
    run.agent.statuses.set('global', { email: `${ACCOUNT}@example.com` })
    const machine = await joined()
    const signIn = () => run.service.getState().machineSignIns?.find((each) => each.machine === machine)
    await run.until(() => signIn()?.globals !== undefined, `the machine offers its global folder: ${JSON.stringify(signIn())}`)
    expect(signIn()).toMatchObject({ globals: [{ key: 'global', agent: 'claude', email: `${ACCOUNT}@example.com` }] })
    expect(signIn()!.accounts.map((each) => each.key)).not.toContain('global')

    await run.post('machines/useGlobal', { machine, agent: 'claude' })
    await run.until(() => signIn()?.accounts.some((each) => each.key === 'global') === true, `the global folder added: ${JSON.stringify(signIn())}`)
    expect(signIn()?.globals).toBeUndefined()
  })

  /** The machine connected with a clone and the project's only machine: the chain runs ABC-1 there. */
  async function connectedOnly(prepared?: () => void): Promise<string> {
    const machine = await joined(prepared)
    expect(await connect(machine, true)).toMatchObject({ done: true, failure: null })
    const { machines } = await run.answer<{ machines: { id: string; own: boolean }[] }>('machines/pool', { project: PROJECT_ID })
    await run.post('machines/enable', { project: PROJECT_ID, machine: machines.find((row) => row.own)!.id, enabled: false })
    return machine
  }

  it("runs a task on the machine's folder of another name signed in to the hub folder's account (BTN-1311)", async () => {
    run.agent.statuses.set('work', { email: `${ACCOUNT}@example.com` })
    run.board.add('ABC-1')
    run.agent.script('ABC-1', commitAndMerge('ABC-1.txt'))
    await connectedOnly(() => renameSync(join(elsewhere.dir, 'accounts', ACCOUNT), join(elsewhere.dir, 'accounts', 'work')))
    await run.startChain(PROJECT_ID)
    await run.until(() => run.board.status('ABC-1') === 'Done', 'ABC-1 done', { limitMs: 10 * 60_000 })

    const launches = run.agent.calls.filter((call) => call.kind === 'launch')
    expect(launches.map((call) => call.task)).toEqual(['ABC-1'])
    expect(launches[0]!.cwd.startsWith(elsewhere.checkout)).toBe(true)
    expect(launches[0]!.account).toBe('work')
  })

  it("runs a task on the machine's folder of another name holding the key of the hub's folder, which has no e-mail (EKR-159)", async () => {
    const keyIn = (folder: string) => {
      const file = join(folder, 'settings.json')
      const settings = (() => { try { return JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown> } catch { return {} } })()
      writeFileSync(file, JSON.stringify({ ...settings, env: { ANTHROPIC_API_KEY: 'sk-ant-api03-0000fake0example' } }))
    }
    // Neither folder tells an e-mail: only the key ties them.
    run.agent.statuses.set(ACCOUNT, { email: null })
    run.agent.statuses.set('work', { email: null })
    run.board.add('ABC-1')
    run.agent.script('ABC-1', commitAndMerge('ABC-1.txt'))
    const machine = await connectedOnly(() => {
      keyIn(join(run.dir, 'accounts', ACCOUNT))
      renameSync(join(elsewhere.dir, 'accounts', ACCOUNT), join(elsewhere.dir, 'accounts', 'work'))
      keyIn(join(elsewhere.dir, 'accounts', 'work'))
    })
    // The hub's panel of the machine names the folder there by the same rule the chain takes it.
    const told = () => run.service.machineLink.network.remote(machine)?.facts()?.accountsHere
    await run.until(() => told()?.[ACCOUNT] !== undefined, `the machine tells its folder of the hub's: ${JSON.stringify(told())}`)
    const cards = await run.answer<MachineCard[]>('machines/cards', {})
    expect(cards.find((card) => card.id === machine)?.accounts.find((each) => each.key === 'work')?.hubKeys).toEqual([ACCOUNT])

    await run.startChain(PROJECT_ID)
    await run.until(() => run.board.status('ABC-1') === 'Done', 'ABC-1 done', { limitMs: 10 * 60_000 })
    const launches = run.agent.calls.filter((call) => call.kind === 'launch')
    expect(launches.map((call) => call.task)).toEqual(['ABC-1'])
    expect(launches[0]!.cwd.startsWith(elsewhere.checkout)).toBe(true)
    expect(launches[0]!.account).toBe('work')
  })

  /** The machine's launch block of the task, once the machine has told it the hub. */
  const blockThere = (machine: string, task: string) => run.service.machineLink.network.port(machine)?.launchBlock(PROJECT_ID, task)

  it("starts paused on the machine's folder of the same name signed in to another account, naming the account absent there (BTN-1311, BTN-1986, BTN-2560)", async () => {
    run.board.add('ABC-1')
    run.agent.script('ABC-1', commitAndMerge('ABC-1.txt'))
    // Only the machine's folder is signed in to another claude.ai account: the hub's of the same name is `script@example.com`.
    const machine = await connectedOnly(() => {
      const file = join(elsewhere.dir, 'accounts', ACCOUNT, '.claude.json')
      writeFileSync(file, JSON.stringify({ oauthAccount: { accountUuid: 'other-account', emailAddress: 'jane@example.com' } }))
    })
    await run.until(() => blockThere(machine, 'ABC-1') !== undefined, 'the machine tells its block of ABC-1')
    // The hub has the account, but the task goes only to the machine: the start names the machine, not the hub.
    await run.startChain(PROJECT_ID)
    expect(run.service.dispatcher.state.active.find((each) => each.project === PROJECT_ID))
      .toMatchObject({ paused: true, error: { code: 'machines.accountAbsent', params: { machine, name: 'Elsewhere' } } })
    expect(run.agent.calls.filter((call) => call.kind === 'launch')).toEqual([])
  })

  it('starts the chain of a project whose account only the machine has, its task going there by its run (BTN-1986)', async () => {
    // The project's account is the machine's folder `work`: the hub has no folder of it.
    run.project.accounts = { claude: 'work' }
    run.agent.statuses.set('work', { email: 'john.doe@example.com' })
    run.board.add('ABC-1')
    run.agent.script('ABC-1', commitAndMerge('ABC-1.txt'))
    const machine = await joined(() => renameSync(join(elsewhere.dir, 'accounts', ACCOUNT), join(elsewhere.dir, 'accounts', 'work')))
    expect(await connect(machine, true)).toMatchObject({ done: true, failure: null })
    await run.post('task/run', { task: 'ABC-1', machines: [machine] })
    const own = run.service.machineLink.own()
    expect(run.service.machineLink.port.launchBlock(PROJECT_ID, 'ABC-1')).toMatchObject({ code: 'machines.accountAbsent' })
    expect(run.service.machineLink.machines.serves(PROJECT_ID, own)).toBe(true)

    await run.startChain(PROJECT_ID)
    await run.until(() => run.board.status('ABC-1') === 'Done', 'ABC-1 done', { limitMs: 10 * 60_000 })
    const launches = run.agent.calls.filter((call) => call.kind === 'launch')
    expect(launches.map((call) => call.task)).toEqual(['ABC-1'])
    expect(launches[0]!.cwd.startsWith(elsewhere.checkout)).toBe(true)
    expect(launches[0]!.account).toBe('work')
  })
})
