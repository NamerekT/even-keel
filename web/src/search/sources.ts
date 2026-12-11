import type { ChatCard } from '../../../src/chats/model.js'
import type { EvenKeelState } from '../../../src/state.js'
import { t } from '../i18n/index.js'
import { ROUTES, type RouteEntry } from '../routes.js'
import { MACHINE_PARAM, severalMachines } from '../machineView.js'
import { SETTINGS_HASH } from '../pages/settingsStore.js'
import { projectLabel, projectName, projectPath, taskProject } from '../state.js'
import type { Hit, Kind } from './match.js'
import { hintOf, MACHINE_PAGE_ENTRIES, MACHINE_VIEW_ENTRIES, machineHintOf, PROJECT_ENTRIES, SETTING_PARAM, SHARED_ENTRIES, type MachineEntry } from './settings.js'

/** What a source reads: the page's state, what the page fetched on its own (a project's chats) and the project of the page. */
export interface SearchContext {
  state: EvenKeelState
  chats: ReadonlyMap<string, readonly ChatCard[]>
  /** The project whose page is open; `undefined` — no project's page. */
  current?: string
  /** The machine picked in the header, whose view the page shows; `undefined` — every machine. */
  machine?: string
}

/**
 * One kind of thing the bar finds. The bar asks every source of `SOURCES` and merges their hits; a source that answers
 * later (a tracker's search) is one more entry here, not a change of the others.
 */
export interface SearchSource {
  kinds: readonly Kind[]
  hits: (context: SearchContext) => Hit[]
}

const isClosed = (category: string) => category === 'Won' || category === 'Lost'

/** The tasks the state holds, open and closed, of every project. */
export const taskSource: SearchSource = {
  kinds: ['task'],
  hits: ({ state }) =>
    state.tasks.map((task) => ({
      id: `task:${task.project}:${task.id}`,
      kind: 'task',
      project: task.project,
      key: task.id,
      title: task.title,
      facts: [task.status.name, ...(task.milestone?.label === undefined ? [] : [task.milestone.label])],
      closed: isClosed(task.status.category),
      href: `${projectPath(task.project)}?task=${encodeURIComponent(task.id)}`,
      open: { kind: 'card', task: task.id },
    })),
}

/** A project, titled with its name and found by its folder's last segment too, never by the folders above it. */
export const projectSource: SearchSource = {
  kinds: ['project'],
  hits: ({ state }) =>
    state.projects.map((project) => {
      const key = state.projectKeys[project] ?? project
      const label = projectLabel(state, project)
      const name = projectName(state, project) ?? (label.startsWith(`${key} `) ? label.slice(key.length + 1) : label === key ? '' : label)
      const folder = folderOf(state.config.projects[project]?.repo)
      return {
        id: `project:${project}`,
        kind: 'project',
        project,
        key,
        title: name,
        ...(folder !== '' && { hint: `${folder} ${folder.replace(/[-_]+/g, ' ')}` }),
        href: projectPath(project),
        open: { kind: 'go' },
      }
    }),
}

function folderOf(repo: string | undefined): string {
  return repo?.split(/[\\/]+/).findLast((segment) => segment !== '') ?? ''
}

/** A project's chats the page read for its chats panel: only the projects whose page was open. */
export const chatSource: SearchSource = {
  kinds: ['chat'],
  hits: ({ state, chats }) =>
    [...chats.entries()].flatMap(([project, list]) =>
      !state.projects.includes(project)
        ? []
        : list.flatMap((chat): Hit[] =>
            chat.title === null
              ? []
              : [
                  {
                    id: `chat:${project}:${chat.id}`,
                    kind: 'chat',
                    project,
                    title: chat.title,
                    ...(chat.archivedAt !== null && { closed: true, facts: [t.search.archived] }),
                    href: `${projectPath(project)}#${chat.id}`,
                    open: { kind: 'chat', project, chat: chat.id },
                  },
                ],
          ),
    ),
}

/** The sessions of the state, found by their task's key: a pick opens the task's session panel. */
export const sessionSource: SearchSource = {
  kinds: ['chat'],
  hits: ({ state }) =>
    state.sessions.flatMap((session): Hit[] => {
      const project = taskProject(state, session.task)
      if (!state.projects.includes(project)) return []
      const model = session.modelTitle ?? session.model
      return [
        {
          id: `session:${session.sessionId}`,
          kind: 'chat',
          project,
          key: session.task,
          title: t.search.session,
          keyOnly: true,
          ...(model !== null && { facts: [model] }),
          href: `${projectPath(project)}#${encodeURIComponent(session.task)}`,
          open: { kind: 'go' },
        },
      ]
    }),
}

/** The page's own pages that `ROUTES` finds by a title, by the names the header and the menus give them. */
export const pageSource: SearchSource = {
  kinds: ['page'],
  hits: () =>
    ROUTES.flatMap((route: RouteEntry): Hit[] =>
      'title' in route.search ? [{ id: `page:${route.id}`, kind: 'page', project: null, title: route.search.title(), href: route.path, open: { kind: 'go' } }] : [],
    ),
}

/** The pool's machines the hub has now with their names, once it has more than one. */
function poolMachines(state: EvenKeelState): { id: string; name: string }[] {
  if (!severalMachines(state)) return []
  const ids = state.liveMachines ?? Object.keys(state.machineNames ?? {}).filter((id) => state.machineRevoked?.[id] === undefined)
  return ids.flatMap((id) => {
    const name = state.machineNames?.[id]
    return name === undefined ? [] : [{ id, name }]
  })
}

/** The pool's machines, each going to its page. */
export const machineSource: SearchSource = {
  kinds: ['machine'],
  hits: ({ state }) =>
    poolMachines(state).map(({ id, name }) => ({ id: `machine:${id}`, kind: 'machine', project: null, title: name, href: `/machines/${encodeURIComponent(id)}`, open: { kind: 'go' } })),
}

/** A machine's field as a hit, its machine's name the fact. */
function machineHit(entry: MachineEntry, own: boolean, base: Pick<Hit, 'id' | 'project' | 'href'>, name: string): Hit {
  const hint = machineHintOf(entry, own)
  return { ...base, kind: 'setting', title: entry.label(own), ...(hint !== undefined && { hint }), facts: [name], open: { kind: 'go' } }
}

/**
 * The fields of every machine's page (BTN-2094), and on a project's page with a machine picked in the header that
 * machine's view of the project: its address keeps the machine, so the panel opens on that view.
 */
function machineSettings(state: EvenKeelState, project: string | undefined, picked: string | undefined): Hit[] {
  const machines = poolMachines(state)
  const isOwn = (id: string) => id === state.ownMachine
  const viewed = project === undefined ? undefined : machines.find((each) => each.id === picked)
  const view =
    viewed === undefined || project === undefined
      ? []
      : MACHINE_VIEW_ENTRIES.filter((entry) => !(entry.elsewhere === true && isOwn(viewed.id))).map((entry) => {
          const params = new URLSearchParams({ [MACHINE_PARAM]: viewed.id, [SETTING_PARAM]: entry.id })
          return machineHit(entry, isOwn(viewed.id), { id: `setting:${project}:${entry.id}`, project, href: `${projectPath(project)}?${params}#${SETTINGS_HASH}` }, viewed.name)
        })
  const pages = machines.flatMap(({ id, name }) =>
    MACHINE_PAGE_ENTRIES.map((entry) =>
      machineHit(entry, isOwn(id), { id: `setting:machine:${id}:${entry.id}`, project: null, href: `/machines/${encodeURIComponent(id)}?${SETTING_PARAM}=${entry.id}` }, name),
    ),
  )
  return [...view, ...pages]
}

/**
 * The settings by their labels (BTN-2087): the shared ones everywhere, a project's own only on its page, ahead of the
 * shared ones there. A pick goes to the field's address, `?setting=<id>`, and the page lands on it (`useSettingLanding`).
 */
export const settingSource: SearchSource = {
  kinds: ['setting'],
  hits: ({ state, current, machine }) => {
    const project = current !== undefined && state.projects.includes(current) ? current : undefined
    const own =
      project === undefined
        ? []
        : PROJECT_ENTRIES.filter((entry) => entry.when?.(state) ?? true).map(
            (entry): Hit => ({
              id: `setting:${project}:${entry.id}`,
              kind: 'setting',
              project,
              title: entry.label(),
              ...withHint(entry, state),
              facts: [t.settings.groups[entry.group]],
              href: `${projectPath(project)}?${SETTING_PARAM}=${entry.id}#${SETTINGS_HASH}`,
              open: { kind: 'go' },
            }),
          )
    const shared = SHARED_ENTRIES.filter((entry) => entry.when?.(state) ?? true).map(
      (entry): Hit => ({
        id: `setting:shared:${entry.id}`,
        kind: 'setting',
        project: null,
        title: entry.label(),
        ...withHint(entry, state),
        // Beside a project's own, a shared one says it is shared.
        facts: project === undefined ? [t.shared[entry.group]] : [t.search.shared, t.shared[entry.group]],
        href: `/settings?${SETTING_PARAM}=${entry.id}`,
        open: { kind: 'go' },
      }),
    )
    return [...own, ...shared, ...machineSettings(state, project, machine)]
  },
}

/** Everything the bar searches, in the order of their groups' hits within a kind. */
export const SOURCES: readonly SearchSource[] = [taskSource, chatSource, sessionSource, settingSource, projectSource, pageSource, machineSource]

export function hitsOf(context: SearchContext, sources: readonly SearchSource[] = SOURCES): Hit[] {
  return sources.flatMap((source) => source.hits(context))
}

/** Where the bar searches: a project on its page, the settings on theirs (once a source finds settings), else everywhere. */
export type Scope = { kind: 'project'; project: string } | { kind: 'settings' } | null

export function scopeOf(state: Pick<EvenKeelState, 'projects'>, project: string | undefined, path: string, settings: boolean): Scope {
  if (project !== undefined) return state.projects.includes(project) ? { kind: 'project', project } : null
  if (settings && path.startsWith('/settings')) return { kind: 'settings' }
  return null
}

export function inScope(hit: Hit, scope: Scope): boolean {
  if (scope === null) return true
  if (scope.kind === 'settings') return hit.kind === 'setting'
  return hit.project === scope.project || hit.kind === 'setting'
}

function withHint(entry: Parameters<typeof hintOf>[0], state: EvenKeelState): { hint?: string } {
  const hint = hintOf(entry, state)
  return hint === undefined ? {} : { hint }
}
