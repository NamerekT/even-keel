import { notice } from '../../../src/notice/notice.js'
import { folderedProjects } from '../../../src/projects/folders.js'
import type { EvenKeelState, ProjectTask } from '../../../src/state.js'
import { ago, session, task } from './fakeSessions.js'

interface Extra {
  key: string
  name: string
  color: number
  done: number
  /** Open tasks in the chain's order, the first one current or next. */
  open: string[]
  backlog?: number
  /** Launches per day over the last 14 days, oldest first. */
  launches: number[]
  remote?: string
}

const DAY = 24 * 60

const SHOP = { id: 'git.example.com/john/shop', path: 'john/shop' }

const EXTRAS: Extra[] = [
  { key: 'WEB', name: 'Web shop', color: 5, done: 11, open: ['Корзина: пересчёт скидок при смене валюты', 'Каталог: фильтр по наличию', 'Письмо о заказе'], launches: [2, 3, 0, 4, 5, 1, 0, 3, 6, 4, 2, 5, 3, 4], remote: 'shop' },
  { key: 'API', name: 'Public API', color: 6, done: 6, open: ['Лимиты запросов по ключу', 'Версия v2 эндпоинта заказов', 'OpenAPI-описание'], launches: [1, 0, 2, 1, 0, 0, 3, 2, 1, 0, 2, 1, 1, 0], remote: 'shop' },
  { key: 'BOT', name: 'Support bot', color: 1, done: 3, open: ['Ответы по статусу заказа', 'Передача диалога оператору', 'Шаблоны приветствия', 'Логи диалогов', 'Тихие часы'], launches: [0, 0, 1, 0, 0, 2, 0, 0, 0, 1, 0, 0, 0, 0] },
  { key: 'MOB', name: 'Mobile client', color: 2, done: 24, open: [], launches: [3, 2, 4, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { key: 'DOC', name: 'Docs site', color: 3, done: 5, open: [], backlog: 7, launches: [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { key: 'LAB', name: 'Experiments', color: 4, done: 0, open: [], launches: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { key: 'CRM', name: 'Sales CRM', color: 6, done: 40, open: [], launches: [0, 1, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
]

/** MOB has unread chats, CRM only its last chat, LAB is quiet. */
const MANY_PULSE: EvenKeelState['pulse'] = {
  WEB: { waiting: 0, unread: 0, movedAt: ago(18) },
  API: { waiting: 1, unread: 1, chatAt: ago(30), movedAt: ago(30) },
  BOT: { waiting: 0, unread: 0, movedAt: ago(4 * DAY) },
  MOB: { waiting: 0, unread: 3, chatAt: ago(25), movedAt: ago(25) },
  DOC: { waiting: 0, unread: 0, movedAt: ago(9 * DAY) },
  LAB: { waiting: 0, unread: 0, chatAt: ago(40 * DAY), movedAt: ago(40 * DAY) },
  CRM: { waiting: 0, unread: 0, chatAt: ago(2 * 60), movedAt: ago(2 * 60) },
}

/** `?projects=one` — OPS alone, its chain not started and nothing launched in the 14 days: the start screen of a first evening. */
export function withOneProject(state: EvenKeelState): EvenKeelState {
  const { OPS } = state.config.projects
  return {
    ...state,
    projects: ['OPS'],
    tasks: state.tasks.filter(({ id }) => id.startsWith('OPS-')),
    sessions: [],
    config: { ...state.config, projects: { OPS: OPS! } },
    launches: state.launches.map((day) => ({ ...day, counts: {} })),
    chain: { ...state.chain, active: [], queue: [], projects: { OPS: state.chain.projects.OPS! } },
  }
}

/**
 * `?projects=many` — seven more projects beside the fake's own, for the projects list at a real size: WEB runs beside ABC
 * (`parallel` 2), API is paused on a failed fix of main, BOT is ready to start, MOB and CRM are done, DOC has only a backlog,
 * LAB is a ghost; WEB and API share a remote.
 */
export function withManyProjects(state: EvenKeelState): EvenKeelState {
  const keys = EXTRAS.map((extra) => extra.key)
  const tasks: ProjectTask[] = EXTRAS.flatMap((extra) => [
    ...Array.from({ length: extra.done }, (_, index) => task(`${extra.key}-${index + 1}`, `Задача ${index + 1}`, 'Done', 'Won')),
    ...extra.open.map((title, index) => task(`${extra.key}-${extra.done + index + 1}`, title, index === 0 && extra.key === 'WEB' ? 'In Progress' : 'Todo', index === 0 && extra.key === 'WEB' ? 'Active' : 'ToDo')),
  ])
  const orderOf = (extra: Extra) => extra.open.map((_, index) => `${extra.key}-${extra.done + index + 1}`)
  const backlogOf = (extra: Extra) => Array.from({ length: extra.backlog ?? 0 }, (_, index) => `${extra.key}-${100 + index}`)
  const base = state.config.projects.OPS!
  const days = state.launches
  const web = `WEB-${EXTRAS[0]!.done + 1}`
  const api = `API-${EXTRAS[1]!.done + 1}`
  return {
    ...state,
    projects: [...state.projects, ...keys],
    pulse: { ...state.pulse, ...MANY_PULSE },
    projectKeys: { ...state.projectKeys, ...Object.fromEntries(keys.map((key) => [key, key])) },
    projectLabels: { ...state.projectLabels, ...Object.fromEntries(keys.map((key) => [key, key])) },
    taskPrefixes: { ...state.taskPrefixes, ...Object.fromEntries(keys.map((key) => [key, key])) },
    config: {
      ...state.config,
      projects: {
        ...state.config.projects,
        ...Object.fromEntries(EXTRAS.map((extra) => [extra.key, { ...base, repo: `D:/Projects/${extra.key.toLowerCase()}`, name: extra.name, color: extra.color }])),
      },
    },
    remotes: { ...state.remotes, ...Object.fromEntries(EXTRAS.map((extra) => [extra.key, extra.remote === 'shop' ? [SHOP] : []])) },
    trackers: withKeys(state.trackers, keys),
    tasks: [...state.tasks, ...tasks],
    sessions: [...state.sessions, session(web, 142_000), session(api, 88_000, 'error')],
    launches: days.map((day, index) => ({
      ...day,
      counts: { ...day.counts, ...Object.fromEntries(EXTRAS.flatMap((extra) => (extra.launches[index - (days.length - 14)] ? [[extra.key, extra.launches[index - (days.length - 14)]!]] : []))) },
    })),
    chain: {
      ...state.chain,
      parallel: 2,
      active: [
        ...state.chain.active,
        { project: 'WEB', current: { task: web, sessionId: session(web, 0).sessionId, since: ago(18) }, paused: false, error: null },
        { project: 'API', current: { task: api, sessionId: session(api, 0).sessionId, since: ago(64) }, paused: true, error: notice('check.fixFailed', { task: api, commit: '4f2a9c1' }) },
      ],
      projects: {
        ...state.chain.projects,
        ...Object.fromEntries(EXTRAS.map((extra) => [extra.key, { order: orderOf(extra), waiting: [], backlog: backlogOf(extra), error: null }])),
      },
    },
  }
}

const FOLDERS = [
  { id: 'fake-web', name: null, projects: ['WEB', 'API', 'MOB'] },
  { id: 'fake-long', name: 'Отложенные проекты прошлого квартала', projects: ['BOT', 'DOC', 'LAB', 'CRM'] },
  { id: 'fake-own', name: 'Own', projects: ['XYZ', 'OPS'] },
  { id: 'fake-low', name: 'Late', projects: ['P14', 'P17', 'P18'] },
]

/** `?folders=1` — folders of the rail: an unnamed one and a long-named one of the `projects=many` ones, one of the fake's own, one low in the `projects=crowd` list. */
export function withFakeFolders(state: EvenKeelState): EvenKeelState {
  return { ...state, ...folderedProjects(state.projects, FOLDERS, state.projects) }
}

/** The first tracker with these projects too, read when its own were: an unread one shows "Reading tasks…" instead of its tasks. */
function withKeys(trackers: EvenKeelState['trackers'], keys: string[]): EvenKeelState['trackers'] {
  return trackers.map((tracker, index) => {
    if (index !== 0) return tracker
    const at = Object.values(tracker.readAt)[0]
    return { ...tracker, projects: [...tracker.projects, ...keys], readAt: { ...tracker.readAt, ...(at ? Object.fromEntries(keys.map((key) => [key, at])) : {}) } }
  })
}

const CROWD = 18

/** `?projects=crowd` — `many` and 18 more, for a rail longer than the screen: some wait for an answer, every fourth is quiet. */
export function withCrowd(state: EvenKeelState): EvenKeelState {
  const many = withManyProjects(state)
  const keys = Array.from({ length: CROWD }, (_, index) => `P${index + 1}`)
  const named = Object.fromEntries(keys.map((key) => [key, key]))
  return {
    ...many,
    projects: [...many.projects, ...keys],
    projectKeys: { ...many.projectKeys, ...named },
    projectLabels: { ...many.projectLabels, ...named },
    taskPrefixes: { ...many.taskPrefixes, ...named },
    config: {
      ...many.config,
      projects: { ...many.config.projects, ...Object.fromEntries(keys.map((key, index) => [key, { ...many.config.projects.OPS!, repo: `D:/Projects/${key.toLowerCase()}`, name: `Project ${index + 1}`, color: (index % 6) + 1 }])) },
    },
    trackers: withKeys(many.trackers, keys),
    chain: { ...many.chain, projects: { ...many.chain.projects, ...Object.fromEntries(keys.map((key) => [key, { order: [], waiting: [], backlog: [], error: null }])) } },
    pulse: {
      ...many.pulse,
      ...Object.fromEntries(keys.map((key, index) => {
        const at = ago(index % 4 === 3 ? 30 * DAY : (index + 1) * 60)
        return [key, { waiting: index % 6 === 4 ? 2 : 0, unread: 0, chatAt: at, movedAt: at }]
      })),
    },
  }
}
