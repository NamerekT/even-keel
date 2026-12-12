import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { EventHub } from './events.js'
import { fail } from './notice/notice.js'
import { createEvenKeelServer, type ServerDeps } from './server.js'

const servers: ReturnType<typeof createEvenKeelServer>[] = []
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve) => server.close(() => resolve()))))
})

async function fixture() {
  const setRun = vi.fn()
  const launchProfiles = { check: vi.fn(async () => ({ problem: null, warning: null })), routes: vi.fn(() => []), models: vi.fn(async () => ({ rows: [], open: [] })), save: vi.fn(async () => ({ id: 'p1', warning: null })), remove: vi.fn() }
  const server = createEvenKeelServer({
    tasks: { setRun }, launchProfiles, hub: new EventHub(), getState: () => ({}),
    guard: () => ({ hosts: new Set(['127.0.0.1']), token: null }),
  } as unknown as ServerDeps)
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const url = (route: string) => `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/${route}`
  const post = (body: unknown, route = 'task/run') => fetch(url(route), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  return { setRun, launchProfiles, post }
}

describe('launch profile HTTP commands (BTN-2104)', () => {
  it('checks and saves a draft, the answer of each going back', async () => {
    const { launchProfiles, post } = await fixture()
    const draft = { name: 'Deep', provider: 'claude', model: 'opus', effort: null, window: 300_000, prompt: '' }
    expect(await (await post(draft, 'launch/check')).json()).toEqual({ problem: null, warning: null, routes: [] })
    expect(await (await post({}, 'launch/models')).json()).toEqual({ rows: [], open: [] })
    expect(await (await post(draft, 'launch/save')).json()).toEqual({ id: 'p1', warning: null })
    expect(launchProfiles.check.mock.calls).toEqual([[draft]])
    expect(launchProfiles.save.mock.calls).toEqual([[draft]])
    launchProfiles.save.mockRejectedValueOnce(fail('profile.nameTaken', { name: 'Deep' }))
    const refused = await post(draft, 'launch/save')
    expect(refused.status).toBe(400)
    expect((await refused.json()).notice.code).toBe('profile.nameTaken')
  })

  it('removes a profile for another or for none, and not without an id', async () => {
    const { launchProfiles, post } = await fixture()
    expect((await post({ id: 'p1', by: 'p2' }, 'launch/remove')).status).toBe(200)
    expect((await post({ id: 'p1', by: null }, 'launch/remove')).status).toBe(200)
    expect((await post({ by: 'p2' }, 'launch/remove')).status).toBe(400)
    expect(launchProfiles.remove.mock.calls).toEqual([['p1', 'p2'], ['p1', null]])
  })
})

describe('task run HTTP command (BTN-983)', () => {
  it('gives the fields to the one check of the tasks (`taskControl`), whose refusal goes back', async () => {
    const { setRun, post } = await fixture()
    const body = { task: 'APP-1', provider: 'Codex', model: ' gpt-example ', effort: 'high' }
    expect((await post(body)).status).toBe(200)
    expect(setRun.mock.calls).toEqual([['APP-1', body]])
    setRun.mockRejectedValueOnce(fail('run.unknownProvider', { provider: 'gemini', known: [] }))
    const refused = await post({ task: 'APP-1', provider: 'gemini' })
    expect(refused.status).toBe(400)
    expect((await refused.json()).notice.code).toBe('run.unknownProvider')
  })

  it('refuses a run of no task', async () => {
    const { setRun, post } = await fixture()
    const refused = await post({ provider: 'codex' })
    expect(refused.status).toBe(400)
    expect((await refused.json()).notice.code).toBe('request.required')
    expect(setRun).not.toHaveBeenCalled()
  })
})
