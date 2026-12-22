import { hostname, networkInterfaces } from 'node:os'
import { describe, expect, it } from 'vitest'
import { Addresses } from './addresses.js'
import { covers, siteEntry, siteOf } from './sites.js'

const NAMES: Record<string, string[]> = {
  'pc.example.net': ['192.0.2.7'],
  'hub.example.net': ['192.0.2.7'],
  'loop.example.com': ['127.0.0.1'],
  'meta.example.com': ['169.254.169.254'],
}
const addresses = new Addresses({ ports: () => [4747, 4748], urls: () => ['https://hub.example.net', 'http://192.0.2.9:4749'], resolve: async (host) => NAMES[host] ?? [] })
const rules = { own: ['staging.example.com', 'example.org:8443'], allowed: ['docs.example.com'] }
const lan = Object.values(networkInterfaces()).flatMap((each) => each ?? []).find((each) => each.family === 'IPv4' && !each.internal)?.address

describe('placeOf', () => {
  it.each([
    ['http://localhost:3000/a', 'free'],
    ['http://127.0.0.1:3000', 'free'],
    ['http://app.localhost:3000', 'free'],
    ['http://[::1]:3000', 'free'],
    ['about:blank', 'free'],
    ['https://staging.example.com/x', 'free'],
    ['https://www.staging.example.com', 'free'],
    ['https://a.staging.example.com', 'free'],
    ['https://example.org:8443', 'free'],
    ['https://example.org', 'foreign'],
    ['https://notstaging.example.com', 'foreign'],
    ['https://docs.example.com', 'foreign'],
    ['http://loop.example.com:3000', 'foreign'],
    // Even Keel under the names of this machine.
    ['http://localhost:4747', 'closed'],
    ['http://127.0.0.1:4748/tasks', 'closed'],
    ['http://127.1:4747', 'closed'],
    ['http://2130706433:4747', 'closed'],
    ['http://0.0.0.0:4747', 'closed'],
    ['http://[::1]:4747', 'closed'],
    ['http://[::ffff:127.0.0.1]:4747', 'closed'],
    ['http://x.localhost.:4747', 'closed'],
    [`http://${hostname()}:4747`, 'closed'],
    ['http://loop.example.com:4747', 'closed'],
    // The hub elsewhere, by its name and by another one of the same machine.
    ['https://hub.example.net/settings', 'closed'],
    ['https://pc.example.net', 'closed'],
    ['http://pc.example.net:3000', 'foreign'],
    ['http://192.0.2.9:4749', 'closed'],
    // The metadata of a cloud.
    ['http://169.254.169.254/latest', 'closed'],
    ['http://metadata.google.internal', 'closed'],
    ['http://[fd00:ec2::254]/', 'closed'],
    ['http://meta.example.com:81', 'closed'],
    ['file:///etc/passwd', 'closed'],
  ])('%s is %s', async (url, place) => expect(await addresses.placeOf(url, rules)).toBe(place))

  it.skipIf(lan === undefined)("Even Keel by this machine's own network address", async () => {
    expect(await addresses.placeOf(`http://${lan}:4747`, rules)).toBe('closed')
    expect(await addresses.placeOf(`http://${lan}:3000`, rules)).toBe('foreign')
  })

  it('is closed whatever the project calls its own', async () => {
    expect(await addresses.placeOf('http://127.0.0.1:4747', { own: ['127.0.0.1:4747'], allowed: [] })).toBe('closed')
  })
})

describe('sites', () => {
  it.each([
    ['https://www.Example.com/a?b', 'example.com'],
    ['http://example.com:8080', 'example.com:8080'],
    ['https://example.com:443/', 'example.com'],
  ])('siteOf %s', (url, site) => expect(siteOf(url)).toBe(site))

  it.each([
    [' Example.com ', 'example.com'],
    ['https://www.example.com/path', 'example.com'],
    ['localhost:3000', 'localhost:3000'],
    ['', undefined],
    ['two words', undefined],
    ['ftp://example.com', undefined],
    ['*.example.com', undefined],
  ])('siteEntry %j', (text, site) => expect(siteEntry(text)).toBe(site))

  it('covers what is under the site', () => {
    expect(covers(['example.com'], 'https://a.example.com/')).toBe(true)
    expect(covers(['example.com'], 'https://badexample.com/')).toBe(false)
    expect(covers(['example.com'], 'https://example.com:8080/')).toBe(false)
  })
})
