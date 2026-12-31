import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Remote } from '../ci/remote.js'
import type { GitResult } from '../git/types.js'
import { StepJobs, type JobPlan } from '../jobs/runner.js'
import type { FolderRead, FolderReadSpec } from '../machine/services.js'
import type { CreationDeps } from '../projects/creation.js'
import type { ProjectDraft } from '../projects/state.js'
import type { PoolNetwork } from './machine-pool.js'
import type { PoolTarget } from './machine-network.js'
import { awayCheck, awayPlan, type AwayPlanDeps } from './away-project.js'

const PROJECT = '11111111-1111-4111-8111-111111111111'
const LAPTOP = '99999999-9999-4999-8999-999999999999'
const MINI = '77777777-7777-4777-8777-777777777777'
const OWN = '88888888-8888-4888-8888-888888888888'
const ROOT = '/home/example/projects'
const SOLO = `${ROOT}/solo`
const REMOTE = 'https://forge.example.com/team/solo.git'
const CHECKS = ['repo', 'remote', 'branch', 'trust', 'packages', 'push']
const base: ProjectDraft = { repo: '', branch: '', key: 'SOLO', name: '', tracker: 'fake', trackerProject: '', profile: null, slot: 0, milestones: [], provider: null }

let ownDir: string
beforeEach(() => {
  ownDir = mkdtempSync(join(tmpdir(), 'away-project-'))
})
afterEach(() => rmSync(ownDir, { recursive: true, force: true }))

const readOf = (fields: Partial<FolderRead> = {}, repo: Partial<FolderRead['repo']> = {}): FolderRead => ({
  repo: { root: SOLO, current: null, suggested: null, branches: null, notice: null, ...repo },
  source: 'new',
  remote: null,
  platform: 'linux',
  trusted: null,
  ...fields,
})

/** The hub's side of a project made on a machine elsewhere: each call to the machine and the hub recorded. */
function depsOf(read: FolderRead) {
  const calls: string[] = []
  const reads: FolderReadSpec[] = []
  const added: ProjectDraft[] = []
  const branches: Array<string | null> = []
  let hubRemotes: Remote[] | null = null
  const targets: Record<string, PoolTarget> = {
    [LAPTOP]: { id: LAPTOP, name: 'Example laptop', root: ROOT, roots: [ROOT, '/mnt/disk'], cli: 'even-keel' },
    [MINI]: { id: MINI, name: 'Example mini', root: '/Users/example/projects', roots: ['/Users/example/projects'] },
  }
  const network = {
    target: async (machine: string) => targets[machine]!,
    folders: (target: PoolTarget) => ({
      read: async (spec: FolderReadSpec) => {
        reads.push(spec)
        return read
      },
      init: async (spec: { folder: string; branch: string; claude: boolean }) => void calls.push(`init@${target.id} ${spec.folder} ${spec.branch} ${spec.claude}`),
      probe: async () => (read.source === 'new' ? { state: 'free' as const } : { state: 'clone' as const }),
      check: async (step: string, spec: { folder: string; lone?: boolean }) => {
        calls.push(`check ${step}@${target.id} ${spec.folder}${spec.lone === true ? ' lone' : ''}`)
        return null
      },
      clone: async (spec: { folder: string }) => void calls.push(`clone@${target.id} ${spec.folder}`),
      addRemotes: async () => {},
      send: async (spec: { folder: string; branch: string; url?: string }) => void calls.push(`send@${target.id} ${spec.folder} ${spec.branch} ${spec.url ?? '-'}`),
    }),
    watchClone: () => () => {},
    place: async (target: PoolTarget, project: string, folder: string) => {
      calls.push(`place@${target.id} ${project} ${folder}`)
      return true
    },
    unplace: async () => {},
    setEnabled: async (project: string, machine: string, enabled: boolean) => void calls.push(`enable ${project} ${machine} ${enabled}`),
  } as unknown as PoolNetwork
  const creation: CreationDeps = {
    git: async (): Promise<GitResult> => ({ code: 0, out: '' }),
    clone: async (request) => {
      branches.push(request.branch)
      calls.push(`hub clone ${request.remote} ${request.path}`)
      hubRemotes = [{ name: 'origin', url: request.remote }]
    },
    restore: async () => {},
    readRemote: async () => ({ head: 'main', branches: ['main'] }),
    check: async (draft) => ({ root: join(ownDir, draft.folder!), current: null, suggested: null, branches: null, notice: null, place: { dir: ownDir, name: draft.folder!, state: 'free' } }),
    add: async (draft) => {
      added.push(draft)
      return PROJECT
    },
    folderOf: () => join(ownDir, 'solo'),
    trustFiles: () => ['/home/example/.claude.json'],
    trust: () => {},
    packages: { turnOnTasks: () => {}, installingOf: () => [], briefed: async () => {}, unready: () => [] },
    wait: async () => {},
  }
  const deps: AwayPlanDeps = {
    connect: {
      network,
      own: () => OWN,
      factsOf: async () => ({ repo: join(ownDir, 'solo'), remotes: hubRemotes, branch: 'trunk', claude: true, away: [{ id: LAPTOP, name: 'Example laptop' }] }),
    },
    taken: async () => [{ project: 'other', folder: `${ROOT}/other` }],
    ownDir,
    // The hub's own folder is a real temp folder of this OS, so the hub's platform is this one (BTN-2093).
    platform: process.platform,
    projectOf: () => undefined,
    creation,
    addAway: async (draft) => {
      added.push(draft)
      return PROJECT
    },
  }
  return { deps, calls, reads, added, branches }
}

const run = async (plan: JobPlan) => {
  const jobs = new StepJobs()
  const id = jobs.start(plan)
  await jobs.settled(id)
  return jobs.view().find((job) => job.id === id)!
}

describe('a project whose main machine is a machine elsewhere (BTN-2091)', () => {
  it("reads the field on the machine with its folders of the hub's projects taken, and names the hub's folder like the machine's", async () => {
    const { deps, reads } = depsOf(readOf())
    const checked = await awayCheck(deps, { ...base, repo: 'solo', main: LAPTOP, here: false })
    expect(checked).toEqual({ read: readOf(), hub: join(ownDir, 'solo') })
    expect(reads).toEqual([{ draft: { ...base, repo: 'solo' }, root: ROOT, taken: [{ project: 'other', folder: `${ROOT}/other` }] }])
    expect(await awayCheck(deps, { ...base, repo: 'solo', main: OWN })).toBeNull()
  })

  it('names a new folder inside the folder of projects picked on the machine, the main one when it is gone from the list (BTN-2126)', async () => {
    const { deps, reads } = depsOf(readOf({}, { root: '/mnt/disk/solo' }))
    expect((await awayCheck(deps, { ...base, main: LAPTOP, mainRoot: '/mnt/disk' }))?.read.repo.notice).toBeNull()
    await awayCheck(deps, { ...base, main: LAPTOP, mainRoot: '/mnt/gone' })
    expect(reads.map((spec) => [spec.root, 'mainRoot' in spec.draft])).toEqual([['/mnt/disk', false], [ROOT, false]])
  })

  it("refuses a folder outside the machine's folders of projects", async () => {
    const { deps } = depsOf(readOf({}, { root: '/srv/elsewhere' }))
    const checked = await awayCheck(deps, { ...base, repo: '/srv/elsewhere', main: LAPTOP })
    expect(checked?.hub).toBeNull()
    expect(checked?.read.repo.notice).toMatchObject({ code: 'pool.outside', params: { folder: '/srv/elsewhere', root: `${ROOT}, /mnt/disk`, command: 'even-keel folders add /srv/elsewhere' } })
    await expect(awayPlan(deps, { ...base, repo: '/srv/elsewhere', main: LAPTOP })).rejects.toMatchObject({ notice: { code: 'pool.outside' } })
  })

  it('without a remote makes the repository on the machine first, writes the project with no hub folder and connects the machine as its only one', async () => {
    const { deps, calls, added } = depsOf(readOf())
    const plan = await awayPlan(deps, { ...base, repo: 'solo', branch: 'trunk', main: LAPTOP })
    expect(plan.steps.map((step) => step.id)).toEqual([
      `machine-init@${LAPTOP}`,
      'project',
      'packages',
      `machine-place@${LAPTOP}`,
      ...CHECKS.map((step) => `machine-${step}@${LAPTOP}`),
      `machine-enable@${LAPTOP}`,
    ])
    const view = await run(plan)
    expect(view).toMatchObject({ done: true, failure: null })
    expect(added).toEqual([{ ...base, repo: join(ownDir, 'solo'), branch: 'trunk' }])
    expect(calls).toEqual([
      `init@${LAPTOP} ${SOLO} trunk true`,
      `place@${LAPTOP} ${PROJECT} ${SOLO}`,
      ...CHECKS.map((step) => `check ${step}@${LAPTOP} ${SOLO} lone`),
      `enable ${PROJECT} ${LAPTOP} true`,
      `enable ${PROJECT} ${OWN} false`,
    ])
  })

  it('without a remote makes nothing on a folder already a repository, and refuses another machine or the hub', async () => {
    const { deps, calls } = depsOf(readOf({ source: 'existing' }, { current: 'trunk' }))
    const plan = await awayPlan(deps, { ...base, repo: SOLO, main: LAPTOP })
    expect(plan.steps[0]?.id).toBe('project')
    await run(plan)
    expect(calls.some((call) => call.startsWith('init'))).toBe(false)
    const refusal = { notice: { code: 'pool.addRemoteFirst', params: { name: 'Example laptop' } } }
    await expect(awayPlan(deps, { ...base, repo: SOLO, main: LAPTOP, here: true })).rejects.toMatchObject(refusal)
    await expect(awayPlan(deps, { ...base, repo: SOLO, main: LAPTOP, machines: [{ machine: MINI }] })).rejects.toMatchObject(refusal)
  })

  it('with a remote clones the hub its own copy, off, and connects the main machine to its folder there', async () => {
    const { deps, calls, added } = depsOf(readOf({ source: 'existing', remote: REMOTE }, { current: 'trunk' }))
    const plan = await awayPlan(deps, { ...base, repo: SOLO, main: LAPTOP, here: false })
    expect(plan.steps.slice(0, 2).map((step) => step.id)).toEqual(['folder', 'clone'])
    const view = await run(plan)
    expect(view).toMatchObject({ done: true, failure: null })
    expect(added[0]).toMatchObject({ repo: join(ownDir, 'solo'), branch: 'trunk' })
    expect(calls[0]).toBe(`hub clone ${REMOTE} ${join(ownDir, 'solo')}`)
    expect(calls).toContain(`place@${LAPTOP} ${PROJECT} ${SOLO}`)
    expect(calls.some((call) => call.endsWith(' lone'))).toBe(false)
    expect(calls).toContain(`enable ${PROJECT} ${OWN} false`)
  })

  it('without a remote, given an address: the repository, then the send from the machine, then the hub and the other machines clone (BTN-2728)', async () => {
    const { deps, calls, added, branches } = depsOf(readOf())
    // The server was empty when the check read it; the reader holds that answer for a minute.
    deps.creation.readRemote = async () => ({ head: null, branches: [] })
    const plan = await awayPlan(deps, { ...base, repo: 'solo', main: LAPTOP, here: false, machines: [{ machine: MINI }], send: true, address: ` ${REMOTE} ` })
    expect(plan.steps.map((step) => step.id).slice(0, 5)).toEqual([`machine-init@${LAPTOP}`, 'machine-send', 'folder', 'clone', 'lfs'])
    expect(await run(plan)).toMatchObject({ done: true, failure: null })
    expect(calls.slice(0, 3)).toEqual([`init@${LAPTOP} ${SOLO} main true`, `send@${LAPTOP} ${SOLO} main ${REMOTE}`, `hub clone ${REMOTE} ${join(ownDir, 'solo')}`])
    expect(branches).toEqual(['main'])
    expect(added).toEqual([{ ...base, repo: join(ownDir, 'solo'), branch: 'main' }])
    expect(calls).toContain(`place@${LAPTOP} ${PROJECT} ${SOLO}`)
    expect(calls).toContain(`clone@${MINI} /Users/example/projects/solo`)
    expect(calls.some((call) => call.endsWith(' lone'))).toBe(false)
    expect(calls).toContain(`enable ${PROJECT} ${OWN} false`)
  })

  it('with a remote that lacks the main branch sends it first, to the address the folder has (BTN-2728)', async () => {
    const { deps, calls } = depsOf(readOf({ source: 'existing', remote: REMOTE }, { current: 'trunk' }))
    const plan = await awayPlan(deps, { ...base, repo: SOLO, main: LAPTOP, here: true, send: true })
    expect(plan.steps.slice(0, 3).map((step) => step.id)).toEqual(['machine-send', 'folder', 'clone'])
    expect(await run(plan)).toMatchObject({ done: true, failure: null })
    expect(calls.slice(0, 2)).toEqual([`send@${LAPTOP} ${SOLO} trunk -`, `hub clone ${REMOTE} ${join(ownDir, 'solo')}`])
    expect(calls).not.toContain(`enable ${PROJECT} ${OWN} false`)
  })
})
