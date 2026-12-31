import type { ProjectCheck } from '../../../src/state.js'
import { cloneTyped, draftOfFields, entryField, keyTyped, pathTyped, repoBlank, trackerChosen, type TrackerShape, type WizardFields } from './projectWizard.js'
import { isRemoteRefusal } from './remoteRefusal.js'

/** A place of the wizard that can hold "Add": a field and the line under it. */
export type Spot = 'target' | 'folder' | 'branch' | 'machine' | 'server' | 'profile' | 'team' | 'project' | 'key' | 'milestones' | 'slots'

export interface Gap {
  spot: Spot
  /**
   * The page's own reason, a blank or impossible value: its line shows only after a press of "Add". Else the check
   * refused the field and its words stand under it already, and a press asks the check anew.
   */
  own: boolean
}

/** The field a refusal of the folder's check stands under. */
export function repoSpot(fields: Pick<WizardFields, 'git' | 'target' | 'other'>, repo: Pick<ProjectCheck['repo'], 'notice' | 'read' | 'place'>): 'target' | 'folder' | 'branch' {
  // Without git the folder line is the only field.
  if (!fields.git) return 'folder'
  const code = repo.notice?.code
  if (code === 'wizard.branchName') return 'branch'
  // A path typed behind "another folder" is refused before there is a place of it.
  if (pathTyped(fields) && (code === 'wizard.relativePath' || code === 'wizard.noFolder')) return 'folder'
  return cloneTyped(fields) && repo.read?.as === 'clone' && repo.place !== undefined && !isRemoteRefusal(repo.notice) ? 'folder' : 'target'
}

/**
 * Every field that holds "Add", from the top of the page down; `machine` — the folder on a machine elsewhere that holds
 * it (`blockedMachine`), `server` — the block "Git server" does (`serverHold`). Empty while only a check is waited for.
 */
export function gapsOf(fields: WizardFields, shape: TrackerShape, check: ProjectCheck | null, machine: { own: boolean } | null, server: { own: boolean } | null = null): Gap[] {
  const gaps: Gap[] = []
  const add = (spot: Spot, own: boolean) => {
    if (!gaps.some((gap) => gap.spot === spot)) gaps.push({ spot, own })
  }

  if (repoBlank(fields)) add(fields.git && fields.target === '' ? 'target' : 'folder', true)
  else if (check?.repo.notice != null) add(repoSpot(fields, check.repo), false)
  if (machine !== null) add('machine', machine.own)
  if (server !== null) add('server', server.own)

  const refused = entryField(fields, shape, check?.entry ?? null)
  // Without a profile the tracker project's field is closed: nothing can be typed there yet.
  if (!trackerChosen(fields)) add('profile', true)
  else {
    const named = shape === 'within' ? fields.team : shape === 'key' ? fields.key : fields.trackerProject
    if (named.trim() === '') add(shape === 'within' ? 'team' : 'project', true)
    if (refused === 'tracker' || check?.tracker?.ok === false) add('project', false)
  }

  if (keyTyped(shape) && fields.key.trim() === '') add('key', true)
  if (refused === 'key' || refused === 'milestones') add(refused, false)

  if (draftOfFields(fields) === undefined) add('slots', true)
  return gaps
}
