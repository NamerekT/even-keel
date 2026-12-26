import type { IncomingMessage } from 'node:http'
import { choiceOf } from '../machine/choice.js'
import { fail } from '../notice/notice.js'
import type { ServerDeps } from '../server.js'
import { labelList, numberOf, projectOf, taskOf, textOf } from '../server-request.js'
import type { ImportAuthorChoice } from '../tracker/import-plan.js'
import { PRIORITIES, type TaskPriority } from '../tracker/model.js'
import { SEARCH_FIELDS, type BuiltinAttached, type BuiltinControl, type BuiltinDraft, type BuiltinEdit, type SearchPurpose } from './control.js'
import type { ExportTargetFields } from './export-store.js'
import { MILESTONE_STATUSES, type MilestoneStatus } from './milestones.js'
import type { RelationKind } from './model.js'

type Query = (deps: ServerDeps, body: Record<string, unknown>, request: IncomingMessage) => Promise<unknown>

/** The card's edit carries the old and the new text at once, so a description of ~2 MiB still saves (BTN-1183). */
const TEXT_BODY_BYTES = 4 * 1024 * 1024
/** Body limits of the commands that carry a task's text, over the server's general one. */
export const BUILTIN_BODY_LIMITS: Record<string, number> = Object.fromEntries(
  ['create', 'edit', 'description', 'patch', 'comment', 'component', 'milestone/save'].map((command) => [`/api/builtin/${command}`, TEXT_BODY_BYTES]),
)

/** The page's commands on the built-in tracker (BTN-767); each answers with what it changed. */
export const BUILTIN_QUERIES: Record<string, Query> = {
  'builtin/create': (deps, body) => control(deps).create(projectOf(body), draftOf(body)),
  'builtin/edit': (deps, body) => control(deps).edit(taskOf(body), editOf(body)),
  'builtin/description': (deps, body) => control(deps).describe(taskOf(body), textOf(body.text, 'text'), numberOf(body.rev, 'rev')),
  'builtin/patch': (deps, body) => control(deps).patch(taskOf(body), textOf(body.old, 'old'), textOf(body.new, 'new')),
  'builtin/labels': (deps, body) =>
    control(deps).relabel(taskOf(body), { add: labelList(body.add ?? [], 'add'), remove: labelList(body.remove ?? [], 'remove') }, body.meaning === undefined ? undefined : textOf(body.meaning, 'meaning')),
  'builtin/milestone': (deps, body) => control(deps).milestone(projectOf(body), textOf(body.name, 'name'), dateOf(body.date)),
  'builtin/relate': (deps, body) => control(deps).relate(taskOf(body), textOf(body.other, 'other'), kindOf(body.kind), true),
  'builtin/unrelate': (deps, body) => control(deps).relate(taskOf(body), textOf(body.other, 'other'), kindOf(body.kind), false),
  'builtin/comment': (deps, body) => control(deps).comment(taskOf(body), textOf(body.text, 'text')),
  'builtin/uncomment': async (deps, body) => {
    await control(deps).uncomment(taskOf(body), textOf(body.comment, 'comment'))
    return {}
  },
  'builtin/search': (deps, body) =>
    control(deps).search(textOf(body.text ?? '', 'text'), body.project === null || body.project === undefined ? null : projectOf(body), purposeOf(body.for)),
  'builtin/delete': async (deps, body) => {
    await control(deps).remove(taskOf(body))
    return {}
  },
  'builtin/detach': async (deps, body) => {
    await control(deps).detach(taskOf(body), textOf(body.file, 'file'))
    return {}
  },
  'builtin/estimate': (deps, body) => control(deps).estimate(taskOf(body), body.minutes === null ? null : numberOf(body.minutes, 'minutes')),
  // The project's components (BTN-1288): the tracker window's list, its editor and its deletion.
  'builtin/components': (deps, body) => control(deps).components(projectOf(body)),
  'builtin/component': (deps, body) =>
    control(deps).saveComponent(projectOf(body), nullableText(body.id ?? null, 'id'), {
      name: textOf(body.name, 'name'),
      description: textOf(body.description ?? '', 'description'),
      ...(body.machines === undefined ? {} : { machines: machinesOf(body.machines) }),
    }),
  'builtin/component/delete': async (deps, body) => {
    await control(deps).removeComponent(projectOf(body), textOf(body.id, 'id'), nullableText(body.to ?? null, 'to'))
    return {}
  },
  // The project's labels (BTN-2279), named by their names: the tracker window's list, its editor, the deletion and the merge.
  'builtin/labels/list': (deps, body) => control(deps).labels(projectOf(body)),
  'builtin/label': async (deps, body) => {
    await control(deps).saveLabel(projectOf(body), nullableText(body.from ?? null, 'from'), { name: textOf(body.name, 'name'), meaning: textOf(body.meaning ?? '', 'meaning') })
    return {}
  },
  'builtin/label/delete': async (deps, body) => {
    await control(deps).removeLabel(projectOf(body), textOf(body.name, 'name'), nullableText(body.to ?? null, 'to'))
    return {}
  },
  // The project's milestones (BTN-1287): the tracker window's table, its editor and its deletion.
  'builtin/milestones': (deps, body) => control(deps).milestones(projectOf(body)),
  'builtin/milestone/save': (deps, body) =>
    control(deps).saveMilestone(projectOf(body), nullableText(body.id ?? null, 'id'), {
      name: textOf(body.name, 'name'),
      description: textOf(body.description ?? '', 'description'),
      status: milestoneStatusOf(body.status ?? 'planned'),
      date: dateOf(body.date),
    }),
  'builtin/milestone/delete': async (deps, body) => {
    await control(deps).removeMilestone(projectOf(body), textOf(body.id, 'id'), nullableText(body.to ?? null, 'to'))
    return {}
  },
  // The copy into another tracker (BTN-1073): the target as the wizard's tracker step names it.
  'builtin/export/plan': (deps, body) => exports(deps).plan(projectOf(body), targetOf(body)),
  'builtin/export/start': (deps, body) => exports(deps).start(projectOf(body), targetOf(body)),
  'builtin/export/state': (deps, body) => exports(deps).state(projectOf(body)),
  // "Repeat" after a check that did not match (BTN-1291).
  'builtin/export/retry': (deps, body) => exports(deps).retry(projectOf(body)),
  // The switch of the project to the finished copy's target (BTN-1074); `anyway` — past a check that did not match.
  'builtin/export/switch': async (deps, body) => {
    if (body.anyway !== undefined && typeof body.anyway !== 'boolean') throw fail('request.required', { field: 'anyway' })
    const { move, names } = await exports(deps).switch(projectOf(body), body.anyway === true)
    return { tracker: move.tracker, key: move.key, renamed: names.size }
  },
  // The reports of the project's finished transfers (BTN-1291).
  'builtin/transfers': async (deps, body) => ({ transfers: await exports(deps).transfers(projectOf(body)) }),
  'builtin/transfer': async (deps, body) => ({ report: await exports(deps).transfer(textOf(body.id, 'id')) }),
  // The import of the project's whole history from its tracker (BTN-1405); `authors` — the plan's choices, `keepKey` — a
  // project coming back to its old tasks here keeps the source's key (BTN-1294).
  'builtin/import/plan': async (deps, body) => imports(deps).plan(projectOf(body), authorsOf(body), keepKeyOf(body)),
  // Sent as the window closes while its plan is read (BTN-1453).
  'builtin/import/planStop': async (deps, body) => imports(deps).stopPlan(projectOf(body)),
  'builtin/import/start': async (deps, body) => imports(deps).start(projectOf(body), authorsOf(body), keepKeyOf(body)),
  'builtin/import/state': (deps, body) => imports(deps).state(projectOf(body)),
  'builtin/import/switch': async (deps, body) => {
    if (body.anyway !== undefined && typeof body.anyway !== 'boolean') throw fail('request.required', { field: 'anyway' })
    return imports(deps).switch(projectOf(body), body.anyway === true)
  },
}

function exports({ builtinExports }: ServerDeps): NonNullable<ServerDeps['builtinExports']> {
  if (builtinExports === undefined) throw fail('builtin.off', {})
  return builtinExports
}

function imports({ builtinImports }: ServerDeps): NonNullable<ServerDeps['builtinImports']> {
  if (builtinImports === undefined) throw fail('builtin.off', {})
  return builtinImports
}

const AUTHOR_KINDS: readonly ImportAuthorChoice['kind'][] = ['agent', 'user', 'person']

/** The plan's choice of each author: who in the source and whom the import writes them as. */
function authorsOf(body: Record<string, unknown>): ImportAuthorChoice[] {
  if (body.authors === undefined) return []
  if (!Array.isArray(body.authors)) throw fail('request.required', { field: 'authors' })
  return body.authors.map((each: unknown) => {
    const item = (typeof each === 'object' && each !== null ? each : {}) as Record<string, unknown>
    const kind = AUTHOR_KINDS.find((known) => known === item.kind)
    const as = AUTHOR_KINDS.find((known) => known === item.as)
    if (kind === undefined || as === undefined || (item.name !== null && typeof item.name !== 'string')) throw fail('request.required', { field: 'authors' })
    return { kind, name: item.name, as }
  })
}

function keepKeyOf(body: Record<string, unknown>): boolean {
  if (body.keepKey !== undefined && typeof body.keepKey !== 'boolean') throw fail('request.required', { field: 'keepKey' })
  return body.keepKey === true
}

function targetOf(body: Record<string, unknown>): ExportTargetFields {
  if (body.history !== undefined && typeof body.history !== 'boolean') throw fail('request.required', { field: 'history' })
  if (body.closed !== undefined && typeof body.closed !== 'boolean') throw fail('request.required', { field: 'closed' })
  return {
    profile: textOf(body.profile, 'profile'),
    place: textOf(body.place ?? '', 'place').trim(),
    key: textOf(body.key, 'key').trim(),
    ...(body.history === true ? { history: true } : {}),
    ...(body.closed === true ? { closed: true } : {}),
  }
}

/** An attachment's upload (BTN-773): the bytes are the raw body, the task and the name are in the query. */
export const BUILTIN_UPLOAD = '/api/builtin/attach'

export function builtinUpload(deps: ServerDeps, params: URLSearchParams, request: IncomingMessage): Promise<BuiltinAttached> {
  const task = taskOf({ task: params.get('task') ?? '' })
  const name = textOf(params.get('name') ?? '', 'name').trim()
  if (name === '') throw fail('request.required', { field: 'name' })
  const type = (request.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase()
  const size = Number(request.headers['content-length'])
  return control(deps).attach(task, { name, type, body: request as AsyncIterable<Uint8Array>, ...(Number.isSafeInteger(size) ? { size } : {}) })
}

function control({ builtin }: ServerDeps): BuiltinControl {
  if (builtin === undefined) throw fail('builtin.off', {})
  return builtin
}

function draftOf(body: Record<string, unknown>): BuiltinDraft {
  return {
    title: textOf(body.title, 'title'),
    ...(body.description === undefined ? {} : { description: textOf(body.description, 'description') }),
    ...(body.status === undefined ? {} : { status: textOf(body.status, 'status') }),
    ...(body.priority === undefined ? {} : { priority: priorityOf(body.priority, 'priority') }),
    ...(body.milestone === undefined ? {} : { milestone: nullableText(body.milestone, 'milestone') }),
    ...(body.parent === undefined ? {} : { parent: nullableText(body.parent, 'parent') }),
    ...(body.labels === undefined ? {} : { labels: labelList(body.labels, 'labels') }),
  }
}

function editOf(body: Record<string, unknown>): BuiltinEdit {
  const field = body.field
  switch (field) {
    case 'title':
      return { field, from: textOf(body.from, 'from'), to: textOf(body.to, 'to') }
    case 'status':
      return { field, from: textOf(body.from, 'from'), to: textOf(body.to, 'to') }
    case 'priority':
      return { field, from: priorityOf(body.from, 'from'), to: priorityOf(body.to, 'to') }
    case 'milestone':
      return { field, from: nullableText(body.from, 'from'), to: nullableText(body.to, 'to') }
    case 'component':
      return { field, from: nullableText(body.from, 'from'), to: nullableText(body.to, 'to'), ...(body.create === true ? { create: true } : {}) }
    case 'parent':
      return { field, from: nullableText(body.from, 'from'), to: nullableText(body.to, 'to') }
    case 'description':
      return { field, from: textOf(body.from, 'from'), to: textOf(body.to, 'to') }
    default:
      throw fail('request.required', { field: 'field' })
  }
}

function priorityOf(raw: unknown, field: string): TaskPriority {
  if (typeof raw !== 'string') throw fail('request.required', { field })
  if (!(PRIORITIES as readonly string[]).includes(raw)) throw fail('builtin.badPriority', { priority: raw })
  return raw as TaskPriority
}

function nullableText(raw: unknown, field: string): string | null {
  return raw === null ? null : textOf(raw, field)
}

function machinesOf(raw: unknown): string[] {
  const choice = choiceOf(raw)
  if (choice === null) throw fail('request.required', { field: 'machines' })
  return choice
}

function dateOf(raw: unknown): number | null {
  return raw === null || raw === undefined ? null : numberOf(raw, 'date')
}

function milestoneStatusOf(raw: unknown): MilestoneStatus {
  if (typeof raw !== 'string' || !(MILESTONE_STATUSES as readonly string[]).includes(raw)) throw fail('request.required', { field: 'status' })
  return raw as MilestoneStatus
}

/** A search's `for`: the task and the field it picks a task for; absent — a plain search. */
function purposeOf(raw: unknown): SearchPurpose | undefined {
  if (raw === undefined || raw === null) return undefined
  const item = (typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const field = SEARCH_FIELDS.find((known) => known === item.field)
  if (field === undefined) throw fail('request.required', { field: 'for' })
  return { task: taskOf(item), field }
}

function kindOf(raw: unknown): RelationKind {
  if (raw !== 'blocks' && raw !== 'relates') throw fail('request.required', { field: 'kind' })
  return raw
}
