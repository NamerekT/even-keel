import type { ChatCard } from '../../../src/chats/model.js'
import type { EvenKeelState } from '../../../src/state.js'
import { t } from '../i18n/index.js'
import { LOG_PATH } from '../layout/eventLog.js'
import { severalMachines } from '../machineView.js'
import { SETTINGS_HASH } from '../pages/settingsStore.js'
import { projectLabel, projectPath, taskProject } from '../state.js'
import type { Hit, Kind } from './match.js'
import { PROJECT_ENTRIES, SETTING_PARAM, SHARED_ENTRIES } from './settings.js'

/** What a source reads: the page's state, what the page fetched on its own (a project's chats) and the project of the page. */
export interface SearchContext {
  state: EvenKeelState
  chats: ReadonlyMap<string, readonly ChatCard[]>
  /** The project whose page is open; `undefined` — no project's page. */
  current?: string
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

export const projectSource: SearchSource = {
  kinds: ['project'],
  hits: ({ state }) =>
    state.projects.map((project) => {
      const key = state.projectKeys[project] ?? project
      const label = projectLabel(state, project)
      const name = label.startsWith(`${key} `) ? label.slice(key.length + 1) : label === key ? '' : label
      return { id: `project:${project}`, kind: 'project', project, key, title: name, href: projectPath(project), open: { kind: 'go' } }
    }),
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

/** The page's own pages, by the names the header and the menus give them. */
export const pageSource: SearchSource = {
  kinds: ['page'],
  hits: () =>
    (
      [
        ['home', t.search.home, '/'],
        ['stats', t.header.stats, '/stats'],
        ['leaks', t.leaks.title, '/leaks'],
        ['log', t.events.log, LOG_PATH],
        ['accounts', t.account.title, '/accounts'],
        ['settings', t.header.settings, '/settings'],
        ['tools', t.header.tools, '/tools'],
        ['status', t.statusPage.title, '/status'],
      ] as const
    ).map(([id, title, href]) => ({ id: `page:${id}`, kind: 'page', project: null, title, href, open: { kind: 'go' } })),
}

/** The pool's machines the hub has now, once it has more than one. */
export const machineSource: SearchSource = {
  kinds: ['machine'],
  hits: ({ state }) => {
    if (!severalMachines(state)) return []
    const ids = state.liveMachines ?? Object.keys(state.machineNames ?? {}).filter((id) => state.machineRevoked?.[id] === undefined)
    return ids.flatMap((id) => {
      const name = state.machineNames?.[id]
      return name === undefined ? [] : [{ id: `machine:${id}`, kind: 'machine', project: null, title: name, href: `/machines/${encodeURIComponent(id)}`, open: { kind: 'go' } }]
    })
  },
}

/**
 * The settings by their labels (BTN-2087): the shared ones everywhere, a project's own only on its page, ahead of the
 * shared ones there. A pick goes to the field's address, `?setting=<id>`, and the page lands on it (`useSettingLanding`).
 */
export const settingSource: SearchSource = {
  kinds: ['setting'],
  hits: ({ state, current }) => {
    const project = current !== undefined && state.projects.includes(current) ? current : undefined
    const own =
      project === undefined
        ? []
        : PROJECT_ENTRIES.filter((entry) => entry.group !== 'machines' || severalMachines(state)).map(
            (entry): Hit => ({
              id: `setting:${project}:${entry.id}`,
              kind: 'setting',
              project,
              title: entry.label(),
              ...(entry.hint !== undefined && { hint: entry.hint() }),
              facts: [t.settings.groups[entry.group]],
              href: `${projectPath(project)}?${SETTING_PARAM}=${entry.id}#${SETTINGS_HASH}`,
              open: { kind: 'go' },
            }),
          )
    const shared = SHARED_ENTRIES.filter((entry) => entry.id !== 'switchOnLimit' || severalMachines(state)).map(
      (entry): Hit => ({
        id: `setting:shared:${entry.id}`,
        kind: 'setting',
        project: null,
        title: entry.label(),
        ...(entry.hint !== undefined && { hint: entry.hint() }),
        // Beside a project's own, a shared one says it is shared.
        facts: project === undefined ? [t.shared[entry.group]] : [t.search.shared, t.shared[entry.group]],
        href: `/settings?${SETTING_PARAM}=${entry.id}`,
        open: { kind: 'go' },
      }),
    )
    return [...own, ...shared]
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
