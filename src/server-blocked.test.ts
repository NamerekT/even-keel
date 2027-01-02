import { mkdtempSync, rmSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fail, notice } from './notice/notice.js'
import { createBlockedServer, type BlockedStorage } from './server.js'

const servers: ReturnType<typeof createBlockedServer>[] = []
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve) => server.close(() => resolve()))))
})

async function blocked(storage?: BlockedStorage) {
  const publicDir = mkdtempSync(join(tmpdir(), 'even-keel-blocked-'))
  const reason = notice('storage.serverRefused', { server: 'db.example.com:5432/even_keel' })
  const deps: Parameters<typeof createBlockedServer>[0] = { guard: () => ({ hosts: new Set(['127.0.0.1']), token: null }), publicDir, reason, storage }
  const server = createBlockedServer(deps)
  servers.push(server)
  server.on('close', () => rmSync(publicDir, { recursive: true, force: true }))
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const url = `${origin}/api/storage`
  const post = (body: unknown) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  return { get: () => fetch(url), post, events: () => fetch(`${origin}/api/events`), deps }
}

describe('the page blocked on its database (BTN-2163)', () => {
  const view = { fields: { host: 'db.example.com', port: 5432, name: 'even_keel', user: 'even_keel', passwordSet: true }, back: true }

  it('shows the Postgres form and takes a fix or the way back', async () => {
    const storage = { view: vi.fn(async () => view), change: vi.fn(async () => {}) }
    const { get, post } = await blocked(storage)
    expect(await (await get()).json()).toEqual(view)
    const server = { host: 'db.example.com', port: 5433, name: 'even_keel', user: 'even_keel', password: '' }
    expect((await post({ mode: 'server', server })).status).toBe(200)
    expect((await post({ mode: 'local' })).status).toBe(200)
    expect(storage.change.mock.calls).toEqual([[{ mode: 'server', server }], [{ mode: 'local' }]])
    storage.change.mockRejectedValueOnce(fail('storage.backAfterMove', { server: 'db.example.com:5432/even_keel' }))
    const refused = await post({ mode: 'local' })
    expect(refused.status).toBe(400)
    expect((await refused.json()).notice.code).toBe('storage.backAfterMove')
    expect((await post({ mode: 'server', server: { host: 'x' } })).status).toBe(400)
  })

  it('sends the time of the try after the form\'s save with the reason (BTN-2854)', async () => {
    const { events, deps } = await blocked()
    const first = async () => {
      const reader = (await events()).body!.getReader()
      const text = new TextDecoder().decode((await reader.read()).value)
      await reader.cancel()
      return JSON.parse(text.split('data: ')[1]!.split('\n')[0]!) as { code: string; tried?: string }
    }
    expect((await first()).tried).toBeUndefined()
    deps.tried = '2027-01-02T10:00:00.000Z'
    expect(await first()).toMatchObject({ code: 'storage.serverRefused', tried: '2027-01-02T10:00:00.000Z' })
  })

  it('answers 503 as any other route when the reason is not the Postgres', async () => {
    const { get, post } = await blocked({ view: async () => null, change: vi.fn() })
    expect((await get()).status).toBe(503)
    expect((await post({ mode: 'local' })).status).toBe(503)
    expect((await (await blocked()).get()).status).toBe(503)
  })
})
