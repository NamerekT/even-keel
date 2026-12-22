import type { AddressInfo } from 'node:net'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { builtinControl, builtinPlaces } from './builtin/control.js'
import { BuiltinStore } from './builtin/store.js'
import { admits, type ChainRules } from './chain/rules.js'
import { withRenamedLabel } from './config-form.js'
import { parseConfig } from './config.js'
import { EventHub } from './events.js'
import { createEvenKeelServer, type ServerDeps } from './server.js'
import { openDatabase } from './storage/database.js'

const ABC = '11111111-1111-4111-8111-111111111111'
const CONFIG = { trackers: { [ABC]: 'builtin' }, keys: { [ABC]: 'ABC' } }

let db: PGlite
const servers: ReturnType<typeof createEvenKeelServer>[] = []
beforeAll(async () => {
  db = await openDatabase(undefined)
}, 120_000)
afterAll(() => db.close())
beforeEach(() => db.exec('truncate builtin_history, builtin_tasks, builtin_counters, builtin_labels, builtin_milestones, builtin_components, builtin_task_labels, builtin_relations, builtin_comments, builtin_files'))
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve) => server.close(() => resolve()))))
})

async function fixture(relabelled?: (project: string, from: string, to: string | null) => void) {
  const refresh = vi.fn(async () => true)
  const control = builtinControl({ db, places: () => builtinPlaces(CONFIG), refresh, relabelled })
  const server = createEvenKeelServer({
    builtin: control,
    hub: new EventHub(), getState: () => ({}),
    guard: () => ({ hosts: new Set(['127.0.0.1']), token: null }),
  } as unknown as ServerDeps)
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/builtin/`
  const post = async (command: string, body: unknown) => {
    const response = await fetch(base + command, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    return { status: response.status, body: await response.json() }
  }
  const labels = async () => ((await post('labels/list', { project: ABC })).body as { name: string; meaning: string; builtin: boolean; total: number }[]).filter((each) => !each.builtin).map((each) => [each.name, each.meaning, each.total])
  return { refresh, post, labels }
}

describe('the built-in tracker’s labels over HTTP (BTN-2279)', () => {
  it('creates, changes, merges and deletes labels', async () => {
    const { post, labels, refresh } = await fixture()
    expect((await post('label', { project: ABC, from: null, name: 'Spike', meaning: 'try it out' })).status).toBe(200)
    expect(refresh).toHaveBeenCalledWith(ABC)
    await post('label', { project: ABC, name: 'Probe', meaning: 'try it out' })
    expect((await post('label', { project: ABC, name: 'spike', meaning: 'x' })).body.notice).toEqual({ code: 'builtin.labelTaken', params: { name: 'spike' } })
    await post('create', { project: ABC, title: 'Task', labels: ['Probe'] })
    await post('label', { project: ABC, from: 'Spike', name: 'Trial', meaning: 'tried out' })
    expect((await post('label/delete', { project: ABC, name: 'Probe', to: 'Trial' })).status).toBe(200)
    expect(await labels()).toEqual([['Trial', 'tried out', 1]])
    await post('label/delete', { project: ABC, name: 'Trial', to: null })
    expect(await labels()).toEqual([])
  })

  it('the card makes no label in silence: a new name needs its meaning', async () => {
    const { post, labels } = await fixture()
    expect((await post('create', { project: ABC, title: 'Task', labels: ['Spike'] })).body.notice.code).toBe('builtin.labelMeaning')
    await post('create', { project: ABC, title: 'Task' })
    expect((await post('labels', { task: 'ABC-1', add: ['Spike'] })).body.notice).toEqual({ code: 'builtin.labelMeaning', params: { label: 'Spike' } })
    expect(await labels()).toEqual([])
    expect((await post('labels', { task: 'ABC-1', add: ['Spike'], meaning: 'try it out' })).body.labels).toEqual(['Spike'])
    expect(await labels()).toEqual([['Spike', 'try it out', 1]])
  })

  it.each([
    ['its own list', { projects: [{ id: ABC, key: 'ABC', repo: 'C:/repos/abc', tracker: 'builtin', chain: { excludedLabels: ['Вручную'] } }] }],
    ['the shared list', { chain: { excludedLabels: ['Вручную'] }, projects: [{ id: ABC, key: 'ABC', repo: 'C:/repos/abc', tracker: 'builtin' }] }],
  ])('a task the chain skips by %s stays out of it when its label is renamed and when it is merged', async (_which, start) => {
    let raw: unknown = start
    const { post } = await fixture((project, from, to) => (raw = withRenamedLabel(raw, project, from, to)))
    const taken = async () => {
      const config = parseConfig(raw) as unknown as { rules: Record<string, ChainRules> }
      const card = await new BuiltinStore(db).get({ project: ABC, number: 1 })
      return admits(config.rules[ABC]!, card as never)
    }
    for (const name of ['Вручную', 'Manual']) await post('label', { project: ABC, name, meaning: 'done by a person' })
    await post('create', { project: ABC, title: 'By hand', labels: ['Вручную'] })
    expect(await taken()).toBe(false)
    await post('label', { project: ABC, from: 'Вручную', name: 'Руками', meaning: 'done by a person' })
    expect(await taken()).toBe(false)
    await post('label/delete', { project: ABC, name: 'Руками', to: 'Manual' })
    expect(await taken()).toBe(false)
  })
})
