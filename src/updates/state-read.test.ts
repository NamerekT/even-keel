import { createServer, type IncomingHttpHeaders, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { readServiceState, recoveryOf, ServiceAnswerError } from './state-read.js'

const servers: Server[] = []
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve) => server.close(() => resolve()))))
})

async function serve(status: number, body: unknown): Promise<{ url: string; seen: IncomingHttpHeaders[] }> {
  const seen: IncomingHttpHeaders[] = []
  const server = createServer((request, response) => {
    seen.push(request.headers)
    response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
  })
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/state`, seen }
}

describe('readServiceState (EKR-167)', () => {
  it('sends the owner key as a bearer, when the environment has one', async () => {
    const { url, seen } = await serve(200, { startedAt: 'x' })
    expect(await readServiceState(url, ' owner-key-0123456789abcdef ')).toEqual({ startedAt: 'x' })
    await readServiceState(url, undefined)
    await readServiceState(url, '')
    expect(seen.map((headers) => headers.authorization)).toEqual(['Bearer owner-key-0123456789abcdef', undefined, undefined])
  })

  it("names the notice of a blocked service's 503", async () => {
    const { url } = await serve(503, { error: 'packages.json is from a newer version', notice: { code: 'storage.newer', params: {} } })
    const error = await readServiceState(url, undefined).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(ServiceAnswerError)
    expect((error as ServiceAnswerError).message).toBe('HTTP 503: packages.json is from a newer version')
    expect((error as ServiceAnswerError).storageNewer).toBe(true)
  })

  it('a plain refusal is no newer storage', async () => {
    const { url } = await serve(401, {})
    const error = (await readServiceState(url, undefined).catch((caught: unknown) => caught)) as ServiceAnswerError
    expect(error.message).toBe('HTTP 401')
    expect(error.storageNewer).toBe(false)
  })
})

describe('recoveryOf', () => {
  it('names the command that brings the newer version back: a package, or a checkout', () => {
    expect(recoveryOf({ version: '0.4.1', tag: 'v0.4.1' }, '0.4.0', true)).toBe(
      '0.4.0 cannot read the stored state 0.4.1 already moved on; bring 0.4.1 back from a terminal: even-keel update 0.4.1',
    )
    expect(recoveryOf({ version: '0.4.1', tag: 'v0.4.1' }, '0.4.0', false)).toBe(
      '0.4.0 cannot read the stored state 0.4.1 already moved on; bring 0.4.1 back: git checkout v0.4.1, npm ci, npm run build, then start the service',
    )
  })
})
