import { describe, expect, it } from 'vitest'
import type { Remote } from '../ci/remote.js'
import type { CloneProgress } from '../git/clone-progress.js'
import { StepJobs, type JobPlan } from '../jobs/runner.js'
import type { FolderProbe, FolderSpec, FolderStep } from '../machine/folder-check.js'
import { fail, notice, type Notice } from '../notice/notice.js'
import type { PoolTarget } from './machine-network.js'
import { JOIN_KIND, stepOf } from '../jobs/model.js'
import { addRemotesOn, addressOf, connectPlan, draftAddress, draftSource, gitSource, joinPlan, onMachines, probeOn, probeProject, type ConnectDeps, type PoolNetwork } from './machine-pool.js'

const PROJECT = '11111111-1111-4111-8111-111111111111'
const LAPTOP = '99999999-9999-4999-8999-999999999999'
const OWN = '88888888-8888-4888-8888-888888888888'
const TARGET: PoolTarget = { id: LAPTOP, name: 'Example laptop', root: '/home/example/projects', roots: ['/home/example/projects'] }
const MINI = '77777777-7777-4777-8777-777777777777'
const MINI_TARGET: PoolTarget = { id: MINI, name: 'Example mini', root: '/Users/example/projects', roots: ['/Users/example/projects'] }

const named = (remotes: Remote[] | null): string => remotes?.map((remote) => `${remote.name}=${remote.url}`).join(' ') ?? 'unknown'

/** The hub's network as the job sees it: each call recorded, the checks answered from `refusals`. */
function fakeNetwork() {
  const calls: string[] = []
  const refusals: Partial<Record<FolderStep, Notice>> = {}
  const probes: Record<string, FolderProbe> = {}
  const lone: string[] = []
  let shown: ((progress: CloneProgress) => void) | undefined
  const network: PoolNetwork = {
    target: async (machine) => {
      if (machine === OWN) throw fail('pool.ownMachine', {})
      return machine === MINI ? MINI_TARGET : TARGET
    },
    folders: () => ({
      probe: async (spec) => {
        calls.push(`probe ${spec.project} ${spec.folder} ${named(spec.remotes)}`)
        return probes[spec.folder] ?? { state: 'free' }
      },
      addRemotes: async (spec) => void calls.push(`addRemotes ${spec.project} ${spec.folder} ${named(spec.remotes)}`),
      check: async (step: FolderStep, spec: FolderSpec) => {
        calls.push(`check ${step} ${spec.folder}${spec.remotes === null ? ' unknown' : ''}`)
        if (spec.lone === true) lone.push(step)
        return refusals[step] ?? null
      },
      clone: async (spec: FolderSpec, source: Remote, others: Remote[]) => {
        calls.push(`clone ${source.name}=${source.url} ${spec.folder}${others.map((other) => ` +${other.name}=${other.url}`).join('')}`)
        shown?.({ stage: 'receiving', percent: 50 })
      },
    }),
    watchClone: (_machine, _project, show) => {
      shown = show
      return () => void (shown = undefined)
    },
    place: async (_target, project, folder) => {
      calls.push(`place ${project} ${folder}`)
      return true
    },
    unplace: async (machine, project) => void calls.push(`unplace ${machine} ${project}`),
    setEnabled: async (project, machine, enabled) => void calls.push(`enable ${project} ${machine} ${enabled}`),
  }
  return { network, calls, refusals, probes, lone }
}

const depsOf = (network: PoolNetwork): ConnectDeps => ({
  network,
  own: () => OWN,
  factsOf: async () => ({
    repo: 'D:\\repos\\abc',
    remotes: [{ name: 'upstream', url: 'https://forge.example.com/other/abc.git' }, { name: 'origin', url: 'https://forge.example.com/team/abc.git' }],
    branch: 'trunk',
    claude: true,
  }),
})

const run = async (plan: JobPlan) => {
  const jobs = new StepJobs()
  const id = jobs.start(plan)
  await jobs.settled(id)
  return { jobs, id, view: () => jobs.view().find((job) => job.id === id)! }
}

describe('connecting a machine to a project', () => {
  it('checks a folder named on the machine, then turns the machine on', async () => {
    const { network, calls } = fakeNetwork()
    const plan = await connectPlan(depsOf(network), PROJECT, { machine: LAPTOP, folder: '/home/example/projects/abc-work', clone: false })
    expect(plan).toMatchObject({ kind: 'machine', subject: 'Example laptop', project: PROJECT })
    const { view } = await run(plan)
    expect(view()).toMatchObject({ done: true, failure: null })
    expect(view().steps.map((step) => step.id)).toEqual(['machine-place', 'machine-repo', 'machine-remote', 'machine-branch', 'machine-trust', 'machine-packages', 'machine-push', 'machine-enable'])
    expect(calls).toEqual([
      `place ${PROJECT} /home/example/projects/abc-work`,
      ...['repo', 'remote', 'branch', 'trust', 'packages', 'push'].map((step) => `check ${step} /home/example/projects/abc-work`),
      `enable ${PROJECT} ${LAPTOP} true`,
    ])
  })

  it("clones from origin into the hub folder name by default, the hub's other remotes added, with the progress on the clone step", async () => {
    const { network, calls } = fakeNetwork()
    const plan = await connectPlan(depsOf(network), PROJECT, { machine: LAPTOP, clone: true })
    const jobs = new StepJobs()
    const progress: unknown[] = []
    jobs.changed = () => {
      const step = jobs.view()[0]?.steps.find((each) => each.id === 'machine-clone')
      if (step?.progress !== undefined) progress.push(step.progress)
    }
    const id = jobs.start(plan)
    await jobs.settled(id)
    expect(calls.slice(0, 2)).toEqual([
      'clone origin=https://forge.example.com/team/abc.git /home/example/projects/abc +upstream=https://forge.example.com/other/abc.git',
      `place ${PROJECT} /home/example/projects/abc`,
    ])
    expect(progress).toContainEqual({ stage: 'receiving', percent: 50 })
  })

  it('stops at a refused check with what to do, goes on from it on Retry, and Cancel takes the machine out of the pool', async () => {
    const { network, calls, refusals } = fakeNetwork()
    refusals.push = { code: 'pool.noPush', params: { remote: 'https://forge.example.com/team/abc.git' } }
    const { jobs, id, view } = await run(await connectPlan(depsOf(network), PROJECT, { machine: LAPTOP, clone: false }))
    expect(view().failure).toMatchObject({ code: 'pool.noPush' })
    expect(view().steps.find((step) => step.id === 'machine-push')?.state).toBe('failed')
    expect(calls.some((call) => call.startsWith('enable'))).toBe(false)

    delete refusals.push
    jobs.retry(id)
    await jobs.settled(id)
    expect(view().done).toBe(true)
    expect(calls.filter((call) => call.startsWith('check repo'))).toHaveLength(1)

    refusals.trust = { code: 'claude.trustWriteFailed', params: { folder: '/home/example/projects/abc' } }
    const second = await run(await connectPlan(depsOf(network), PROJECT, { machine: LAPTOP, clone: false }))
    await second.jobs.cancel(second.id)
    expect(calls.at(-1)).toBe(`unplace ${LAPTOP} ${PROJECT}`)
  })

  it('refuses a folder outside the machine folder of projects and the own machine', async () => {
    const { network, calls } = fakeNetwork()
    const { view } = await run(await connectPlan(depsOf(network), PROJECT, { machine: LAPTOP, folder: '/srv/abc', clone: false }))
    expect(view().failure).toMatchObject({ code: 'pool.outside', params: { folder: '/srv/abc', root: '/home/example/projects' } })
    expect(calls).toEqual([])
    await expect(connectPlan(depsOf(network), PROJECT, { machine: OWN, clone: false })).rejects.toThrow(/hub's own machine/)
  })

})

describe("the wizard's machines (BTN-1297)", () => {
  const creationOf = (calls: string[]): JobPlan => {
    let made: string | undefined
    return {
      kind: 'project',
      subject: 'D:\\repos\\abc',
      steps: [{ id: 'project', run: async () => void (made = PROJECT) }],
      keptAfter: 'project',
      result: () => made,
      undo: async () => void calls.push('undo the project'),
    }
  }

  it('connects each machine once the project is made, a clone into a free folder, a clone already there taken as it is', async () => {
    const { network, calls, probes } = fakeNetwork()
    probes['/Users/example/projects/abc'] = { state: 'clone' }
    const plan = await onMachines(depsOf(network), creationOf(calls), [{ machine: LAPTOP, folder: '/home/example/projects/apps/abc' }, { machine: MINI }], true)
    const { view } = await run(plan)
    expect(view()).toMatchObject({ kind: 'project', done: true, result: PROJECT })
    expect(view().steps.map((step) => step.id).slice(0, 3)).toEqual(['project', `machine-clone@${LAPTOP}`, `machine-place@${LAPTOP}`])
    expect(calls).toContain(`probe ${PROJECT} /home/example/projects/apps/abc ${HUB_REMOTES}`)
    expect(calls).toContain('clone origin=https://forge.example.com/team/abc.git /home/example/projects/apps/abc +upstream=https://forge.example.com/other/abc.git')
    expect(calls.filter((call) => call.startsWith('clone'))).toHaveLength(1)
    expect(calls).toContain(`place ${PROJECT} /Users/example/projects/abc`)
    // The hub stays in the pool: only an unticked hub is turned off.
    expect(calls.filter((call) => call.startsWith('enable'))).toEqual([`enable ${PROJECT} ${LAPTOP} true`, `enable ${PROJECT} ${MINI} true`])
  })

  it('turns the hub off once a machine is on when the hub is not ticked', async () => {
    const { network, calls } = fakeNetwork()
    await run(await onMachines(depsOf(network), creationOf(calls), [{ machine: LAPTOP }], false))
    expect(calls.slice(-2)).toEqual([`enable ${PROJECT} ${LAPTOP} true`, `enable ${PROJECT} ${OWN} false`])
  })

  it("sends the new project from the hub's folder once it is made, before the machines clone it (BTN-2728)", async () => {
    const { network, calls } = fakeNetwork()
    const sent: unknown[] = []
    const hub = { name: () => 'Example hub', folders: () => ({ send: async (spec: unknown) => void sent.push(spec) }) } as unknown as NonNullable<ConnectDeps['hub']>
    const creation = creationOf(calls)
    creation.steps.push({ id: 'packages', run: async () => {} })
    const address = 'https://forge.example.com/team/new.git'
    const { view } = await run(await onMachines({ ...depsOf(network), hub }, creation, [{ machine: LAPTOP }], true, 'auto', { url: address }))
    expect(view()).toMatchObject({ done: true, failure: null })
    expect(view().steps.map((step) => step.id).slice(0, 4)).toEqual(['project', 'machine-send', 'packages', `machine-clone@${LAPTOP}`])
    expect(sent).toEqual([{ project: PROJECT, folder: 'D:\\repos\\abc', branch: 'trunk', url: address }])
  })

  it("a machine whose folder is taken fails alone: the next one is connected, the failure stays on that machine's step", async () => {
    const { network, calls, probes } = fakeNetwork()
    const taken = notice('pool.foreignRepo', { folder: '/home/example/projects/abc', remote: 'https://forge.example.com/other/abc.git' })
    probes['/home/example/projects/abc'] = { state: 'taken', notice: taken }
    const { view } = await run(await onMachines(depsOf(network), creationOf(calls), [{ machine: LAPTOP }, { machine: MINI }], true))
    expect(view()).toMatchObject({ done: false, failure: taken, result: PROJECT })
    expect(view().steps.find((step) => step.id === `machine-clone@${LAPTOP}`)).toMatchObject({ state: 'failed', failure: taken })
    expect(view().steps.find((step) => step.id === `machine-enable@${MINI}`)).toMatchObject({ state: 'done' })
    expect(calls).not.toContain(`place ${PROJECT} /home/example/projects/abc`)
  })

  it('probes a folder inside the machine folder of projects only, for a project not made yet', async () => {
    const { network, calls } = fakeNetwork()
    expect(await probeOn(network, LAPTOP, '/home/example/projects/abc', 'https://forge.example.com/team/abc.git')).toEqual({ state: 'free' })
    expect(calls).toEqual(['probe draft /home/example/projects/abc origin=https://forge.example.com/team/abc.git'])
    expect(await probeOn(network, LAPTOP, '/srv/abc', 'https://forge.example.com/team/abc.git')).toEqual({
      state: 'taken',
      notice: { code: 'pool.outside', params: { folder: '/srv/abc', root: '/home/example/projects' } },
    })
  })

  it('probes a folder for a project already made against its remotes', async () => {
    const { network, calls } = fakeNetwork()
    expect(await probeProject(depsOf(network), PROJECT, LAPTOP, '/home/example/projects/abc')).toEqual({ state: 'free' })
    expect(calls).toEqual([`probe ${PROJECT} /home/example/projects/abc ${HUB_REMOTES}`])
  })

  it("adds the hub folder's remotes to a clone there by their names, never outside the machine's folder of projects (BTN-1806)", async () => {
    const { network, calls } = fakeNetwork()
    await addRemotesOn(depsOf(network), PROJECT, LAPTOP, '/home/example/projects/abc')
    expect(calls).toEqual([`addRemotes ${PROJECT} /home/example/projects/abc ${HUB_REMOTES}`])
    await expect(addRemotesOn(depsOf(network), PROJECT, LAPTOP, '/srv/abc')).rejects.toMatchObject({ notice: { code: 'pool.outside' } })
    const unknown: ConnectDeps = { ...depsOf(network), factsOf: async () => ({ repo: 'D:\\repos\\moved', remotes: null, branch: 'trunk', claude: true }) }
    await expect(addRemotesOn(unknown, PROJECT, LAPTOP, '/home/example/projects/abc')).rejects.toMatchObject({ notice: { code: 'pool.hubNoRepository' } })
    expect(calls).toHaveLength(1)
  })
})

const HUB_REMOTES = 'upstream=https://forge.example.com/other/abc.git origin=https://forge.example.com/team/abc.git'

describe('a project with no repository of its own on the hub (BTN-1554)', () => {
  const MOVED = 'D:\\repos\\moved'
  const unknownOf = (network: PoolNetwork): ConnectDeps => ({ ...depsOf(network), factsOf: async () => ({ repo: MOVED, remotes: null, branch: 'trunk', claude: true }) })
  const HAS_REPO = '/home/example/projects/abc'
  const taken = { state: 'clone', notice: notice('pool.hubNoRepositoryTaken', { folder: HAS_REPO }) } as const

  it('takes a clone already on the machine as it is, its own remotes checked', async () => {
    const { network, calls, probes } = fakeNetwork()
    probes[HAS_REPO] = taken
    expect(await probeProject(unknownOf(network), PROJECT, LAPTOP, HAS_REPO)).toEqual(taken)
    expect(calls).toEqual([`probe ${PROJECT} ${HAS_REPO} unknown`])

    calls.length = 0
    const { view } = await run(await connectPlan(unknownOf(network), PROJECT, { machine: LAPTOP, folder: HAS_REPO, clone: 'auto' }))
    expect(view()).toMatchObject({ done: true, failure: null })
    expect(calls).toContain(`check remote ${HAS_REPO} unknown`)
    expect(calls.at(-1)).toBe(`enable ${PROJECT} ${LAPTOP} true`)
  })

  it('refuses a clone, with no remote to clone from, by its own code rather than another repository', async () => {
    const { network, calls } = fakeNetwork()
    const refusal = { state: 'taken', notice: notice('pool.hubNoRepository', { repo: MOVED }) }
    expect(await probeProject(unknownOf(network), PROJECT, LAPTOP, '/home/example/projects/empty')).toEqual(refusal)
    for (const clone of [true, 'auto'] as const) {
      const { view } = await run(await connectPlan(unknownOf(network), PROJECT, { machine: LAPTOP, folder: '/home/example/projects/empty', clone }))
      expect(view().failure).toMatchObject({ code: 'pool.hubNoRepository', params: { repo: MOVED } })
    }
    expect(calls.some((call) => call.startsWith('clone'))).toBe(false)
  })
})

describe('a project whose main machine is a machine elsewhere, without a remote (BTN-2091)', () => {
  const SOLO = '/home/example/projects/solo'
  const soloOf = (network: PoolNetwork, away: Array<{ id: string; name: string }>): ConnectDeps => ({
    ...depsOf(network),
    factsOf: async () => ({ repo: 'D:\\repos\\solo', remotes: null, branch: 'trunk', claude: true, away }),
  })

  it("checks the project's only folder as lone, so it needs no remote", async () => {
    const { network, lone } = fakeNetwork()
    const { view } = await run(await connectPlan(soloOf(network, [{ id: LAPTOP, name: 'Example laptop' }]), PROJECT, { machine: LAPTOP, folder: SOLO, clone: false }))
    expect(view()).toMatchObject({ done: true, failure: null })
    expect(lone).toEqual(['repo', 'remote', 'branch', 'trust', 'packages', 'push'])
  })

  it('refuses a second machine with "add a remote first", naming the machine the project lives on', async () => {
    const { network, calls, lone, refusals, probes } = fakeNetwork()
    const deps = soloOf(network, [{ id: LAPTOP, name: 'Example laptop' }, { id: MINI, name: 'Example mini' }])
    const first = { code: 'pool.addRemoteFirst', params: { name: 'Example laptop' } }
    expect(await probeProject(deps, PROJECT, MINI, '/Users/example/projects/solo')).toEqual({ state: 'taken', notice: first })
    probes['/Users/example/projects/bare'] = { state: 'taken', notice: notice('pool.folderNoRemote', {}) }
    expect(await probeProject(deps, PROJECT, MINI, '/Users/example/projects/bare')).toEqual({ state: 'taken', notice: first })
    await expect(addRemotesOn(deps, PROJECT, MINI, '/Users/example/projects/solo')).rejects.toMatchObject({ notice: first })

    const cloned = await run(await connectPlan(deps, PROJECT, { machine: MINI, folder: '/Users/example/projects/solo', clone: true }))
    expect(cloned.view().failure).toMatchObject(first)
    refusals.remote = notice('pool.folderNoRemote', {})
    const checked = await run(await connectPlan(deps, PROJECT, { machine: MINI, folder: '/Users/example/projects/bare', clone: false }))
    expect(checked.view().failure).toMatchObject(first)
    expect(lone).toEqual([])
    expect(calls.some((call) => call.startsWith('clone') || call.startsWith('addRemotes'))).toBe(false)
  })
})

describe('a project that lives on one machine, sent to a git server (BTN-2726)', () => {
  const ADDRESS = 'https://forge.example.com/team/abc.git'
  const HOME_FOLDER = '/Users/example/projects/abc'

  /** The hub's own machine as the job sees it, and the project's remotes as the folders know them after a send. */
  function hubAndHome(hubHasFolder: boolean) {
    const fake = fakeNetwork()
    const sent: Remote[] = []
    const folders = (at: string) => ({
      ...fake.network.folders(TARGET),
      source: async (spec: { folder: string }) => {
        fake.calls.push(`source@${at} ${spec.folder}`)
        return { remotes: [...sent], ...(sent.length > 0 && { published: true }) }
      },
      checkAddress: async (_spec: unknown, url: string) => {
        fake.calls.push(`address@${at} ${url}`)
        return 'empty' as const
      },
      send: async (spec: { folder: string; url?: string }) => {
        fake.calls.push(`send@${at} ${spec.folder} ${spec.url ?? '-'}`)
        sent.push({ name: 'origin', url: spec.url! })
      },
    })
    const network: PoolNetwork = { ...fake.network, folders: (target) => folders(target.id === MINI ? 'mini' : 'laptop') }
    const hub: NonNullable<ConnectDeps['hub']> = {
      name: () => 'Example hub',
      folders: () => folders('hub'),
      taken: (_project, folder) => folder === 'D:\\repos\\other',
      watchClone: () => () => {},
      record: async (project, folder) => {
        fake.calls.push(`record ${project} ${folder}`)
        return async () => void fake.calls.push(`restore ${project}`)
      },
    }
    const deps: ConnectDeps = {
      network,
      own: () => OWN,
      hub,
      factsOf: async () => ({
        repo: 'D:\\repos\\abc',
        remotes: hubHasFolder ? [...sent] : null,
        branch: 'trunk',
        claude: true,
        away: [{ id: MINI, name: 'Example mini' }],
        ...(!hubHasFolder && { home: { id: MINI, name: 'Example mini', folder: HOME_FOLDER } }),
      }),
    }
    return { ...fake, network, deps, sent }
  }

  it("sends from the hub's folder first, then clones from the address just given", async () => {
    const { deps, calls } = hubAndHome(true)
    const plan = await connectPlan(deps, PROJECT, { machine: LAPTOP, clone: 'auto', send: { url: ADDRESS } })
    const { view } = await run(plan)
    expect(view()).toMatchObject({ done: true, failure: null })
    expect(view().steps.map((step) => step.id).slice(0, 2)).toEqual(['machine-send', 'machine-clone'])
    expect(calls.slice(0, 3)).toEqual([`send@hub D:\\repos\\abc ${ADDRESS}`, `probe ${PROJECT} /home/example/projects/abc origin=${ADDRESS}`, `clone origin=${ADDRESS} /home/example/projects/abc`])
  })

  it('sends from the machine the project lives on where the hub has no folder, and takes the address from there', async () => {
    const { deps, calls } = hubAndHome(false)
    const { view } = await run(await connectPlan(deps, PROJECT, { machine: LAPTOP, clone: 'auto', send: { url: ADDRESS } }))
    expect(view()).toMatchObject({ done: true, failure: null })
    expect(calls[0]).toBe(`send@mini ${HOME_FOLDER} ${ADDRESS}`)
    expect(calls).toContain(`clone origin=${ADDRESS} /home/example/projects/abc`)
  })

  it("turns the hub on: the project sent from its machine, cloned into the hub's folder, recorded and checked", async () => {
    const { deps, calls } = hubAndHome(false)
    const plan = await connectPlan(deps, PROJECT, { machine: OWN, folder: 'D:\\repos\\new', clone: 'auto', send: { url: ADDRESS } })
    expect(plan).toMatchObject({ kind: 'machine', subject: 'Example hub', project: PROJECT })
    const { view } = await run(plan)
    expect(view()).toMatchObject({ done: true, failure: null })
    expect(calls).toEqual([
      `send@mini ${HOME_FOLDER} ${ADDRESS}`,
      `source@mini ${HOME_FOLDER}`,
      `probe ${PROJECT} D:\\repos\\new origin=${ADDRESS}`,
      `clone origin=${ADDRESS} D:\\repos\\new`,
      `record ${PROJECT} D:\\repos\\new`,
      ...['repo', 'remote', 'branch', 'trust', 'packages', 'push'].map((step) => `check ${step} D:\\repos\\new`),
      `enable ${PROJECT} ${OWN} true`,
    ])
  })

  it("puts the hub's folder back on Cancel, and refuses a folder of another project", async () => {
    const { deps, calls, refusals } = hubAndHome(false)
    refusals.push = notice('pool.noPush', { remote: ADDRESS })
    const stopped = await run(await connectPlan(deps, PROJECT, { machine: OWN, folder: 'D:\\repos\\new', clone: 'auto', send: { url: ADDRESS } }))
    expect(stopped.view().failure).toMatchObject({ code: 'pool.noPush' })
    await stopped.jobs.cancel(stopped.id)
    expect(calls).toContain(`restore ${PROJECT}`)
    const other = await run(await connectPlan(deps, PROJECT, { machine: OWN, folder: 'D:\\repos\\other', clone: 'auto' }))
    expect(other.view().failure).toMatchObject({ code: 'pool.otherProjectFolder' })
  })

  it('tells the window what the git server holds: no address, one without the branch, one with the project', async () => {
    const { deps, sent } = hubAndHome(false)
    expect(await gitSource(deps, PROJECT, OWN)).toEqual({ state: 'noRemote', from: 'Example mini', branch: 'trunk' })
    sent.push({ name: 'origin', url: 'https://user:token@forge.example.com/team/abc.git' })
    expect(await gitSource(deps, PROJECT, OWN)).toEqual({ state: 'ready', from: 'Example mini', branch: 'trunk', address: 'https://forge.example.com/team/abc.git' })
    const unpushed: ConnectDeps = { ...deps, network: { ...deps.network, folders: (target) => ({ ...deps.network.folders(target), source: async () => ({ remotes: [{ name: 'origin', url: ADDRESS }], published: false }) }) } }
    expect(await gitSource(unpushed, PROJECT, OWN)).toMatchObject({ state: 'notPushed', address: ADDRESS })
  })

  it('says the machine of the project cannot be asked, and checks a typed address from there', async () => {
    const { deps, calls } = hubAndHome(false)
    expect(await addressOf(deps, PROJECT, OWN, ADDRESS)).toBe('empty')
    expect(calls).toContain(`address@mini ${ADDRESS}`)
    const off: ConnectDeps = { ...deps, network: { ...deps.network, folders: () => { throw fail('pool.offline', { name: 'Example mini' }) } } }
    expect(await gitSource(off, PROJECT, OWN)).toEqual({ state: 'unreachable', from: 'Example mini', branch: 'trunk', notice: { code: 'pool.offline', params: { name: 'Example mini' } } })
  })

  it("asks the hub's own folder against the project's remotes, and names no remote where there is none", async () => {
    const { deps, probes, calls } = hubAndHome(false)
    expect(await probeProject(deps, PROJECT, OWN, 'D:\\repos\\new')).toEqual({ state: 'free' })
    expect(calls).toContain(`probe ${PROJECT} D:\\repos\\new `)
    expect(await probeProject(deps, PROJECT, OWN, 'D:\\repos\\other')).toMatchObject({ state: 'taken', notice: { code: 'pool.otherProjectFolder' } })
    probes['D:\\repos\\full'] = { state: 'taken', notice: notice('pool.hubNoRemote', {}) }
    expect(await probeProject(deps, PROJECT, OWN, 'D:\\repos\\full')).toEqual({ state: 'taken', notice: { code: 'pool.folderNotEmpty', params: { folder: 'D:\\repos\\full' } } })
  })
})

describe("the wizard's git server, of a project not made yet (BTN-2728)", () => {
  const ADDRESS = 'https://forge.example.com/team/new.git'
  const FOLDER = '/home/example/projects/new'

  function draftDeps(published?: boolean) {
    const fake = fakeNetwork()
    const folders = (at: string) =>
      ({
        source: async (spec: { project: string; folder: string; branch: string }) => {
          fake.calls.push(`source@${at} ${spec.project} ${spec.folder} ${spec.branch}`)
          return { remotes: [{ name: 'origin', url: 'https://user:token@forge.example.com/team/new.git' }], published }
        },
        checkAddress: async (spec: { project: string; folder: string }, url: string) => {
          fake.calls.push(`address@${at} ${spec.project} ${spec.folder} ${url}`)
          return 'empty'
        },
      }) as unknown as ReturnType<PoolNetwork['folders']>
    const hub = { name: () => 'Example hub', folders: () => folders('hub') } as unknown as NonNullable<ConnectDeps['hub']>
    return { ...fake, deps: { network: { ...fake.network, folders: () => folders('laptop') }, own: () => OWN, hub } }
  }

  it('asks the folder on the main machine what its git server holds, the address without its token', async () => {
    const { deps, calls } = draftDeps(false)
    const of = { from: LAPTOP, folder: FOLDER, branch: 'trunk' }
    expect(await draftSource(deps, of)).toEqual({ state: 'notPushed', from: 'Example laptop', branch: 'trunk', address: ADDRESS })
    expect(await draftSource(deps, { ...of, from: OWN })).toMatchObject({ state: 'notPushed', from: 'Example hub' })
    expect(calls).toEqual([`source@laptop draft ${FOLDER} trunk`, `source@hub draft ${FOLDER} trunk`])
  })

  it('checks a typed address from the main machine, and keeps to its folders of projects', async () => {
    const { deps, calls } = draftDeps()
    const of = { from: LAPTOP, folder: FOLDER, branch: 'trunk' }
    expect(await draftAddress(deps, of, ADDRESS)).toBe('empty')
    expect(calls).toEqual([`address@laptop draft ${FOLDER} ${ADDRESS}`])
    await expect(draftAddress(deps, { ...of, folder: '/srv/new' }, ADDRESS)).rejects.toMatchObject({ notice: { code: 'pool.outside' } })
  })

  it('takes a free folder on another machine before there is an address, and calls a repository there not empty', async () => {
    const { network, calls, probes } = fakeNetwork()
    expect(await probeOn(network, LAPTOP, FOLDER, '')).toEqual({ state: 'free' })
    expect(calls).toEqual([`probe draft ${FOLDER} `])
    probes[FOLDER] = { state: 'taken', notice: notice('pool.hubNoRemote', {}) }
    expect(await probeOn(network, LAPTOP, FOLDER, '')).toEqual({ state: 'taken', notice: { code: 'pool.folderNotEmpty', params: { folder: FOLDER } } })
  })
})

describe('connecting a machine that joined to several projects', () => {
  const OTHER = '22222222-2222-4222-8222-222222222222'

  it('runs each project in turn in one job, its steps named by the project', async () => {
    const { network, calls } = fakeNetwork()
    const plan = await joinPlan(depsOf(network), LAPTOP, [
      { project: PROJECT, clone: true },
      { project: OTHER, clone: false, folder: '/home/example/projects/other' },
    ])
    expect(plan).toMatchObject({ kind: JOIN_KIND, subject: 'Example laptop' })
    expect(plan.project).toBeUndefined()
    const { view } = await run(plan)
    expect(view()).toMatchObject({ done: true, failure: null })
    const ids = view().steps.map((step) => step.id)
    expect(ids.slice(0, 2)).toEqual([`machine-clone@${PROJECT}`, `machine-place@${PROJECT}`])
    expect(ids).toContain(`machine-place@${OTHER}`)
    expect(ids.at(-1)).toBe(`machine-enable@${OTHER}`)
    expect(stepOf(`machine-push@${OTHER}`)).toEqual({ step: 'machine-push', project: OTHER })
    expect(stepOf('machine-push')).toEqual({ step: 'machine-push' })
    expect(calls.filter((call) => call.startsWith('enable'))).toEqual([`enable ${PROJECT} ${LAPTOP} true`, `enable ${OTHER} ${LAPTOP} true`])
    expect(calls).toContain(`place ${OTHER} /home/example/projects/other`)
  })

  it('Cancel takes back only the project not yet connected', async () => {
    const { network, calls } = fakeNetwork()
    const plan = await joinPlan(depsOf(network), LAPTOP, [
      { project: PROJECT, clone: false },
      { project: OTHER, clone: false, folder: '/srv/other' },
    ])
    const { jobs, id, view } = await run(plan)
    expect(view().failure).toMatchObject({ code: 'pool.outside' })
    await jobs.cancel(id)
    expect(calls.filter((call) => call.startsWith('unplace'))).toEqual([])

    const { network: second, calls: made, refusals } = fakeNetwork()
    refusals.push = { code: 'pool.noPush', params: { remote: 'https://forge.example.com/team/abc.git' } }
    const failed = await run(await joinPlan(depsOf(second), LAPTOP, [{ project: PROJECT, clone: false }]))
    await failed.jobs.cancel(failed.id)
    expect(made.at(-1)).toBe(`unplace ${LAPTOP} ${PROJECT}`)
  })

  it('refuses no project at all', async () => {
    const { network } = fakeNetwork()
    await expect(joinPlan(depsOf(network), LAPTOP, [])).rejects.toThrow()
  })
})
