import { DEFAULT_BRANCH } from '../config.js'
import type { JobPlan, StepDef } from '../jobs/runner.js'
import { DRAFT_PROJECT } from '../machine/services.js'
import { fail, NoticeError } from '../notice/notice.js'
import type { AwayCheck } from '../projects/check.js'
import { creationPlan, type CreationDeps } from '../projects/creation.js'
import type { ProjectDraft } from '../projects/state.js'
import { pathsOf } from '../paths.js'
import { freeName } from '../projects/target-read.js'
import { onMachines, SEND_STEP, type ConnectDeps } from './machine-pool.js'
import { outsideRoots } from './machine-roots.js'

/** What the hub reads and makes of a project whose main machine is a machine elsewhere (BTN-2091). */
export interface AwayDeps {
  connect: ConnectDeps
  /** The machine's folders of the hub's projects (`MachineNetwork.foldersOf`). */
  taken: (machine: string) => Promise<Array<{ project: string; folder: string }>>
  /** The hub's folder of projects, where its clone goes or its folder would be named. */
  ownDir: string
  platform: NodeJS.Platform
  /** The project the hub's config has in the folder already. */
  projectOf: (folder: string) => string | undefined
}

/** The draft's main machine, when it is a machine elsewhere; `undefined` — the hub. */
export const awayMain = (deps: Pick<AwayDeps, 'connect'>, draft: ProjectDraft): string | undefined =>
  draft.main === undefined || draft.main === '' || draft.main === deps.connect.own() ? undefined : draft.main

/**
 * The wizard's field read on the draft's main machine (`MachineFolders.read`), with the folder the project gets on
 * the hub; `null` — the hub is the main machine. A folder outside the machine's folders of projects is refused here.
 */
export async function awayCheck(deps: AwayDeps, draft: ProjectDraft): Promise<AwayCheck | null> {
  const main = awayMain(deps, draft)
  if (main === undefined) return null
  const target = await deps.connect.network.target(main)
  const { machines: _machines, here: _here, main: _main, mainRoot, ...asked } = draft
  // A folder gone from the list since the page was opened: the main one, as with none picked.
  const into = target.roots.find((each) => each === mainRoot) ?? target.root
  const read = await deps.connect.network.folders(target).read({ draft: asked, root: into, taken: await deps.taken(target.id) })
  const root = read.repo.root
  if (root === null || read.repo.notice !== null) return { read, hub: null }
  const outside = outsideRoots(root, target)
  if (outside !== undefined) return { read: { ...read, source: null, remote: null, repo: { ...read.repo, notice: outside } }, hub: null }
  return { read, hub: hubFolder(deps, root) }
}

/**
 * The folder the project has on the hub: its clone's where the project has a remote, else a path in the hub's folder
 * of projects that is never made — the hub has no folder of it (`ProjectFacts.remotes` null), as after a hub moved.
 * Named as on the machine, numbered past a folder or a project that has the name.
 */
function hubFolder(deps: AwayDeps, machineFolder: string): string {
  const name = machineFolder.replace(/[\\/]+$/, '').split(/[\\/]/).at(-1) ?? machineFolder
  return pathsOf(deps.platform).join(deps.ownDir, freeName(deps, name))
}

export interface AwayPlanDeps extends AwayDeps {
  creation: CreationDeps
  /** Writes the project of a draft the hub has no folder of; its id. */
  addAway: (draft: ProjectDraft) => Promise<string>
}

/**
 * The job that creates a project on its main machine elsewhere (BTN-2091). With a remote the hub clones its own copy
 * and the main machine is connected as a ticked machine of the wizard is (`onMachines`), the hub off unless `here`.
 * Without one the hub makes no folder: a new folder is made a repository on the machine first, then the project is
 * written and the machine connected to its folder as the project's only one. With `send` (BTN-2728) the machine sends
 * its folder to the git server before anything else, and a project given an address there is one with a remote.
 */
export async function awayPlan(deps: AwayPlanDeps, draft: ProjectDraft): Promise<JobPlan> {
  const checked = await awayCheck(deps, draft)
  if (checked === null) throw new Error('awayPlan: the draft has no main machine elsewhere')
  const { read, hub } = checked
  if (read.repo.notice !== null) throw new NoticeError(read.repo.notice)
  const folder = read.repo.root
  if (folder === null || hub === null) throw fail('request.required', { field: 'target' })
  const main = draft.main!
  const { machines = [], here, main: _main, mainRoot: _mainRoot, target: _target, source: _source, remote: _remote, folder: _folder, send, address, ...rest } = draft
  const url = send === true ? address?.trim() || undefined : undefined
  const remote = read.remote ?? url
  const branch = rest.branch.trim() || read.repo.current || ''
  // A branch there is one to push: blank only for a project whose remote's default is taken.
  const made = branch || DEFAULT_BRANCH
  const target = await deps.connect.network.target(main)
  const claude = deps.creation.trustFiles(rest).length > 0
  const init: StepDef[] = read.source !== 'new' ? [] : [{
    id: `machine-init@${main}`,
    run: () => deps.connect.network.folders(target).init({ project: DRAFT_PROJECT, folder, branch: made, claude }),
  }]
  const sent: StepDef[] = send !== true ? [] : [{
    id: SEND_STEP,
    run: () => deps.connect.network.folders(target).send({ project: DRAFT_PROJECT, folder, branch: made, ...(url !== undefined && { url }) }),
  }]
  if (remote !== undefined) {
    const name = pathsOf(deps.platform).basename(hub)
    const clone: ProjectDraft = { ...rest, branch: send === true ? made : branch, repo: '', source: 'clone', remote, folder: name, ...(send === true && { send }) }
    const plan = await creationPlan(deps.creation, clone)
    const others = machines.filter((each) => each.machine !== main)
    const connected = await onMachines(deps.connect, plan, [{ machine: main, folder }, ...others], here === true)
    return { ...connected, steps: [...init, ...sent, ...connected.steps] }
  }
  if (machines.length > 0 || here === true) throw fail('pool.addRemoteFirst', { name: target.name })
  const lone = { ...rest, repo: hub, branch: made }
  const unmade = { root: hub, current: null, suggested: null, branches: null, notice: null }
  const plan = await creationPlan({ ...deps.creation, check: async () => unmade, add: deps.addAway, trustFiles: () => [] }, lone)
  const connected = await onMachines(deps.connect, plan, [{ machine: main, folder }], false, false)
  return { ...connected, subject: folder, steps: [...init, ...connected.steps] }
}
