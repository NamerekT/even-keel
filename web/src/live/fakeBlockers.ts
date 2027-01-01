// `?chain=` states of tasks that wait for others: blockers outside the chain and orders they break.
import { notice } from '../../../src/notice/notice.js'
import type { EvenKeelState } from '../../../src/state.js'
import { task } from './fakeSessions.js'

export function withBlockers(state: EvenKeelState, params: URLSearchParams): EvenKeelState {
  if (params.get('chain') === 'backlog') {
    const { tasks, chain } = state
    state.tasks = [
      ...tasks.map((each) => (each.id === 'ABC-10' ? { ...each, blockedBy: ['ABC-16', 'ABC-21'] } : each)),
      task('ABC-16', 'Схема базы статистики', 'Backlog', 'UnStarted', ['ABC-17']),
      task('ABC-17', 'Выбор хранилища', 'Backlog', 'UnStarted'),
      task('ABC-21', 'Новая схема ключей', 'Backlog', 'UnStarted', [], 'v0.3 — служба'),
    ]
    const order = chain.projects['ABC']!
    chain.projects['ABC'] = {
      ...order,
      waiting: ['ABC-16', 'ABC-17', 'ABC-21'],
      landing: { ...order.landing, 'ABC-16': 'ABC-10', 'ABC-17': null },
      refused: { 'ABC-21': notice('order.later', { task: 'ABC-10', milestone: 'v0.2 — удобство', blocker: 'ABC-21', blockerMilestone: 'v0.3 — служба' }) },
    }
  }
  if (params.get('chain') === 'blockers') {
    // Every kind of blocker outside the chain in front of ABC-10: a backlog status, an excluding label, another project's task.
    const { tasks, chain } = state
    const other = task('DEMO-31', 'Общий формат журнала запусков', 'In Progress', 'Active')
    state.tasks = [
      ...tasks.map((each) => (each.id === 'ABC-10' ? { ...each, blockedBy: ['ABC-16', 'ABC-22', 'DEMO-31'] } : each)),
      task('ABC-16', 'Схема базы статистики', 'Backlog', 'UnStarted'),
      task('ABC-22', 'Выпустить ключ API для стенда', 'Todo', 'ToDo', [], 'v0.2 — удобство', { labels: ['Later'] }),
      other,
    ]
    const order = chain.projects['ABC']!
    chain.projects['ABC'] = { ...order, waiting: ['ABC-16', 'ABC-22', 'DEMO-31'], outside: [other], landing: { ...order.landing, 'ABC-16': 'ABC-10' } }
  }
  if (params.get('chain') === 'closedBlockers') {
    // Blockers the task list lacks (EKR-276): ABC-8 waits only for a task closed long ago; ABC-9 also for an open one of a
    // project Even Keel does not read and one the tracker did not give.
    const { tasks, chain } = state
    const blockers: Record<string, string[]> = { 'ABC-8': ['ABC-40'], 'ABC-9': ['ABC-40', 'XYZ-7', 'XYZ-9'] }
    state.tasks = tasks.map((each) => ({ ...each, blockedBy: [...each.blockedBy, ...(blockers[each.id] ?? [])] }))
    const unlisted = [task('ABC-40', 'Первая схема базы статистики', 'Done', 'Won'), task('XYZ-7', 'Общий сервер ключей', 'In Progress', 'Active')]
    chain.projects['ABC'] = { ...chain.projects['ABC']!, blockers: unlisted.map(({ id, title, status }) => ({ id, title, status })) }
  }
  if (params.get('outside') === 'waiting') {
    // Waiting blockers an excluding label keeps out (BTN-1768): ABC-22 holds ABC-10, ABC-24 holds ABC-14 through ABC-23.
    const { tasks, chain } = state
    const blockers: Record<string, string> = { 'ABC-10': 'ABC-22', 'ABC-14': 'ABC-23' }
    state.tasks = [
      ...tasks.map((each) => (blockers[each.id] === undefined ? each : { ...each, blockedBy: [...each.blockedBy, blockers[each.id]!] })),
      task('ABC-22', 'Проверить импорт на стенде', 'In Progress', 'Active', [], 'v0.2 — удобство', { labels: ['Manual'] }),
      task('ABC-23', 'Записать видео установки', 'Todo', 'ToDo', ['ABC-24'], 'v0.3 — служба', { labels: ['Manual'] }),
      task('ABC-24', 'Снять стенд с сервера', 'In Progress', 'Active', [], 'v0.3 — служба', { labels: ['Manual'] }),
    ]
    chain.projects['ABC'] = { ...chain.projects['ABC']!, waiting: ['ABC-22', 'ABC-23', 'ABC-24'] }
  }
  if (params.get('chain') === 'later') {
    const { tasks, chain } = state
    state.tasks = [
      ...tasks.map((each) => (each.id === 'ABC-10' ? { ...each, blockedBy: ['ABC-21'] } : each)),
      task('ABC-21', 'Новая схема ключей', 'Todo', 'ToDo', [], 'v0.3 — служба'),
    ]
    const error = notice('order.later', { task: 'ABC-10', milestone: 'v0.2 — удобство', blocker: 'ABC-21', blockerMilestone: 'v0.3 — служба' })
    chain.projects['ABC'] = { ...chain.projects['ABC']!, order: [], waiting: [], error }
    chain.active = chain.active.map((each) => (each.project === 'ABC' ? { ...each, current: null, paused: true, error } : each))
  }
  return state
}
