import type { AddressInfo } from 'node:net'
import { afterEach, expect, it, vi } from 'vitest'
import { EventHub } from './events.js'
import type { LeakFile, LeakFileQuery } from './leaks/file-model.js'
import { createEvenKeelServer, type ServerDeps } from './server.js'

// BTN-2523: a file of a finding and its growth, `/api/leaks/file` and `/api/leaks/growth`.

const servers: ReturnType<typeof createEvenKeelServer>[] = []
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve) => server.close(() => resolve()))))
})

async function fixture() {
  const file = vi.fn(async (query: LeakFileQuery, _line: number): Promise<LeakFile | null> => (query.project === 'id-abc' ? { state: 'gone' } : null))
  const growth = vi.fn(async (_query: LeakFileQuery) => ({ state: 'untracked' as const }))
  const server = createEvenKeelServer({
    leaks: { file, growth, inventory: async () => null }, hub: new EventHub(), getState: () => ({}),
    guard: () => ({ hosts: new Set(['127.0.0.1']), token: null }),
  } as unknown as ServerDeps)
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const get = async (route: string, search: Record<string, string>) => {
    const answer = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/leaks/${route}?${new URLSearchParams(search)}`)
    return { status: answer.status, body: await answer.json() }
  }
  return { file, growth, get }
}

const CODE = { project: 'id-abc', kind: 'code', path: 'src/a.ts' }

it('passes the file asked for, its machine and the line, a line that is no number from the start', async () => {
  const { file, growth, get } = await fixture()
  const ask = { kind: 'code', path: 'src/a.ts' }
  expect(await get('file', { ...CODE, machine: 'pc', line: '602' })).toEqual({ status: 200, body: { state: 'gone' } })
  await get('file', { ...CODE, line: '-3' })
  await get('file', { ...CODE, line: 'x' })
  expect(file.mock.calls).toEqual([
    [{ project: 'id-abc', machine: 'pc', ask }, 602],
    [{ project: 'id-abc', machine: null, ask }, 1],
    [{ project: 'id-abc', machine: null, ask }, 1],
  ])
  expect((await get('growth', CODE)).body).toEqual({ state: 'untracked' })
  expect(growth).toHaveBeenCalledWith({ project: 'id-abc', machine: null, ask })
})

it('refuses a query that names no file a finding could, and a project it does not know', async () => {
  const { file, growth, get } = await fixture()
  for (const bad of [{}, { kind: 'disk', path: 'C:/secret' }, { kind: 'code' }, { kind: 'settings', level: 'root' }]) {
    const answer = await get('file', { project: 'id-abc', ...bad })
    expect([answer.status >= 400, JSON.stringify(answer.body)]).toEqual([true, expect.stringContaining('leaks.badFile')])
  }
  expect((await get('growth', { project: 'id-abc' })).status).toBeGreaterThanOrEqual(400)
  expect([file.mock.calls.length, growth.mock.calls.length]).toEqual([0, 0])
  expect(JSON.stringify((await get('file', { ...CODE, project: 'id-none' })).body)).toContain('chain.unknownProject')
})
