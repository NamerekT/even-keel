import type { Remote } from '../ci/remote.js'
import type { CloneProgress } from '../git/clone-progress.js'
import { JOIN_KIND, type JoinRequest } from '../jobs/model.js'
import type { JobPlan, StepDef } from '../jobs/runner.js'
import type { AddressState, GitSource, MachineProjectSettings, ProjectHome } from '../link/view.js'
import { FOLDER_STEPS, mainRemote, throwOf, type FolderProbe, type FolderSpec } from '../machine/folder-check.js'
import { shownAddress } from '../machine/git-source.js'
import { DRAFT_PROJECT, type MachineFolders } from '../machine/services.js'
import type { DraftMachine } from '../projects/state.js'
import { fail, notice, NoticeError, type Notice } from '../notice/notice.js'
import { folderUnder, type MachineNetwork, type PoolTarget } from './machine-network.js'
import { outsideRoots } from './machine-roots.js'

/** The job's kind: the page's window names its steps (`machine-<step>`). */
export const CONNECT_KIND = 'machine'

export type PoolNetwork = Pick<MachineNetwork, 'target' | 'folders' | 'watchClone' | 'place' | 'unplace' | 'setEnabled'>

/** What the connection checks the machine's folder against: the project as the hub has it. */
export interface ProjectFacts {
  repo: string
  /**
   * The remotes of the project's folder: the hub's, else those of the machine the project lives on (`home`); `null` —
   * no repository to read them from (BTN-1554).
   */
  remotes: Remote[] | null
  /** The project's main branch (`branch`). */
  branch: string
  /** Claude Code runs the project's sessions. */
  claude: boolean
  /** The machines elsewhere of the project's pool, turned on or off (BTN-2091); absent — none. */
  away?: Array<{ id: string; name: string }>
  /** Where the project lives while the hub has no folder of it (`MachineNetwork.homeOf`, BTN-2466). */
  home?: ProjectHome
}

/**
 * The hub's own machine as a place a project is connected to (BTN-2726): its folder is the project's `repo`, and it is
 * reached in the hub's process, so no consent of the link stands between the job and a folder the person has just named.
 */
export interface HubPlace {
  name: () => string
  folders: () => MachineFolders
  /** `folder` is the hub's folder of another project than this one. */
  taken: (project: string, folder: string) => boolean
  watchClone: (project: string, show: (progress: CloneProgress) => void) => () => void
  /** Makes `folder` the project's folder on the hub, the hub not taking its tasks yet; answers what puts it back. */
  record: (project: string, folder: string) => Promise<() => Promise<void>>
}

/**
 * Another machine elsewhere of a project the hub has no folder of (BTN-2091): its folder is where the project lives, so
 * a new machine gets it only once that folder has a remote. `undefined` — the hub has a folder, or no other machine has one.
 */
function otherHome(facts: ProjectFacts, machine: string): string | undefined {
  return facts.remotes === null ? facts.away?.find((each) => each.id !== machine)?.name : undefined
}

/** The refusal of a project the hub has no repository of: `pool.addRemoteFirst` where another machine has it (BTN-2091). */
function noHubRepository(facts: ProjectFacts, machine: string): Notice {
  const home = otherHome(facts, machine)
  return home === undefined ? notice('pool.hubNoRepository', { repo: facts.repo }) : notice('pool.addRemoteFirst', { name: home })
}

export interface ConnectDeps {
  network: PoolNetwork
  /** Read when the first step runs: a project the wizard is creating has none before. */
  factsOf: (project: string) => Promise<ProjectFacts>
  /** The hub's own machine. */
  own: () => string
  /** The hub's own machine as a place to connect to; absent — only machines elsewhere. */
  hub?: HubPlace
}

/** Where the project's folder is read and sent from: the hub's repository, else the machine it lives on. */
interface Source {
  name: string
  folder: string
  folders: () => Promise<MachineFolders>
}

function sourceOf(deps: Pick<ConnectDeps, 'network' | 'hub'>, facts: ProjectFacts, machine: string): Source | undefined {
  const { hub } = deps
  if (facts.remotes !== null && hub !== undefined) return { name: hub.name(), folder: facts.repo, folders: async () => hub.folders() }
  const { home } = facts
  if (home === undefined || home.id === machine) return undefined
  return { name: home.name, folder: home.folder, folders: async () => deps.network.folders(await deps.network.target(home.id)) }
}

/** The project's facts for a connection of `machine`: with no repository on the hub, the remotes are its home's. */
async function factsFor(deps: Pick<ConnectDeps, 'network' | 'factsOf' | 'hub'>, project: string, machine: string): Promise<ProjectFacts> {
  const facts = await deps.factsOf(project)
  if (facts.remotes !== null) return facts
  const source = sourceOf(deps, facts, machine)
  if (source === undefined) return facts
  const { remotes } = await (await source.folders()).source({ project, folder: source.folder, branch: facts.branch })
  return { ...facts, remotes }
}

export interface ConnectRequest {
  machine: string
  /** The folder on the machine; absent — the hub's folder name inside the machine's main folder of projects. */
  folder?: string
  /**
   * The folder is made by a clone of the project's remote first; `auto` — the folder decides (BTN-1297): a clone into
   * a free one, a clone of the project already there taken as it is, anything else refused.
   */
  clone: boolean | 'auto'
  /** The machine becomes the project's only one: the wizard's choice of where a new project runs. */
  only?: boolean
  /** A machine of the pool whose own values in the project the machine takes, before the checks (BTN-994). */
  copyFrom?: string
  /**
   * The project is sent to the git server first, from where it lives (BTN-2726); `url` — the address of an empty
   * repository for a project without one.
   */
  send?: { url?: string }
}

/** The step a project goes to the git server by (BTN-2726), in a job's window too. */
export const SEND_STEP = 'machine-send'

/** Where a project is sent to: `url` — the address of an empty repository; absent — the remote its folder has. */
export type SendTo = NonNullable<ConnectRequest['send']>

/** Sends the project from where it lives to the git server; `machine` — the one being connected, no source of its own. */
function sendStep(deps: ConnectDeps, project: () => string, machine: string, { url }: SendTo): StepDef {
  return {
    id: SEND_STEP,
    run: async () => {
      const facts = await deps.factsOf(project())
      const source = sourceOf(deps, facts, machine)
      if (source === undefined) throw new NoticeError(noHubRepository(facts, machine))
      await (await source.folders()).send({ project: project(), folder: source.folder, branch: facts.branch, ...(url !== undefined && { url }) })
    },
  }
}

/** What the connection's steps do where the machine differs from the hub's own. */
interface Place {
  folders: () => MachineFolders
  watchClone: (project: string, show: (progress: CloneProgress) => void) => () => void
  outside: (folder: string) => Notice | undefined
  /** Puts the machine into the project with that folder, not yet taking tasks; answers what takes it back. */
  put: (project: string, folder: string, copyFrom?: string) => Promise<(() => Promise<void>) | undefined>
  /** Refuses a folder the machine may not give the project; `undefined` — any. */
  refused?: (project: string, folder: string) => Notice | null
}

function elsewhere(deps: ConnectDeps, target: PoolTarget): Place {
  return {
    folders: () => deps.network.folders(target),
    watchClone: (project, show) => deps.network.watchClone(target.id, project, show),
    outside: (folder) => outsideRoots(folder, target),
    put: async (project, folder, copyFrom) =>
      (await deps.network.place(target, project, folder, copyFrom)) ? () => deps.network.unplace(target.id, project) : undefined,
  }
}

function onHub(hub: HubPlace): Place {
  return {
    folders: hub.folders,
    watchClone: hub.watchClone,
    outside: () => undefined,
    put: (project, folder) => hub.record(project, folder),
    refused: (project, folder) => (hub.taken(project, folder) ? notice('pool.otherProjectFolder', { folder }) : null),
  }
}

/**
 * The steps that connect a machine to a project (BTN-1271, `docs/machines/page.md`, "The pool on the page"): the send to
 * the git server and the clone, if asked, the folder put into the pool turned off, the checks of the folder on the
 * machine, and the machine turned on. A failed check stops the job with what to do and Retry runs it again; Cancel takes
 * the machine out of the pool if the job put it there. What was sent and cloned stays. `project` is read when the steps run.
 * `target` — a machine elsewhere, or the hub's own (`deps.hub`), whose `request.folder` becomes the project's (BTN-2726).
 */
export function connectSteps(deps: ConnectDeps, project: () => string, target: PoolTarget, request: ConnectRequest): { steps: StepDef[]; undo: () => Promise<void> } {
  const place = target.id === deps.own() ? onHub(deps.hub!) : elsewhere(deps, target)
  let spec: FolderSpec | undefined
  let facts: ProjectFacts | undefined
  let back: (() => Promise<void>) | undefined
  let put = false
  let enabled = false
  const prepared = async (): Promise<FolderSpec> => {
    if (spec !== undefined) return spec
    facts = await factsFor(deps, project(), target.id)
    const folder = request.folder?.trim() || folderUnder(target.root, facts.repo)
    throwOf(place.outside(folder) ?? place.refused?.(project(), folder) ?? null)
    spec = { project: project(), folder, remotes: facts.remotes, branch: facts.branch, claude: facts.claude }
    // The project's only folder needs no remote (BTN-2091): the hub has none and no other machine has one.
    if (facts.remotes === null && (facts.away ?? []).every((each) => each.id === target.id)) spec.lone = true
    return spec
  }
  const clone: StepDef = {
    id: 'machine-clone',
    run: async ({ progress }) => {
      const each = await prepared()
      const folders = place.folders()
      if (request.clone === 'auto') {
        const probe = await folders.probe({ project: each.project, folder: each.folder, remotes: each.remotes })
        if (probe.state === 'clone') return
        if (probe.state === 'taken') throw new NoticeError(probe.notice)
      }
      if (facts!.remotes === null) throw new NoticeError(noHubRepository(facts!, target.id))
      const remote = mainRemote(facts!.remotes)
      if (remote === undefined) throw fail('pool.hubNoRemote', {})
      const stop = place.watchClone(each.project, progress)
      try {
        await folders.clone(each, remote, facts!.remotes.filter((other) => other !== remote))
      } finally {
        stop()
        progress(undefined)
      }
    },
  }
  const join: StepDef = {
    id: 'machine-place',
    run: async () => {
      const each = await prepared()
      const made = await place.put(each.project, each.folder, request.copyFrom)
      if (made !== undefined && !put) {
        put = true
        back = made
      }
    },
  }
  const checks: StepDef[] = FOLDER_STEPS.map((step) => ({
    id: `machine-${step}`,
    run: async () => {
      const each = await prepared()
      const refusal = await place.folders().check(step, each)
      // A folder without a remote, of a project another machine has (BTN-2091): that machine's folder needs one first.
      const home = refusal?.code === 'pool.folderNoRemote' ? otherHome(facts!, target.id) : undefined
      throwOf(home === undefined ? refusal : notice('pool.addRemoteFirst', { name: home }))
    },
  }))
  const enable: StepDef = {
    id: 'machine-enable',
    run: async () => {
      const each = await prepared()
      await deps.network.setEnabled(each.project, target.id, true)
      if (request.only === true) await deps.network.setEnabled(each.project, deps.own(), false)
      enabled = true
    },
  }
  return {
    steps: [...(request.send === undefined ? [] : [sendStep(deps, project, target.id, request.send)]), ...(request.clone !== false ? [clone] : []), join, ...checks, enable],
    // A project already connected stays: in a job over several, Cancel takes back only the rest.
    undo: async () => {
      if (!enabled) await back?.()
    },
  }
}

/**
 * The job of "Connect" in the window "Add a machine" (BTN-1263): the machine that joined connected to each project in
 * turn, by the same steps as "Connect" of a project's section "Machines", each step named `<step>@<project>`. A failed
 * step stops the job; Cancel takes back the projects not yet connected and keeps the rest.
 */
export async function joinPlan(deps: ConnectDeps, machine: string, requests: JoinRequest[]): Promise<JobPlan> {
  if (requests.length === 0) throw fail('request.projectList', {})
  const target = await deps.network.target(machine)
  const each = requests.map((request) => {
    const made = connectSteps(deps, () => request.project, target, { machine, clone: request.clone, ...(request.folder !== undefined && { folder: request.folder }) })
    return { steps: made.steps.map((step) => ({ ...step, id: `${step.id}@${request.project}` })), undo: made.undo }
  })
  return {
    kind: JOIN_KIND,
    subject: target.name,
    steps: each.flatMap((part) => part.steps),
    undo: async () => {
      for (const part of each) await part.undo()
    },
  }
}

/** The hub's own machine as a target of a connection: its folder is named whole, so it has no folders of projects. */
function hubTarget(deps: ConnectDeps): PoolTarget {
  return { id: deps.own(), name: deps.hub!.name(), root: '', roots: [] }
}

/**
 * The job of "Connect" in a project's section "Machines", and of turning the hub on where it has no folder of the
 * project (BTN-2726): a machine that cannot be connected starts none.
 */
export async function connectPlan(deps: ConnectDeps, project: string, request: ConnectRequest): Promise<JobPlan> {
  const own = request.machine === deps.own() && deps.hub !== undefined
  if (own && !request.folder?.trim()) throw fail('request.required', { field: 'folder' })
  const target = own ? hubTarget(deps) : await deps.network.target(request.machine)
  const { steps, undo } = connectSteps(deps, () => project, target, request)
  return { kind: CONNECT_KIND, subject: target.name, steps, undo, project }
}

/**
 * The wizard's project made to run on machines elsewhere (BTN-1297): after the project's own steps, each machine is
 * connected in turn, the folder deciding between a clone and a clone already there. Each machine's steps are a group:
 * one machine failing leaves the rest to go on, and Retry takes it up again. `here` false turns the hub's own machine
 * off as soon as a machine elsewhere is on. Cancel before the project is kept takes back all. `send` — the project,
 * once made, goes from the hub's folder to the git server the machines clone it from (BTN-2728).
 */
export async function onMachines(deps: ConnectDeps, plan: JobPlan, machines: DraftMachine[], here: boolean, clone: boolean | 'auto' = 'auto', send?: SendTo): Promise<JobPlan> {
  const project = () => {
    const made = plan.result?.()
    if (made === undefined) throw new Error('the project is not made yet')
    return made
  }
  const each = await Promise.all(
    machines.map(async ({ machine, folder }) => {
      const target = await deps.network.target(machine)
      const made = connectSteps(deps, project, target, { machine, clone, only: !here, ...(folder !== undefined && { folder }) })
      return { steps: made.steps.map((step) => ({ ...step, id: `${step.id}@${machine}`, group: machine })), undo: made.undo }
    }),
  )
  // Right after the project's entry, which may be what makes its main branch.
  const steps = [...plan.steps]
  if (send !== undefined) steps.splice(steps.findIndex((step) => step.id === plan.keptAfter) + 1, 0, sendStep(deps, project, deps.own(), send))
  return {
    ...plan,
    steps: [...steps, ...each.flatMap((part) => part.steps)],
    undo: async () => {
      for (const part of each) await part.undo()
      await plan.undo()
    },
  }
}

/**
 * What a folder on a machine elsewhere is to a project with the remote `remote` (BTN-1297), for the wizard before the
 * project is made: outside the machine's folders of projects it is refused here, never asked there.
 */
export async function probeOn(network: Pick<PoolNetwork, 'target' | 'folders'>, machine: string, folder: string, remote: string | Remote[] | null, project = DRAFT_PROJECT): Promise<FolderProbe> {
  const target = await network.target(machine)
  const outside = outsideRoots(folder, target)
  if (outside !== undefined) return { state: 'taken', notice: outside }
  // The wizard's one address: git's name for a clone's remote; blank — the project has none yet (BTN-2728).
  const remotes = remote === '' ? [] : typeof remote === 'string' ? [{ name: 'origin', url: remote }] : remote
  return noRemoteYet(await network.folders(target).probe({ project, folder, remotes }), folder)
}

/** A project without a remote: the page asks for its address, so a folder with a repository is only "not empty". */
function noRemoteYet(probe: FolderProbe, folder: string): FolderProbe {
  return probe.state === 'taken' && probe.notice.code === 'pool.hubNoRemote' ? { state: 'taken', notice: notice('pool.folderNotEmpty', { folder }) } : probe
}

/** The hub's folder against the project's remotes (BTN-2726): another project's one is taken. */
async function probeHub(hub: HubPlace, project: string, folder: string, remotes: Remote[] | null): Promise<FolderProbe> {
  if (hub.taken(project, folder)) return { state: 'taken', notice: notice('pool.otherProjectFolder', { folder }) }
  return hub.folders().probe({ project, folder, remotes })
}

/**
 * What a folder on a machine is to a project already made (BTN-1298), against the remotes of its folder on the hub, else
 * on the machine it lives on. With no repository to read them from (BTN-1554) a clone already on the machine is taken,
 * and a free folder is refused: nothing to clone from.
 */
export async function probeProject(deps: Pick<ConnectDeps, 'network' | 'factsOf' | 'own' | 'hub'>, project: string, machine: string, folder: string): Promise<FolderProbe> {
  const facts = await factsFor(deps, project, machine)
  const probe = machine === deps.own() && deps.hub !== undefined ? await probeHub(deps.hub, project, folder, facts.remotes) : await probeOn(deps.network, machine, folder, facts.remotes, project)
  if (probe.state === 'free' && facts.remotes === null) return { state: 'taken', notice: noHubRepository(facts, machine) }
  const noRemote = probe.state === 'taken' && probe.notice.code === 'pool.folderNoRemote'
  return noRemote && otherHome(facts, machine) !== undefined ? { state: 'taken', notice: noHubRepository(facts, machine) } : noRemoteYet(probe, folder)
}

/**
 * What the git server holds of the project, asked where it lives (`machines/source`, BTN-2726); `machine` — the one
 * being connected, which is no source of its own.
 */
export async function gitSource(deps: Pick<ConnectDeps, 'network' | 'factsOf' | 'hub'>, project: string, machine: string): Promise<GitSource> {
  const facts = await deps.factsOf(project)
  const source = sourceOf(deps, facts, machine)
  return source === undefined ? { state: 'none' } : askSource(source, project, facts.branch)
}

async function askSource(source: Source, project: string, branch: string): Promise<GitSource> {
  const said = { from: source.name, branch }
  try {
    const { remotes, published } = await (await source.folders()).source({ project, folder: source.folder, branch })
    const main = mainRemote(remotes)
    if (main === undefined) return { ...said, state: 'noRemote' }
    return { ...said, state: published === false ? 'notPushed' : 'ready', address: shownAddress(main.url) }
  } catch (error) {
    if (!(error instanceof NoticeError)) throw error
    return { ...said, state: 'unreachable', notice: error.notice }
  }
}

/** What the address typed for the project holds, asked with the git access of the machine it lives on (`machines/address`). */
export async function addressOf(deps: Pick<ConnectDeps, 'network' | 'factsOf' | 'hub'>, project: string, machine: string, url: string): Promise<AddressState> {
  const facts = await deps.factsOf(project)
  const source = sourceOf(deps, facts, machine)
  if (source === undefined) throw new NoticeError(noHubRepository(facts, machine))
  return (await source.folders()).checkAddress({ project, folder: source.folder, branch: facts.branch }, url)
}

/** The folder a project not made yet has on its main machine `from`, with its main branch, as the wizard has them. */
export interface DraftFolder {
  from: string
  folder: string
  branch: string
}

type DraftDeps = Pick<ConnectDeps, 'network' | 'own' | 'hub'>

/** The main machine as the source of the wizard's project (BTN-2728): elsewhere, inside its folders of projects alone. */
async function draftSpot(deps: DraftDeps, { from, folder }: DraftFolder): Promise<Source> {
  const { hub } = deps
  if (from === deps.own() && hub !== undefined) return { name: hub.name(), folder, folders: async () => hub.folders() }
  const target = await deps.network.target(from)
  throwOf(outsideRoots(folder, target) ?? null)
  return { name: target.name, folder, folders: async () => deps.network.folders(target) }
}

/** `machines/source` of a project not made yet: what the git server of its folder holds. */
export async function draftSource(deps: DraftDeps, of: DraftFolder): Promise<GitSource> {
  return askSource(await draftSpot(deps, of), DRAFT_PROJECT, of.branch)
}

/** `machines/address` of a project not made yet, asked with the git access of its main machine. */
export async function draftAddress(deps: DraftDeps, of: DraftFolder, url: string): Promise<AddressState> {
  const source = await draftSpot(deps, of)
  return (await source.folders()).checkAddress({ project: DRAFT_PROJECT, folder: source.folder, branch: of.branch }, url)
}

/**
 * "Add remotes" of a project's folder on a machine elsewhere (BTN-1806): the remotes of the hub's folder, read now, that
 * the clone there lacks. The page asks the folder again after it.
 */
export async function addRemotesOn(deps: Pick<ConnectDeps, 'network' | 'factsOf' | 'own' | 'hub'>, project: string, machine: string, folder: string): Promise<void> {
  const target = await deps.network.target(machine)
  throwOf(outsideRoots(folder, target) ?? null)
  const facts = await factsFor(deps, project, machine)
  if (facts.remotes === null) throw new NoticeError(noHubRepository(facts, machine))
  await deps.network.folders(target).addRemotes({ project, folder, remotes: facts.remotes })
}

/** What a probe of a folder is asked against: the remote of a project not made yet, or a project. */
export type ProbeOf = { remote: string } | { project: string }

export interface PoolControlDeps extends ConnectDeps {
  network: PoolNetwork & Pick<MachineNetwork, 'pool' | 'setSettings'>
  start: (plan: JobPlan) => void
  /** Saves a machine's launch level (`saveRunLevel`, BTN-2106). */
  run: (machine: string, project: string | null, level: Record<string, unknown>) => Promise<void>
}

/** What the page's section "Machines" asks of the hub (`ServerDeps.pool`). */
export function poolControl(deps: PoolControlDeps) {
  return {
    deps: deps as ConnectDeps,
    view: (project: string) => deps.network.pool(project),
    connect: async (project: string, request: ConnectRequest) => {
      deps.start(await connectPlan(deps, project, request))
    },
    enable: (project: string, machine: string, enabled: boolean) => deps.network.setEnabled(project, machine, enabled),
    settings: (project: string, machine: string, values: MachineProjectSettings) => deps.network.setSettings(project, machine, values),
    join: async (machine: string, requests: JoinRequest[]) => {
      deps.start(await joinPlan(deps, machine, requests))
    },
    probe: (machine: string, folder: string, of: ProbeOf) =>
      'project' in of ? probeProject(deps, of.project, machine, folder) : probeOn(deps.network, machine, folder, of.remote),
    source: (project: string, machine: string) => gitSource(deps, project, machine),
    address: (project: string, machine: string, url: string) => addressOf(deps, project, machine, url),
    draftSource: (of: DraftFolder) => draftSource(deps, of),
    draftAddress: (of: DraftFolder, url: string) => draftAddress(deps, of, url),
    addRemotes: (project: string, machine: string, folder: string) => addRemotesOn(deps, project, machine, folder),
    run: deps.run,
  }
}
