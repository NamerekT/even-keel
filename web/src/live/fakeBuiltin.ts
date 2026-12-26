import { BUILTIN, BUILTIN_STATUSES } from '../../../src/builtin/model.js'
import { fail } from '../../../src/notice/notice.js'
import type { EvenKeelState, ProjectTask } from '../../../src/state.js'
import type { TaskCard, TaskRef } from '../../../src/tracker/card.js'
import type { TaskPriority } from '../../../src/tracker/model.js'
import type { TrackerVocabulary } from '../../../src/tracker/source.js'
import type { AttachedFile } from './connection.js'
import { FAKE_HULY_PROFILE } from './fakeProfiles.js'
import { fakeCard } from './fakeCards.js'
import { EMPTY_MILESTONE, fakeMilestoneQuery } from './fakeBuiltinMilestones.js'
import { fakeCardComponent, fakeComponentEdit, fakeComponentQuery, fakeEstimate, withFakeComponents } from './fakeComponents.js'
import { fakeHistory, fakeJournal, fakeJournalQuery } from './fakeJournal.js'
import { fakeCardLabels, fakeKnownLabels, fakeLabelQuery, fakeNewLabel } from './fakeLabels.js'

/**
 * `?card=builtin`: every card is one Even Keel keeps itself and edits in place; `?card=conflict` — the first title edit
 * meets the title changed meanwhile (BTN-771), and so does the first description edit (BTN-772); `?card=refused` — every
 * change is refused (BTN-2233). Parents the fake lists no task for get one made up here.
 */
export const isBuiltinCard = (mode: string | null): boolean => mode === 'builtin' || mode === 'conflict' || mode === 'refused'

const MADE_UP: Record<string, { title: string; parent: string | null }> = {
  'ABC-90': { title: 'Первый выпуск', parent: null },
  'ABC-16': { title: 'Ядро цепочки: порядок, сессии и журнал', parent: 'ABC-90' },
  'ABC-17': { title: 'Удобство работы с цепочкой', parent: 'ABC-90' },
}

const related = new Set<string>()
/** Each card's description as it was first shown, then as edited: the fake's tasks hold none. */
const descriptions = new Map<string, string>()
let conflicted = false
let descriptionConflicted = false
/** Files uploaded into a card and the attachments deleted from it (`<task> <id>`): kept until the page reloads. */
const uploaded = new Map<string, TaskCard['attachments']>()
const detached = new Set<string>()
let uploads = 0

/** An upload into a built-in card (BTN-773): the file stays in the browser, its address is the browser's own. */
export function fakeAttach(task: string, file: File): AttachedFile {
  const url = URL.createObjectURL(file)
  const id = `upload-${++uploads}`
  uploaded.set(task, [...(uploaded.get(task) ?? []), { file: id, id, name: file.name, type: file.type, size: file.size, url }])
  return { name: file.name, type: file.type, url }
}

/** `?files=missing`: one more attachment whose file is gone from the disk, as the card shows it. */
function fakeAttachments(id: string, base: TaskCard['attachments'], files: string | null): TaskCard['attachments'] {
  const gone = { file: 'gone', id: 'gone', name: 'old-screen.png', type: 'image/png', size: 48_213, url: '', missing: true as const }
  const all = [...base.map((each) => ({ ...each, id: each.file })), ...(files === 'missing' ? [gone] : []), ...(uploaded.get(id) ?? [])]
  return all.filter((each) => !detached.has(`${id} ${each.id}`))
}

const pair = (a: string, b: string) => [a, b].sort().join(' ')
const refOf = (task: ProjectTask): TaskRef => ({ id: task.id, title: task.title, status: task.status })
const prefix = (id: string) => id.split('-')[0]!

/** The listed tasks and the made-up parents, so a parent's card and the path over a subtask both have something to show. */
function withParents(state: EvenKeelState): ProjectTask[] {
  const template = state.tasks.find((task) => task.project === 'ABC')
  if (template === undefined) return state.tasks
  const madeUp = Object.entries(MADE_UP)
    .filter(([id]) => !state.tasks.some((task) => task.id === id))
    .map(([id, { title, parent }]): ProjectTask => ({
      ...template,
      id,
      title,
      parent,
      status: { name: 'In Progress', category: 'Active' },
      blockedBy: [],
      labels: [],
      question: false,
      subtasks: state.tasks.filter((task) => task.parent === id).length,
    }))
  return [...state.tasks, ...madeUp]
}

/** What the service leaves out of a search for a link or a parent (BTN-1589), as `builtinControl` does. */
function leftOut(tasks: ProjectTask[], purpose: { task: string; field: string } | undefined): Set<string> {
  if (purpose === undefined) return new Set()
  const { task, field } = purpose
  const left = new Set([task])
  const own = tasks.find((each) => each.id === task)
  if (field === 'blockedBy') own?.blockedBy.forEach((id) => left.add(id))
  if (field === 'blocks') tasks.filter((each) => each.blockedBy.includes(task)).forEach((each) => left.add(each.id))
  if (field === 'relates') tasks.filter((each) => related.has(pair(task, each.id))).forEach((each) => left.add(each.id))
  if (field !== 'parent') return left
  if (own !== undefined && own.parent !== null) left.add(own.parent)
  for (let level = [task]; level.length > 0; ) {
    const next = tasks.filter((each) => each.parent !== null && level.includes(each.parent) && !left.has(each.id)).map((each) => each.id)
    next.forEach((id) => left.add(id))
    level = next
  }
  return left
}

const pictureUrl = (id: string) => `/api/tasks/${id}/files/picture`

/**
 * `?description=html|long|empty|picture|sized` (BTN-772): a description holding raw HTML, so the visual editor is closed to it; one long
 * enough to scroll inside the editor; none, for the placeholder. Otherwise the shared card's text without its Huly HTML
 * table: a built-in task is Markdown only. `picture` — a picture above the text; the fake has no file under its address,
 * so a check answers for it itself (Playwright's `route`). `sized` — the same with its size on the card, 1600 × 900 (BTN-2255).
 */
function fakeDescription(id: string, described: string | null, base: string): string {
  const markdown = base.replace(/\n\n[^\n]*:\n\n<table>.*<\/table>/s, '')
  if (described === 'empty') return ''
  if (described === 'html') return `${base}\n\nСохранить — <kbd>Ctrl</kbd>+<kbd>Enter</kbd>.`
  if (described === 'picture' || described === 'sized') return markdown.replace('\n\n', `\n\n![Экран](${pictureUrl(id)})\n\n`)
  if (described === 'long') return Array.from({ length: 12 }, (_, at) => `## Часть ${at + 1}\n\n${markdown}`).join('\n\n')
  return markdown
}

export function fakeBuiltinCard(state: EvenKeelState, id: string, journal: string | null, described: string | null = null, files: string | null = null): TaskCard | null {
  const tasks = withParents(state)
  const task = tasks.find((each) => each.id === id)
  const base = fakeCard({ ...state, tasks }, id, 'builtin')
  if (task === undefined || base === null) return null
  if (!descriptions.has(id)) descriptions.set(id, fakeDescription(id, described, base.description))
  const find = (other: string) => tasks.find((each) => each.id === other)
  const ancestors: TaskRef[] = []
  for (let up = task.parent; up !== null; ) {
    const parent = find(up)
    if (parent === undefined || ancestors.some((each) => each.id === up)) break
    ancestors.unshift(refOf(parent))
    up = parent.parent
  }
  const { component, components } = fakeCardComponent(state, id)
  const estimate = fakeEstimate(id)
  const pictured = { file: 'picture', name: 'picture.png', type: 'image/png', size: 48_213, url: pictureUrl(id), ...(described === 'sized' ? { width: 1600, height: 900 } : {}) }
  return {
    ...base,
    ...(estimate === undefined ? {} : { estimate }),
    component,
    description: descriptions.get(id)!,
    priority: task.priority,
    labels: [
      ...(task.question ? [{ name: 'Question', role: 'question' as const }] : []),
      ...task.labels.map((name) => ({ name, role: null })),
    ],
    parent: ancestors.at(-1) ?? null,
    comments: fakeJournal(id, journal),
    history: fakeHistory(journal),
    attachments: fakeAttachments(id, described === 'picture' || described === 'sized' ? [pictured, ...base.attachments] : base.attachments, files),
    related: tasks.filter((each) => related.has(pair(id, each.id))).map(refOf),
    subtasks: tasks.filter((each) => each.parent === id).map((each) => ({ ...refOf(each), milestone: each.milestone?.label ?? null })),
    edit: {
      statuses: [...BUILTIN_STATUSES],
      labels: fakeCardLabels(state, task.project),
      ancestors,
      components,
      milestoneRules: { requiredMilestones: [], excludedMilestones: ['Когда-нибудь'] },
    },
  }
}

/**
 * `?tracker=builtin` (BTN-770): the fake's Huly profile is Even Keel's own tracker, so the project page offers the add
 * ghosts and the settings of its projects show the built-in tracker (BTN-769).
 */
export function withBuiltinTracker(state: EvenKeelState): EvenKeelState {
  const own = new Set(state.trackers.find((view) => view.name === FAKE_HULY_PROFILE)?.projects ?? [])
  const projects = Object.fromEntries(
    Object.entries(state.config.projects).map(([id, form]) => [id, own.has(id) ? { ...form, tracker: BUILTIN, trackerProject: null } : form]),
  )
  return {
    ...state,
    config: { ...state.config, projects },
    trackers: state.trackers.map((view) => (view.name === FAKE_HULY_PROFILE ? { ...view, kind: BUILTIN, title: 'Even Keel' } : view)),
  }
}

/** A built-in project's vocabulary: its statuses and the milestones its tasks carry, ABC's with one more that none does. */
export function builtinVocabulary(state: EvenKeelState, project: string, base: TrackerVocabulary): TrackerVocabulary {
  const carried = state.tasks.filter((each) => each.project === project).flatMap((each) => (each.milestone === null ? [] : [each.milestone.label]))
  const milestones = [...new Set(carried), ...(project === 'ABC' ? [EMPTY_MILESTONE] : [])]
  const first = state.tasks.find((each) => each.project === project)
  const components = first === undefined ? [] : fakeCardComponent(state, first.id).components
  return { ...base, statuses: [...BUILTIN_STATUSES], milestones, components }
}

/**
 * A new top-level task where the chain would put it (BTN-770): a backlog task on top of the backlog, a Todo one after the
 * last chain task of its milestone, or at the chain's end when its milestone has none.
 */
function placed(state: EvenKeelState, task: ProjectTask): EvenKeelState {
  const chain = state.chain.projects[task.project]
  if (chain === undefined || task.parent !== null) return state
  const same = (id: string) => state.tasks.find((each) => each.id === id)?.milestone?.label === task.milestone?.label
  const last = task.milestone === null ? -1 : chain.order.findLastIndex(same)
  const at = last < 0 ? chain.order.length : last + 1
  const next = task.status.category === 'UnStarted'
    ? { ...chain, backlog: [task.id, ...chain.backlog] }
    : { ...chain, order: [...chain.order.slice(0, at), task.id, ...chain.order.slice(at)] }
  return { ...state, chain: { ...state.chain, projects: { ...state.chain.projects, [task.project]: next } } }
}

/** `refusal`: the service refused, after `state` changed (the conflict's other edit). */
type Answer = { state: EvenKeelState; result: unknown; refusal?: Error }

/** A `builtin/*` query against the fake's tasks; `null` — not one of them. */
export function fakeBuiltinQuery(state: EvenKeelState, name: string, body: Record<string, unknown>, mode: string | null, journal: string | null): Answer | null {
  if (!name.startsWith('builtin/')) return null
  if (mode === 'refused' && name !== 'builtin/search') return { state, result: null, refusal: fail('builtin.exporting', {}) }
  if (fakeJournalQuery(name, body, journal)) return { state: { ...state }, result: {} }
  const components = fakeComponentQuery(state, name, body)
  if (components !== null) return { state: name.startsWith('builtin/component/') || name === 'builtin/component' ? withFakeComponents(state) : { ...state }, result: components.result }
  const milestones = fakeMilestoneQuery(state, name, body)
  if (milestones !== null) return { state: { ...milestones.state }, result: milestones.result }
  const labels = fakeLabelQuery(state, name, body)
  if (labels !== null) return { state: { ...labels.state }, result: labels.result }
  const task = String(body.task ?? '')
  const other = String(body.other ?? '')
  const change = (update: (each: ProjectTask) => ProjectTask, id = task): Answer => ({
    state: { ...state, tasks: state.tasks.map((each) => (each.id === id ? update(each) : each)) },
    result: null,
  })

  switch (name) {
    case 'builtin/search': {
      const text = String(body.text ?? '').trim().toLocaleLowerCase()
      const project = typeof body.project === 'string' ? body.project : null
      const tasks = withParents(state)
      const left = leftOut(tasks, body.for as { task: string; field: string } | undefined)
      const found = tasks.filter(
        (each) =>
          !left.has(each.id) &&
          (project === null || each.project === project) &&
          (text === '' || each.id.toLocaleLowerCase() === text || each.title.toLocaleLowerCase().includes(text)),
      )
      return { state, result: found.slice(0, 20).map(refOf) }
    }
    case 'builtin/edit':
      return fakeEdit(state, task, String(body.field), (body.to ?? null) as string | null, mode, change)
    case 'builtin/labels': {
      const add = (body.add ?? []) as string[]
      const remove = new Set(((body.remove ?? []) as string[]).map((each) => each.toLocaleLowerCase()))
      const project = withParents(state).find((each) => each.id === task)?.project ?? prefix(task)
      if (typeof body.meaning === 'string') for (const label of add) fakeNewLabel(state, project, label, body.meaning.trim())
      else fakeKnownLabels(state, project, add)
      return change((each) => ({ ...each, labels: [...each.labels.filter((label) => !remove.has(label.toLocaleLowerCase())), ...add.filter((label) => !each.labels.includes(label))] }))
    }
    case 'builtin/relate':
    case 'builtin/unrelate': {
      const adding = name === 'builtin/relate'
      if (body.kind === 'relates') {
        if (adding) related.add(pair(task, other))
        else related.delete(pair(task, other))
        return { state: { ...state }, result: null }
      }
      // `task` blocks `other`: the fake keeps it as `other` blocked by `task`.
      return change((each) => ({ ...each, blockedBy: adding ? [...each.blockedBy, task] : each.blockedBy.filter((id) => id !== task) }), other)
    }
    case 'builtin/create': {
      const parent = typeof body.parent === 'string' ? body.parent : null
      const template = state.tasks.find((each) => each.project === String(body.project)) ?? state.tasks[0]!
      const project = typeof body.project === 'string' ? body.project : prefix(template.id)
      const number = Math.max(0, ...withParents(state).filter((each) => prefix(each.id) === project).map((each) => Number(each.id.split('-')[1]))) + 1
      const named = typeof body.milestone === 'string' ? body.milestone : null
      const milestone = named === null ? null : (state.tasks.find((each) => each.milestone?.label === named)?.milestone ?? { label: named, targetDate: null })
      const created: ProjectTask = {
        ...template,
        id: `${project}-${number}`,
        project,
        title: String(body.title),
        status: BUILTIN_STATUSES.find((each) => each.name === body.status) ?? { name: 'Todo', category: 'ToDo' },
        parent,
        milestone,
        blockedBy: [],
        labels: [],
        question: false,
        subtasks: 0,
        priority: 'none',
      }
      return { state: placed({ ...state, tasks: [...state.tasks, created] }, created), result: { id: created.id } }
    }
    case 'builtin/detach':
      detached.add(`${task} ${String(body.file)}`)
      return { state: { ...state }, result: {} }
    case 'builtin/delete':
      return {
        state: {
          ...state,
          tasks: state.tasks
            .filter((each) => each.id !== task)
            .map((each) => ({ ...each, parent: each.parent === task ? null : each.parent, blockedBy: each.blockedBy.filter((id) => id !== task) })),
        },
        result: null,
      }
    default:
      return { state, result: null }
  }
}

function fakeEdit(
  state: EvenKeelState,
  task: string,
  field: string,
  to: string | null,
  mode: string | null,
  change: (update: (each: ProjectTask) => ProjectTask) => Answer,
): Answer {
  if (field === 'title' && mode === 'conflict' && !conflicted) {
    conflicted = true
    const theirs = 'Порядок задач по связям blocks и вехам'
    return { ...change((each) => ({ ...each, title: theirs })), refusal: fail('builtin.conflict', { task, field: 'title', current: theirs }) }
  }
  if (field === 'description') {
    const held = descriptions.get(task) ?? ''
    if (mode === 'conflict' && !descriptionConflicted) {
      descriptionConflicted = true
      const theirs = `${held.split('\n').slice(0, -2).join('\n')}\n\nДобавлено агентом: порядок берётся из связей blocks.`
      descriptions.set(task, theirs)
      return { state: { ...state }, result: null, refusal: fail('builtin.conflict', { task, field: 'description', current: theirs }) }
    }
    descriptions.set(task, to ?? '')
    return { state: { ...state }, result: null }
  }
  switch (field) {
    case 'title':
      return change((each) => ({ ...each, title: to ?? each.title }))
    case 'status': {
      const status = BUILTIN_STATUSES.find((each) => each.name === to)
      return change((each) => ({ ...each, status: status ?? each.status }))
    }
    case 'priority':
      return change((each) => ({ ...each, priority: (to ?? 'none') as TaskPriority }))
    case 'milestone': {
      const known = state.tasks.find((each) => each.milestone?.label === to)?.milestone
      return change((each) => ({ ...each, milestone: to === null ? null : (known ?? { label: to, targetDate: null }) }))
    }
    case 'parent':
      return change((each) => ({ ...each, parent: to }))
    case 'component':
      fakeComponentEdit(state, task, to)
      return { state: withFakeComponents(state), result: null }
    default:
      return { state, result: null }
  }
}
