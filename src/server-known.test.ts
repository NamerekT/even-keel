import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { EventHub } from './events.js'
import { createEvenKeelServer, type ServerDeps } from './server.js'

const servers: ReturnType<typeof createEvenKeelServer>[] = []
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve) => server.close(() => resolve()))))
})

async function fixture() {
  const known = vi.fn(async (tasks: string[]) => tasks.filter((task) => task !== 'APP-404'))
  const server = createEvenKeelServer({
    tasks: { known }, hub: new EventHub(), getState: () => ({}),
    guard: () => ({ hosts: new Set(['127.0.0.1']), token: null }),
  } as unknown as ServerDeps)
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/tasks/known`
  const post = (body: unknown) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  return { known, post }
}

describe('the keys of a chat that name a task (BTN-2027)', () => {
  it('answers the known ones of the list in one call, and refuses anything but a list of keys', async () => {
    const { known, post } = await fixture()
    const answer = await post({ tasks: ['APP-1', 'APP-404'] })
    expect(answer.status).toBe(200)
    expect(await answer.json()).toEqual({ tasks: ['APP-1'] })
    expect(known).toHaveBeenCalledOnce()
    expect((await post({ tasks: 'APP-1' })).status).toBe(400)
    expect((await post({})).status).toBe(400)
  })
})
