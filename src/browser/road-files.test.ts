import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { toolReply, type AppAnswer, type AppAsk } from './app-call.js'
import { ALL_FREE } from './engine.fixture.js'
import { Browsers } from './host.js'
import { BrowserRoad } from './road.js'

const SCOPE = { project: 'p1', task: 'ABC-1' }

/** The folder of an address given to the app, while no tab is known to stand at it. */
describe('a page file on its way to the desktop app (BTN-2635)', () => {
  let dir: string
  let machine: Browsers
  let road: BrowserRoad
  let live: Set<string>
  /** What the app does with the address before it answers, and the names of its tabs after. */
  let tabs: string[]
  let given: string
  let loaded: number

  /** As the browser asks: by loopback, with the site's name in Host. */
  const status = (address: string) =>
    new Promise<number>((resolve, reject) => {
      const { host, port, pathname } = new URL(address)
      const sent = request({ host: '127.0.0.1', port, path: pathname, headers: { host } }, (response) => {
        response.resume().on('end', () => resolve(response.statusCode!))
      })
      sent.once('error', reject).end()
    })

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'even-keel-road-files-'))
    writeFileSync(join(dir, 'page.html'), '<h1>File</h1>')
    live = new Set(['ABC-1'])
    tabs = ['main']
    given = ''
    loaded = 0
    const none = async () => Promise.reject(new Error('this test starts no browser'))
    machine = new Browsers({
      ...ALL_FREE,
      dir: join(dir, 'state'),
      env: () => process.env,
      folder: () => dir,
      live: () => live,
      log: () => {},
      onChange: () => {},
      engine: { ready: none, want: () => {}, problem: () => undefined, installed: () => undefined, close: async () => {} },
      shownElsewhere: () => road.callers(),
      openingElsewhere: () => road.opening(),
    })
    const app = async (ask: AppAsk | { left: { url: string } }): Promise<AppAnswer> => {
      given = 'left' in ask ? ask.left.url : (ask.message.params as { arguments: { url: string } }).arguments.url
      await machine.sweep()
      loaded = await status(given)
      return { at: 'app', reply: toolReply(1, 'the page'), tabs, files: [] }
    }
    road = new BrowserRoad({
      local: { handle: async () => null },
      app: (ask) => app(ask as AppAsk),
      leave: async () => ({ url: '', cookies: [], storage: {} }),
      openFor: async ({ name }) => name,
      folder: () => dir,
      fileAddress: (caller, file) => machine.fileAddress(caller, file),
      personFile: (caller, file) => machine.personAddress(caller, file),
      has: async () => false,
      lost: async () => false,
      inApp: () => {},
      unshown: async () => [],
      log: () => {},
    })
  })
  afterEach(async () => {
    await machine.close()
    rmSync(dir, { recursive: true, force: true })
  })

  const agentOpens = () => road.handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'tab_open', arguments: { file: 'page.html' } } }, SCOPE)
  const personOpens = () => road.openFor({ project: 'p1', task: 'ABC-1', name: '' }, null, { app: 'a1', taken: [] }, 'page.html')

  it('is served through a sweep while the agent\'s call is at work, and stays for the tab', async () => {
    await agentOpens()
    expect(loaded).toBe(200)
    await machine.sweep()
    expect(await status(given)).toBe(200)
  })

  it('is served the same for a person, whose session may have ended', async () => {
    live.clear()
    tabs = ['tab']
    await personOpens()
    expect(loaded).toBe(200)
  })

  it('is closed once the call ended with no tab at it', async () => {
    tabs = []
    await agentOpens()
    expect(loaded).toBe(200)
    await machine.sweep()
    expect(await status(given)).toBe(404)
  })
})
