import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { emptyChainState } from '../chain/model.js'
import type { TrackerMove } from '../config-form.js'
import { parseConfig } from '../config.js'
import { NoticeError } from '../notice/notice.js'
import { openDatabase } from '../storage/database.js'
import type { ExportLoss, ExportPlan } from '../tracker/export.js'
import type { ImportChange, ImportComment, ImportMilestone, ImportSource, ImportTask } from '../tracker/import.js'
import { checkMatched } from '../tracker/transfer-check.js'
import { ExportRecords } from './export-store.js'
import { currentTask, FormerNames } from './former-names.js'
import { BuiltinImports } from './import.js'
import { copiedEntry } from './import-return.js'
import { listMilestones } from './milestones.js'
import { BuiltinStore } from './store.js'
import { TransferReports } from './transfer-store.js'

const ABC = '11111111-1111-4111-8111-111111111111'
const OTHER = '22222222-2222-4222-8222-222222222222'
const COPIED = Date.UTC(2026, 0, 10)
const BEFORE = COPIED - 60_000
const AFTER = COPIED + 60_000

let db: PGlite
let store: BuiltinStore

beforeAll(async () => {
  db = await openDatabase(undefined)
}, 120_000)
afterAll(() => db.close())
beforeEach(async () => {
  await db.exec(`truncate builtin_history, builtin_tasks, builtin_counters, builtin_labels, builtin_milestones, builtin_components, builtin_task_labels, builtin_relations, builtin_comments,
    builtin_files, builtin_former_names, tracker_exports, tracker_export_tasks, tracker_imports, tracker_import_tasks, tracker_transfers`)
  store = new BuiltinStore(db, ({ number }) => `ABC-${number}`)
})

const key = (number: number) => ({ project: ABC, number })
const refusal = async (work: Promise<unknown>) => {
  try {
    await work
  } catch (error) {
    return error instanceof NoticeError ? error.notice.code : String(error)
  }
  return 'no refusal'
}

const there = (number: number, fields: Partial<ImportTask> = {}): ImportTask => ({
  ref: `r${number}`, number, id: `GH-${number}`, title: `There ${number}`, description: '', images: [], status: { name: 'Open', category: 'ToDo' }, priority: 'none',
  milestone: null, component: null, labels: [], estimate: null, parent: null, blocks: [], blockedBy: [], related: [],
  createdAt: BEFORE, createdBy: { kind: 'user', name: 'John Doe' }, closedAt: null, modifiedAt: null, ...fields,
})
const link = (number: number) => ({ ref: `r${number}`, id: `GH-${number}`, foreign: false })
const said = (ref: string, body: string, at = AFTER): ImportComment => ({ ref, author: { kind: 'user', name: 'John Doe' }, at, body, images: [], files: [], replyTo: null })

function sourceOf(tasks: ImportTask[], comments: Record<string, ImportComment[]> = {}, changes?: Record<string, ImportChange[]>): ImportSource {
  return {
    tasks: async () => tasks,
    milestones: async () => [],
    milestoneGaps: ['date', 'status', 'description', 'closedAt'],
    comments: async (ref) => comments[ref] ?? [],
    files: async () => [],
    ...(changes === undefined ? {} : { changes: async (ref: string) => changes[ref] ?? [] }),
  }
}

/** The project's old tasks as its copy left them: `numbers` — each old number with its copy's; `losses` — what the plan said the tracker keeps no field for. */
async function copied(numbers: Record<number, number>, losses: ExportLoss[] = [], at = COPIED, status: string | null = 'Open'): Promise<void> {
  const plan = {
    tasks: Object.keys(numbers).map((number) => ({ id: `ABC-${number}`, title: '', status })), statuses: [], losses, attachments: 0,
  } as unknown as ExportPlan
  await db.query(
    `insert into tracker_exports (project_id, profile, place, key, started_at, finished_at, source_key, plan) values ($1, 'gh', 'Example/Repo', 'GH', $2, $2, 'ABC', $3)`,
    [ABC, new Date(at).toISOString(), JSON.stringify(plan)],
  )
  const ids = await store.rowIds(ABC)
  for (const [number, now] of Object.entries(numbers)) {
    await db.query(
      `insert into tracker_export_tasks (project_id, task_id, number, new_key, url, stage, marker, done, at) values ($1, $2, $3, $4, $5, 'marked', null, 0, $6)`,
      [ABC, ids.get(Number(number)), Number(number), `GH-${now}`, `https://github.example.com/${now}`, new Date(at).toISOString()],
    )
    await store.comment(key(Number(number)), 'service', `Moved to [GH-${now}](https://github.example.com/${now}).`)
  }
}

const ENTRY = 'Person, 2026-01-02 03:04 UTC:\n\nWritten here'

function imports(source: ImportSource, { tracker = 'github', place = 'example/repo', other = null as string | null, pass = [] as number[] } = {}) {
  const moves: TrackerMove[] = []
  const renames: ReadonlyMap<string, string>[] = []
  const service = new BuiltinImports({
    db,
    open: async () => ({ tracker, place, key: 'GH', title: 'GitHub', source, close: async () => {} }),
    filesDir: mkdtempSync(join(tmpdir(), 'return-')),
    refresh: async () => {},
    say: () => {},
    retryPausesMs: pass,
    switching: {
      config: () =>
        parseConfig({
          projects: [
            { id: ABC, key: 'GH', repo: '/repos/abc', tracker: 'github', github: 'example/repo' },
            ...(other === null ? [] : [{ id: OTHER, key: other, repo: '/repos/other', tracker: 'builtin' }]),
          ],
        }),
      chain: () => emptyChainState(),
      rename: (_project, names) => renames.push(names),
      move: (_project, move) => moves.push(move),
    },
  })
  const back = async () => {
    await service.start(ABC)
    await service.settled(ABC)
    expect((await service.state(ABC)).failed).toBeNull()
    return service.switch(ABC)
  }
  return { service, moves, renames, back }
}

const report = async () => {
  const reports = new TransferReports(db)
  return (await reports.read((await reports.list(ABC))[0]!.id))!
}
const bodies = async (number: number) => (await store.comments(key(number))).map((each) => each.body)

describe('the way back to the built-in tracker', () => {
  it('brings each copied task back to its old number, gives a new one the next free, and leaves the rest', async () => {
    await store.create({ project: ABC, title: 'Closed before', status: 'Done' })
    await store.create({ project: ABC, title: 'Parser' })
    await store.create({ project: ABC, title: 'Printer' })
    await copied({ 2: 5, 3: 6 })
    const { service, moves, renames, back } = imports(
      sourceOf([there(5, { title: 'Parser 2', status: { name: 'Closed', category: 'Won' }, closedAt: AFTER }), there(6), there(42, { parent: link(5), blockedBy: [link(6)] })]),
    )
    const plan = await service.plan(ABC)
    expect(plan.back).toEqual({ key: 'ABC', returned: 2, fresh: 1, stay: 1, gone: [], numbers: [{ from: 'GH-42', to: 'ABC-4' }] })
    expect(await back()).toEqual({ key: 'ABC', renamed: 3 })
    expect(moves).toEqual([{ tracker: 'builtin', trackerProject: null, key: 'ABC' }])
    expect(Object.fromEntries(renames[0]!)).toEqual({ 'GH-5': 'ABC-2', 'GH-6': 'ABC-3', 'GH-42': 'ABC-4' })
    expect(await store.get(key(1))).toMatchObject({ title: 'Closed before', status: { name: 'Done' } })
    expect(await store.get(key(2))).toMatchObject({ title: 'Parser 2', status: { name: 'Done' } })
    expect(await store.get(key(4))).toMatchObject({ title: 'There 42', parent: 2 })
    expect((await store.get(key(4)))?.blockedBy).toEqual([key(3)])
    // The mark goes with the copy's records, and a task made next follows the last number.
    expect(await bodies(2)).toEqual([])
    expect(await new ExportRecords(db).header(ABC)).toBeNull()
    expect(await store.create({ project: ABC, title: 'Next' })).toBe(5)
    expect(await report()).toMatchObject({ key: 'ABC', sourceKey: 'GH', matched: true })
  })

  it('takes only what was written there after the copy: its own entries and changes stay out, and the check matches', async () => {
    await store.create({ project: ABC, title: 'Parser' })
    await store.comment(key(1), 'person', 'Written here')
    await copied({ 1: 5 })
    const comments = { r5: [said('c1', ENTRY, BEFORE), said('c2', 'New there')] }
    const changes: Record<string, ImportChange[]> = {
      r5: [
        { at: BEFORE, author: null, field: 'status', from: null, to: 'Open' },
        { at: AFTER, author: null, field: 'parent', from: null, to: 'GH-6' },
      ],
    }
    const { service, back } = imports(sourceOf([there(5), there(6)], comments, changes))
    const plan = await service.plan(ABC)
    expect(plan.counts).toMatchObject({ comments: 1, changes: 1 })
    const history = (await store.history(key(1))).length
    await back()
    expect(await bodies(1)).toEqual(['Written here', 'New there'])
    const added = (await store.history(key(1))).slice(history)
    expect(added.map((each) => [each.field, each.to])).toEqual([['parent', 'ABC-2']])
    const { check } = await report()
    expect(checkMatched(check)).toBe(true)
    expect(check.rows.filter((row) => row.kind === 'comments' || row.kind === 'history').map((row) => row.source)).toEqual([1, 1])
  })

  it('knows the head of an entry the copy wrote', () => {
    expect(copiedEntry(ENTRY)).toBe(true)
    expect(copiedEntry('Agent (Claude | opus), 2026-01-02 03:04 UTC:\n\nDone')).toBe(true)
    expect(copiedEntry('Even Keel, 2026-01-02 03:04 UTC:\n\nStarted')).toBe(true)
    expect(copiedEntry('Person, look at 2026-01-02 03:04 UTC: it broke')).toBe(false)
    expect(copiedEntry('It is done')).toBe(false)
  })

  it('keeps what the other tracker has no field for, and the status its copy did not leave', async () => {
    await store.create({ project: ABC, title: 'Reviewed', status: 'In Review', priority: 'high', estimate: 20, labels: ['Bug', 'Ops'] })
    await store.create({ project: ABC, title: 'Moved on', status: 'In Review', priority: 'high' })
    const lost = (kind: ExportLoss['kind'], names: string[] = []) => ({ kind, tasks: ['ABC-1', 'ABC-2'], names }) as unknown as ExportLoss
    await copied({ 1: 5, 2: 6 }, [lost('priority'), lost('estimate'), lost('labels', ['Ops'])])
    const { back } = imports(sourceOf([there(5, { labels: [] }), there(6, { status: { name: 'Closed', category: 'Won' }, priority: 'low' })]))
    await back()
    // `Bug` was carried and taken off there; `Ops` was never there.
    expect(await store.get(key(1))).toMatchObject({ status: { name: 'In Review' }, priority: 'high', estimate: 20, labels: ['Ops'] })
    expect(await store.get(key(2))).toMatchObject({ status: { name: 'Done' }, priority: 'low' })
  })

  it("keeps a milestone's date, description and status over empty ones there, and takes the filled ones (BTN-2842)", async () => {
    const DATE = Date.UTC(2027, 1, 15)
    const mine = (name: string, status: ImportMilestone['status']) => ({ name, date: DATE, status, description: `Goal of ${name}` })
    const empty = (name: string): ImportMilestone => ({ name, date: null, status: 'planned', description: '', closedAt: null })
    for (const each of [mine('v1', 'completed'), mine('v2', 'active'), mine('v3', 'active'), mine('v4', 'active')]) await store.editMilestone(ABC, null, each)
    const closedHere = (await listMilestones(db, ABC))[0]!.closedAt
    await store.create({ project: ABC, title: 'Parser', milestone: 'v2' })
    await copied({ 1: 5 })
    const there3: ImportMilestone = { ...empty('v3'), date: DATE + 86_400_000, description: 'Set there' }
    const there4: ImportMilestone = { ...empty('v4'), status: 'completed', closedAt: AFTER }
    // GitHub: every field has a place, so none is a gap.
    const source = { ...sourceOf([there(5, { milestone: 'v2' })]), milestoneGaps: [], milestones: async () => [empty('v1'), empty('v2'), there3, there4] }
    const { back } = imports(source)
    await back()
    const milestones = await listMilestones(db, ABC)
    // By date: v3 took a later one from there.
    expect(milestones.map(({ name, date, status, description }) => [name, date, status, description])).toEqual([
      ['v1', DATE, 'completed', 'Goal of v1'],
      ['v2', DATE, 'active', 'Goal of v2'],
      ['v4', DATE, 'completed', 'Goal of v4'],
      ['v3', DATE + 86_400_000, 'active', 'Set there'],
    ])
    expect([milestones[0]!.closedAt, milestones[2]!.closedAt]).toEqual([closedHere, new Date(AFTER).toISOString()])
    const { check } = await report()
    expect(check.rows.find((row) => row.kind === 'milestones')).toMatchObject({ source: 4, target: 4, tasks: [] })
  })

  it('of a copy in the default status, takes the status once it is work there', async () => {
    for (const title of ['Untouched', 'Begun']) await store.create({ project: ABC, title, status: 'Backlog' })
    await copied({ 1: 5, 2: 6 }, [], COPIED, null)
    const { back } = imports(sourceOf([there(5), there(6, { status: { name: 'Doing', category: 'Active' } })]))
    await back()
    expect((await store.get(key(1)))?.status.name).toBe('Backlog')
    expect((await store.get(key(2)))?.status.name).toBe('In Progress')
  })

  it('takes off a link removed there, and keeps one of a kind the copy did not carry', async () => {
    for (const title of ['One', 'Two']) await store.create({ project: ABC, title })
    await store.link(key(1), key(2), 'blocks', true)
    await store.link(key(1), key(2), 'relates', true)
    await copied({ 1: 5, 2: 6 }, [{ kind: 'relates', tasks: ['ABC-1'], names: [] } as unknown as ExportLoss])
    await imports(sourceOf([there(5), there(6)])).back()
    expect(await store.get(key(1))).toMatchObject({ blocks: [], related: [key(2)] })
  })

  it('cancels an open task deleted there and says so once; a closed one keeps its status', async () => {
    await store.create({ project: ABC, title: 'Open' })
    await store.create({ project: ABC, title: 'Closed', status: 'Done' })
    await copied({ 1: 5, 2: 6 })
    const { service, renames, back } = imports(sourceOf([]))
    expect((await service.plan(ABC)).back).toMatchObject({ returned: 0, gone: ['ABC-1', 'ABC-2'] })
    await back()
    expect((await store.get(key(1)))?.status.name).toBe('Canceled')
    expect((await store.get(key(2)))?.status.name).toBe('Done')
    expect(await bodies(1)).toEqual(['Deleted in GitHub.'])
    expect(await bodies(2)).toEqual(['Deleted in GitHub.'])
    expect(renames[0]?.get('GH-5')).toBe('ABC-1')
  })

  it('goes on after a stop with the numbers it gave', async () => {
    await store.create({ project: ABC, title: 'Parser' })
    await copied({ 1: 5 })
    const tasks = [there(5), there(42), there(43)]
    const source = sourceOf(tasks, { r42: [said('c1', 'One')] })
    let broken = true
    const { service } = imports({
      ...source,
      comments: async (ref) => {
        if (broken && ref === 'r43' && (await store.get(key(3))) !== undefined) throw new Error('the tracker is down')
        return source.comments(ref)
      },
    })
    await service.start(ABC)
    await service.settled(ABC)
    expect((await service.state(ABC)).failed).not.toBeNull()
    broken = false
    tasks.unshift(there(41))
    await service.start(ABC)
    await service.settled(ABC)
    await service.switch(ABC)
    expect((await store.list([ABC])).map((task) => [task.number, task.title]).sort()).toEqual([[1, 'There 5'], [2, 'There 42'], [3, 'There 43'], [4, 'There 41']])
    expect(await bodies(2)).toEqual(['One'])
  })

  it('refuses the old key another project took, and comes back under the key it has when asked to', async () => {
    await store.create({ project: ABC, title: 'Parser' })
    await copied({ 1: 5 })
    const { service, moves } = imports(sourceOf([there(5), there(42)]), { other: 'ABC' })
    expect(await refusal(service.plan(ABC))).toBe('import.keyTaken')
    expect(await refusal(service.start(ABC))).toBe('import.keyTaken')
    expect((await service.plan(ABC, [], true)).back).toMatchObject({ key: 'GH', numbers: [{ from: 'GH-42', to: 'GH-2' }] })
    await service.start(ABC, [], true)
    await service.settled(ABC)
    expect(await service.switch(ABC)).toMatchObject({ key: 'GH' })
    expect(moves[0]).toMatchObject({ key: 'GH' })
  })

  it('refuses old tasks whose copy is in another place', async () => {
    await store.create({ project: ABC, title: 'Parser' })
    await copied({ 1: 5 })
    expect(await refusal(imports(sourceOf([there(5)]), { place: 'example/else' }).service.plan(ABC))).toBe('import.hadBuiltin')
  })

  it('passes over the copies of an earlier round, a link to one going to the newest', async () => {
    await store.create({ project: ABC, title: 'Parser' })
    await copied({ 1: 5 })
    await imports(sourceOf([there(5), there(42)])).back()
    await copied({ 1: 50, 2: 51 }, [], AFTER)
    const changes: Record<string, ImportChange[]> = {
      r60: [
        { at: AFTER, author: null, field: 'parent', from: 'GH-5', to: 'GH-42' },
        { at: AFTER, author: null, field: 'blockedBy', from: null, to: 'GH-5' },
      ],
    }
    await imports(sourceOf([there(5), there(42), there(50), there(51, { title: 'Newer' }), there(60, { parent: link(42) })], {}, changes)).back()
    expect((await store.list([ABC])).map((task) => [task.number, task.title, task.parent]).sort()).toEqual([[1, 'There 50', null], [2, 'Newer', null], [3, 'There 60', 2]])
    const named = (await store.history(key(3))).filter((each) => each.field === 'parent' || each.field === 'blockedBy')
    expect(named.map((each) => [each.field, each.from, each.to])).toEqual([['parent', 'ABC-1', 'ABC-2'], ['blockedBy', null, 'ABC-1']])
  })
})

describe('the former names of a task', () => {
  const config = { keys: { [ABC]: 'ABC' }, trackers: { [ABC]: 'builtin' } }

  it('lead to the task over every round, here and away', async () => {
    await store.create({ project: ABC, title: 'Parser' })
    await copied({ 1: 5 })
    const away = { keys: { [ABC]: 'GH' }, trackers: { [ABC]: 'github' } }
    expect((await currentTask(db, 'ABC-1', away))?.moved).toEqual({ key: 'GH-5', url: 'https://github.example.com/5' })
    await imports(sourceOf([there(5), there(42)])).back()
    expect((await currentTask(db, 'gh-42', config))?.moved).toEqual({ key: 'ABC-2', url: null })
    expect((await currentTask(db, 'GH-5', config))?.moved.key).toBe('ABC-1')
    expect(await currentTask(db, 'GH-7', config)).toBeNull()
    await copied({ 1: 50, 2: 51 }, [], AFTER)
    expect((await currentTask(db, 'GH-42', { ...away, keys: { [ABC]: 'NEW' } }))?.moved.key).toBe('GH-51')
  })

  it('are looked up only by a prefix some task had', async () => {
    await store.create({ project: ABC, title: 'Parser' })
    await copied({ 1: 5 })
    await imports(sourceOf([there(5)])).back()
    const names = new FormerNames(db, () => config)
    expect(await names.nowOf('GH-5')).toBeNull()
    await names.load()
    expect(names.prefixes()).toEqual(['GH'])
    expect(await names.nowOf('GH-5')).toBe('ABC-1')
    expect(await names.nowOf('ABC-1')).toBeNull()
  })
})
