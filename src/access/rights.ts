/**
 * What a person may do (BTN-2299, `docs/web/rights.md`). The code asks for an action, never for a role: a role is a
 * set of actions in `ROLES`, so a new role is a new row there and no place that checks changes.
 */

export type ProjectAction =
  /** Read the project: its tasks, sessions, chats, files. */
  | 'project.view'
  /** Tasks and their order, the chain's start, answers, chats, a session's tab. */
  | 'project.work'
  /** Stop the project's chain. */
  | 'project.stop'
  /** Delete a task for good. */
  | 'project.deleteTask'
  /** The project's settings, packages, labels and kept secrets. */
  | 'project.settings'

export type HubAction =
  /** What everyone who works in a project needs of the hub: the models, dictation. */
  | 'hub.use'
  /** Reads across every project, not cut to a person's own ones (BTN-2300 does that): the state, its events, the stats. */
  | 'hub.everything'
  /** What a session's hooks ask: they come from this machine. */
  | 'hub.hooks'
  /** Add, check, remove and queue the projects. */
  | 'hub.projects'
  | 'hub.settings'
  | 'hub.accounts'
  | 'hub.machines'
  /** The tracker profiles, and which of them a project uses. */
  | 'hub.trackers'
  | 'hub.updates'
  | 'hub.people'

/** `self` — a person's own sign-in, devices and passkeys, whatever their roles; its handlers keep to that person's rows. */
export type Action = ProjectAction | HubAction | 'self'

export const ROLE_NAMES = ['viewer', 'participant', 'lead'] as const
export type Role = (typeof ROLE_NAMES)[number]

const VIEWER: readonly Action[] = ['project.view']
const PARTICIPANT: readonly Action[] = [...VIEWER, 'project.work', 'hub.use']

/** An action of no role is the hub owner's alone. */
export const ROLES: Record<Role, ReadonlySet<Action>> = {
  viewer: new Set(VIEWER),
  participant: new Set(PARTICIPANT),
  lead: new Set([...PARTICIPANT, 'project.stop', 'project.deleteTask', 'project.settings']),
}

export interface Rights {
  /** `null` — nobody signed in. */
  person: string | null
  owner: boolean
  /** By the project's id. */
  roles: ReadonlyMap<string, Role>
}

export const NOBODY: Rights = { person: null, owner: false, roles: new Map() }
export const ownerRights = (person: string | null): Rights => ({ person, owner: true, roles: new Map() })

export const isProjectAction = (action: Action): action is ProjectAction => action.startsWith('project.')

/**
 * The one check. A project's action needs a role in that project: with no project known (`undefined`) only an owner
 * passes. A hub's action a role has is given by that role in any project.
 */
export function permits(rights: Rights, action: Action, project?: string): boolean {
  if (rights.owner) return true
  if (rights.person === null) return false
  if (action === 'self') return true
  if (!isProjectAction(action)) return [...rights.roles.values()].some((role) => ROLES[role].has(action))
  const role = project === undefined ? undefined : rights.roles.get(project)
  return role !== undefined && ROLES[role].has(action)
}
