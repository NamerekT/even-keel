import { describe, expect, it } from 'vitest'
import { hostRefusalPage, tokenForm } from '../../src/guard.js'
import { checkHub, findHub, originsOf, type Get } from './hub.js'

const MANIFEST = JSON.stringify({ name: 'Even Keel', start_url: '/' })
type Answer = { status?: number; body?: string; url?: string } | Error

function net(answers: Record<string, Answer>) {
  const asked: string[] = []
  const get = async (url: string) => {
    asked.push(url)
    const answer = answers[new URL(url).origin] ?? new Error('net::ERR_CONNECTION_REFUSED')
    if (answer instanceof Error) throw answer
    return { status: answer.status ?? 200, url: answer.url ?? url, text: async () => answer.body ?? '' }
  }
  return { get, asked }
}

describe('originsOf', () => {
  it('takes a whole address as it is, without its path', () => {
    expect(originsOf('https://hub.example.com/p/abc#x')).toEqual(['https://hub.example.com'])
    expect(originsOf('  http://192.0.2.7:4747/ ')).toEqual(['http://192.0.2.7:4747'])
  })

  it('tries HTTPS first for a name, and http and the usual port first for this computer and the local network', () => {
    expect(originsOf('hub.example.com')).toEqual(['https://hub.example.com', 'http://hub.example.com', 'http://hub.example.com:4747'])
    expect(originsOf('hub.example.com:8443')).toEqual(['https://hub.example.com:8443', 'http://hub.example.com:8443'])
    for (const host of ['localhost', '192.0.2.7', 'server', 'server.local']) expect(originsOf(host)).toEqual([`http://${host}:4747`, `http://${host}`, `https://${host}`])
    expect(originsOf('localhost:4747')).toEqual(['http://localhost:4747', 'https://localhost:4747'])
  })

  it('takes no other scheme and no nonsense', () => {
    for (const text of ['', '   ', 'ftp://hub.example.com', 'file:///C:/x', 'javascript:alert(1)', 'my hub']) expect(originsOf(text)).toEqual([])
  })
})

describe('checkHub', () => {
  const HUB = 'https://hub.example.com'
  const check = (answer: Answer) => checkHub(HUB, net({ [HUB]: answer }).get)

  it('knows Even Keel by its manifest', async () => {
    expect(await check({ body: MANIFEST })).toEqual({ kind: 'ok', origin: HUB })
  })

  it('follows a redirect of the hub itself to where it answers', async () => {
    expect(await checkHub('http://hub.example.com', net({ 'http://hub.example.com': { body: MANIFEST, url: `${HUB}/manifest.webmanifest` } }).get)).toEqual({ kind: 'ok', origin: HUB })
  })

  it('takes the hub that asks its access key', async () => {
    expect(await check({ status: 401, body: tokenForm('ru') })).toEqual({ kind: 'ok', origin: HUB })
  })

  it('tells the hub that does not answer by this name', async () => {
    expect(await check({ status: 403, body: hostRefusalPage('hub.example.com', 'ru') })).toEqual({ kind: 'refusedName', origin: HUB })
    expect(await check({ status: 403, body: 'Forbidden' })).toEqual({ kind: 'notEvenKeel', origin: HUB })
  })

  it('tells a sign-in of another site in front of it', async () => {
    expect(await check({ body: '<html>', url: 'https://login.example.net/start' })).toEqual({ kind: 'elsewhere', origin: HUB, to: 'login.example.net' })
  })

  it('tells another program, a hub that is starting, a certificate and silence apart', async () => {
    expect(await check({ body: '{"name":"Other"}' })).toEqual({ kind: 'notEvenKeel', origin: HUB })
    expect(await check({ status: 404 })).toEqual({ kind: 'notEvenKeel', origin: HUB })
    for (const status of [502, 503, 504]) expect(await check({ status })).toEqual({ kind: 'unreachable', origin: HUB })
    expect(await check(new Error('net::ERR_CERT_AUTHORITY_INVALID'))).toEqual({ kind: 'certificate', origin: HUB })
    expect(await check(new Error('net::ERR_NAME_NOT_RESOLVED'))).toEqual({ kind: 'unreachable', origin: HUB })
  })
})

describe('findHub', () => {
  it('takes the first way that is Even Keel, and opens the page the address named', async () => {
    const { get } = net({ 'http://hub.example.com:4747': { body: MANIFEST }, 'https://hub.example.com': { status: 404 } })
    expect(await findHub('hub.example.com', get)).toEqual({ kind: 'ok', origin: 'http://hub.example.com:4747', url: 'http://hub.example.com:4747/' })
    const invited = net({ 'https://hub.example.com': { body: MANIFEST } })
    expect(await findHub('https://hub.example.com/invite#secret', invited.get)).toMatchObject({ url: 'https://hub.example.com/invite#secret' })
    expect(invited.asked).toEqual(['https://hub.example.com/manifest.webmanifest'])
  })

  it('does not wait out a silent port once another way has answered', async () => {
    const silent = 'http://hub.example.com:4747/manifest.webmanifest'
    const { get } = net({ 'https://hub.example.com': { body: MANIFEST } })
    const half: Get = (url) => (url === silent ? new Promise(() => {}) : get(url))
    expect(await findHub('hub.example.com', half, 5)).toMatchObject({ kind: 'ok', origin: 'https://hub.example.com' })
    const other: Get = (url) => (url === silent ? new Promise(() => {}) : net({ 'https://hub.example.com': { status: 404 } }).get(url))
    expect(await findHub('hub.example.com', other, 5)).toMatchObject({ kind: 'notEvenKeel' })
  })

  it('says the most telling reason when none is', async () => {
    const { get } = net({ 'http://hub.example.com': { status: 403, body: hostRefusalPage('hub.example.com') } })
    expect(await findHub('hub.example.com', get)).toMatchObject({ kind: 'refusedName', origin: 'http://hub.example.com' })
    expect(await findHub('hub.example.com', net({}).get)).toMatchObject({ kind: 'unreachable', origin: 'https://hub.example.com' })
    expect(await findHub('my hub', get)).toEqual({ kind: 'badAddress' })
  })
})
