import { expect, it } from 'vitest'
import { pageOriginOf } from './page-origin.js'

it("picks the page's address for a machine: HTTPS before http, a name before an IP, of equals the last day's (BTN-2377)", () => {
  const known = (...origins: [origin: string, day: string][]) => origins.map(([origin, day]) => ({ origin, seenAt: `2026-11-${day}:00.000Z` }))
  const listen = { host: '0.0.0.0', port: 4747 }
  const hosts = new Set(['localhost', 'hub.example.ts.net', 'box.example.com', '192.0.2.10', '2001:db8::1'])
  const all = known(['http://192.0.2.10:4747', '25T10:00'], ['http://box.example.com:4747', '24T10:00'], ['https://192.0.2.10', '24T10:00'], ['https://hub.example.ts.net:8443', '01T10:00'])
  expect(pageOriginOf(all, hosts, listen)).toBe('https://hub.example.ts.net:8443')
  expect(pageOriginOf(all.slice(0, 2), hosts, listen)).toBe('http://box.example.com:4747')
  expect(pageOriginOf(known(['https://box.example.com', '24T23:00'], ['https://hub.example.ts.net', '25T01:00']), hosts, listen)).toBe('https://hub.example.ts.net')
  // Two devices by turns on one day change nothing.
  for (const [a, b] of [['25T10:00', '25T11:00'], ['25T11:00', '25T10:00']] as const) {
    expect(pageOriginOf(known(['https://hub.example.ts.net', a], ['https://box.example.com', b]), hosts, listen)).toBe('https://box.example.com')
  }
  expect(pageOriginOf(known(['http://[2001:db8::1]:4747', '25T10:00']), hosts, listen)).toBe('http://[2001:db8::1]:4747')
  // A name taken out of "Other names of the page" opens nothing any more.
  expect(pageOriginOf(known(['https://old.example.com', '25T10:00']), hosts, listen)).toBeNull()
})

it('goes by the address the service listens on when no device came by an outside one, and never by loopback', () => {
  expect(pageOriginOf([], new Set(), { host: '192.0.2.10', port: 5000 })).toBe('http://192.0.2.10:5000')
  for (const host of ['127.0.0.1', '0.0.0.0', '::', 'localhost']) expect(pageOriginOf([], new Set(), { host, port: 4747 }), host).toBeNull()
})
