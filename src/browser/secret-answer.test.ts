import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { askSecret } from './secret-answer.js'

const ORIGIN = 'https://shop.example.com'
const VALUE = 'v4lue-of-the-shop'

describe("a tab's question to the hub about a kept secret (BTN-2210)", () => {
  let server: Server | undefined
  let got: Array<{ url: string | undefined; body: unknown }>

  const hub = async (answer: (res: ServerResponse) => void): Promise<string> => {
    got = []
    server = createServer((req: IncomingMessage, res) => {
      let body = ''
      req.on('data', (chunk) => (body += chunk))
      req.on('end', () => {
        got.push({ url: req.url, body: JSON.parse(body) })
        answer(res)
      })
    })
    await new Promise<void>((done) => server!.listen(0, '127.0.0.1', done))
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}/`
  }
  const says = (status: number, body: unknown) => (res: ServerResponse) => void res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))

  afterEach(async () => {
    server?.closeAllConnections()
    await new Promise<void>((done) => (server === undefined ? done() : server.close(() => done())))
    server = undefined
  })

  it('names the secret and the address, and takes the value checked for that address', async () => {
    const base = await hub(says(200, { value: VALUE, origin: ORIGIN }))
    expect(await askSecret(base, 'key', 'shop', ORIGIN)).toEqual({ kind: 'value', value: VALUE })
    expect(got).toEqual([{ url: '/api/secrets/use', body: { key: 'key', name: 'shop', origin: ORIGIN } }])
  })

  it('tells a secret nobody allowed here from one that is not there', async () => {
    expect(await askSecret(await hub(says(409, { error: 'x' })), 'key', 'shop', ORIGIN)).toEqual({ kind: 'unbound' })
    server!.close()
    expect(await askSecret(await hub(says(404, { error: 'x' })), 'key', 'shop', ORIGIN)).toEqual({ kind: 'missing' })
  })

  it.each([
    ['a hub that does not check the address', says(200, { value: VALUE })],
    ['a value for another address', says(200, { value: VALUE, origin: 'https://evil.example.com' })],
    ['an error with the value in it', says(503, { error: VALUE })],
    ['an answer that is no JSON', (res: ServerResponse) => void res.end(VALUE)],
    ['a redirect', (res: ServerResponse) => void res.writeHead(307, { location: 'http://127.0.0.1:9/' }).end()],
    ['no answer', () => undefined],
  ])('takes nothing from %s, and repeats nothing of it', async (_case, answer) => {
    const said = await askSecret(await hub(answer), 'key', 'shop', ORIGIN, 300)
    expect(said.kind).toBe('away')
    expect(JSON.stringify(said)).not.toContain(VALUE)
  })

  it('asks nobody without a launch key, and says so of a hub that is off', async () => {
    const base = await hub(says(200, { value: VALUE, origin: ORIGIN }))
    expect((await askSecret(base, undefined, 'shop', ORIGIN)).kind).toBe('away')
    expect(got).toEqual([])
    expect((await askSecret('http://127.0.0.1:1', 'key', 'shop', ORIGIN)).kind).toBe('away')
  })
})
