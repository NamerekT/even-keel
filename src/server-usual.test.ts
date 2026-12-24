import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { EventHub } from './events.js'
import { createEvenKeelServer, type ServerDeps } from './server.js'

const servers: ReturnType<typeof createEvenKeelServer>[] = []
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve) => server.close(() => resolve()))))
})

async function fixture(usual?: ServerDeps['usual']) {
  const server = createEvenKeelServer({
    usual, hub: new EventHub(), getState: () => ({}),
    guard: () => ({ hosts: new Set(['127.0.0.1']), token: null }),
  } as unknown as ServerDeps)
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/project/usual`
  return (body: unknown) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
}

describe("the usual time of a feed's commands (BTN-1303)", () => {
  it("answers the project's medians of the commands asked, the commands' texts only", async () => {
    const usual = vi.fn(async () => ({ 'npm test': 40 }))
    const post = await fixture(usual)
    const answer = await post({ project: 'p-1', session: 's-1', commands: ['npm test', 7, 'git status'] })
    expect(answer.status).toBe(200)
    expect(await answer.json()).toEqual({ 'npm test': 40 })
    expect(usual).toHaveBeenCalledWith('p-1', 's-1', ['npm test', 'git status'])
    expect((await post({ project: 'p-1', commands: [] })).status).toBe(400)
  })

  it('answers none without the stats', async () => {
    const post = await fixture()
    expect(await (await post({ project: 'p-1', session: 's-1', commands: ['npm test'] })).json()).toEqual({})
  })
})

describe("the checks of a feed's commands (BTN-1304)", () => {
  it("answers what the project's reading of the commands found, the commands' texts only", async () => {
    const check = { kinds: ['test' as const], parts: [{ kind: 'test' as const, runner: 'vitest', runs: 1 }] }
    const checks = vi.fn(async () => ({ 'npm test': check }))
    const server = createEvenKeelServer({ checks, hub: new EventHub(), getState: () => ({}), guard: () => ({ hosts: new Set(['127.0.0.1']), token: null }) } as unknown as ServerDeps)
    servers.push(server)
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/project/checks`
    const answer = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ project: 'p-1', commands: ['npm test', 3] }) })
    expect(await answer.json()).toEqual({ 'npm test': check })
    expect(checks).toHaveBeenCalledWith('p-1', ['npm test'])
  })
})
