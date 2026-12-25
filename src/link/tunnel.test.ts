import { createServer, request } from 'node:http'
import type { Server } from 'node:https'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { Addresses } from '../browser/addresses.js'
import { serveLocal } from '../browser/local-door.js'
import { LocalProxy } from '../browser/local-proxy.js'
import { createCertificate } from './cert.js'
import { HubEnd } from './hub.js'
import { createHubServer } from './hub-server.js'
import { MemoryHubStore } from './link.fixture.js'
import { httpsTransport, joinHub } from './machine-transport.js'
import { API_VERSION, parseToken, type ConnectionToken, type MachineAbout } from './protocol.js'
import { httpsTunnels, TunnelDoor } from './tunnel.js'

const ABOUT: MachineAbout = {
  host: 'example-laptop', os: 'linux 6.8.0', evenKeel: '0.4.0', node: '24.11.0', git: '2.47.0', agents: {}, gitUser: false, root: null,
}

describe('a tunnel of a machine to its hub', () => {
  const door = new TunnelDoor(500)
  let server: Server
  let hub: HubEnd
  let token: ConnectionToken
  let link: { close(): void }

  beforeAll(async () => {
    const certificate = await createCertificate()
    hub = new HubEnd({ store: new MemoryHubStore(), log: () => {}, handlers: { event: () => {}, snapshot: () => {}, offline: (machine) => door.drop(machine) } })
    server = createHubServer({ hub, certificate, log: () => {}, tunnels: door })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const invite = await hub.invite('example-laptop', `https://127.0.0.1:${(server.address() as AddressInfo).port}`, certificate.fingerprint)
    token = (await joinHub(parseToken(invite.line)!, ABOUT)) as ConnectionToken
    await new Promise<void>((resolve) => {
      link = httpsTransport(token, { log: () => {} }).open({ api: API_VERSION, host: 'example-laptop', lastCommand: 0 }, { opened: () => {}, bytes: () => {}, frame: () => resolve(), closed: () => {} })
    })
  })
  afterAll(async () => {
    link.close()
    hub.stop()
    door.close()
    server.closeAllConnections()
    await new Promise((resolve) => server.close(resolve))
  })

  it('leads to a site of the machine and ends with the machine', async () => {
    const site = createServer((asked, answer) => answer.end(`${asked.url} ${'x'.repeat(200_000)}`))
    await new Promise<void>((resolve) => site.listen(0, '127.0.0.1', resolve))
    const tunnel = await door.to(token.machine, async (channel) => serveLocal(await httpsTunnels(token)(channel), new Addresses({ ports: () => [], urls: () => [] })))
    const proxy = new LocalProxy(async () => tunnel)
    proxy.asks(new URL('http://localhost/'), 'machine')
    try {
      const port = await proxy.port()
      const auth = `Basic ${Buffer.from(`${proxy.user}:${proxy.password}`).toString('base64')}`
      const text = await new Promise<string>((resolve, reject) =>
        request({ host: '127.0.0.1', port, path: `http://localhost:${(site.address() as AddressInfo).port}/page`, headers: { 'proxy-authorization': auth } }, (response) => {
          let read = ''
          response.setEncoding('utf8').on('data', (chunk: string) => (read += chunk)).on('end', () => resolve(read))
        }).on('error', reject).end(),
      )
      expect(text).toBe(`/page ${'x'.repeat(200_000)}`)
      door.drop('another machine')
      expect(tunnel.destroyed).toBe(false)
      door.drop(token.machine)
      await vi.waitFor(() => expect(tunnel.destroyed).toBe(true))
    } finally {
      await proxy.close()
      site.closeAllConnections()
      site.close()
    }
  })

  it('takes none the hub did not ask for, none of another machine, and none for good', async () => {
    await expect(httpsTunnels(token)('made-up')).rejects.toThrow('409')
    await expect(door.to('another machine', async (channel) => void (await httpsTunnels(token)(channel)))).rejects.toThrow('409')
    await expect(door.to(token.machine, async (channel) => void (await httpsTunnels({ ...token, secret: 'made-up' })(channel)))).rejects.toThrow('409')
    await expect(door.to(token.machine, async () => {})).rejects.toThrow('no tunnel in 500 ms')
  })
})
