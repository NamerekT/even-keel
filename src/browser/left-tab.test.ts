import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { bridgedBrowser, type BridgedBrowser } from './bridge.fixture.js'
import { ALL_FREE, site, testEngine, type Site } from './engine.fixture.js'
import { Browsers, type BrowsersDeps, type Caller } from './host.js'
import { stepsOf } from './steps.js'

const engine = testEngine()
const ONE: Caller = { project: 'p1', task: 'ABC-1' }

describe.skipIf(engine === undefined)('a tab that goes from the machine to the desktop app', { timeout: 30_000 }, () => {
  let local: Site
  let other: Site
  let dir: string
  let real: BridgedBrowser
  let machine: Browsers
  let app: Browsers
  let shown: Set<string>
  const log: string[] = []

  beforeAll(async () => {
    const pages = {
      '/in': (_req: unknown, res: import('node:http').ServerResponse) => res.writeHead(200, { 'content-type': 'text/html', 'set-cookie': ['kept=1; Max-Age=86400; HttpOnly', 'session=1'] }).end("<script>localStorage.setItem('token', 'hunter2')</script><h1>Signed in</h1>"),
      '/who': (req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) =>
        res.writeHead(200, { 'content-type': 'text/html' }).end(`<p>cookies: ${(req.headers.cookie ?? 'none').split('; ').sort().join(', ')}</p><p id="t"></p><button onclick="localStorage.clear()">Forget</button><script>t.textContent = 'token: ' + localStorage.getItem('token')</script>`),
      '/own': (_req: unknown, res: import('node:http').ServerResponse) => res.writeHead(200, { 'content-type': 'text/html', 'set-cookie': 'mine=1' }).end('<h1>Mine</h1>'),
    }
    local = await site(pages)
    other = await site(pages)
    dir = mkdtempSync(join(tmpdir(), 'even-keel-left-tab-'))
    shown = new Set()
    const deps = (name: string, more: Partial<BrowsersDeps>): BrowsersDeps => ({
      ...ALL_FREE,
      dir: join(dir, name),
      env: () => process.env,
      live: () => new Set(['ABC-1']),
      log: (line) => log.push(line),
      onChange: () => {},
      engine: { ready: async () => engine!, want: () => {}, problem: () => undefined, installed: () => engine, close: async () => {} },
      ...more,
    })
    mkdirSync(join(dir, 'work'))
    machine = new Browsers(deps('machine', { folder: () => join(dir, 'work'), shownElsewhere: () => shown }))
    real = await bridgedBrowser(engine!)
    const context = async (_project: string, artifactsDir: string) => (await chromium.connectOverCDP(real.bridge, { noDefaults: true, artifactsDir })).contexts()[0]!
    const none = async () => Promise.reject(new Error('the app launches no browser'))
    app = new Browsers(deps('app', { context, engine: { ready: none, want: () => {}, problem: () => undefined, installed: () => 'app', close: async () => {} } }))
  })
  afterAll(async () => {
    await app?.close()
    await machine?.close()
    await real?.close()
    await local.close()
    await other.close()
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  })
  const move = async (name: string) => {
    const left = await machine.leave({ ...ONE, name })
    await app.openFor({ ...ONE, name }, left.url, { left })
    return left
  }
  const seen = (name: string, text: string) => vi.waitFor(async () => expect(await app.look(ONE, name, {})).toContain(text), 5_000)

  it('takes the sign-in of its own site alone, and closes on the machine', async () => {
    await machine.open(ONE, 'other', `${other.origin.replace('127.0.0.1', 'localhost')}/in`)
    await machine.open(ONE, 'main', `${local.origin}/in`)
    await machine.open(ONE, 'main', `${local.origin}/who`)
    const left = await move('main')
    expect(left.cookies.map(({ name }) => name).sort()).toEqual(['kept', 'session'])
    expect(await machine.has(ONE, 'main')).toBe(false)
    expect(await app.has(ONE, 'main')).toBe(true)
    await seen('main', 'cookies: kept=1, session=1')
    await seen('main', 'token: hunter2')
    // Signed out in the app, it stays so.
    await app.act(ONE, 'main', stepsOf([{ do: 'click', on: 'text=Forget' }, { do: 'reload' }]))
    await seen('main', 'token: null')
    await app.open(ONE, 'other', `${other.origin.replace('127.0.0.1', 'localhost')}/who`)
    await seen('other', 'cookies: none')
    expect(log.join('\n')).not.toContain('hunter2')
  })

  it('leaves the sign-in the app has of its own', async () => {
    const at = other.origin.replace('127.0.0.1', 'signed.localhost')
    await app.open(ONE, 'mine', `${at}/own`)
    await machine.open(ONE, 'third', `${at}/in`)
    await machine.open(ONE, 'third', `${at}/who`)
    await move('third')
    await seen('third', 'cookies: mine=1')
    await seen('third', 'token: null')
  })

  it('ends the call at work in the tab, and tells a person of one that is gone', async () => {
    await machine.open(ONE, 'busy', `${local.origin}/who`)
    const call = machine.act(ONE, 'busy', stepsOf([{ do: 'wait', text: 'never', ms: 20_000 }])).then(({ failed }) => failed, () => true)
    await new Promise((resolve) => setTimeout(resolve, 200))
    await machine.leave({ ...ONE, name: 'busy' })
    expect(await call).toBe(true)
    await expect(machine.leave({ ...ONE, name: 'busy' })).rejects.toMatchObject({ notice: { code: 'browser.noTab' } })
  })

  it('serves the page files of a session whose tab stands in the app', async () => {
    writeFileSync(join(dir, 'work', 'page.html'), '<h1>File</h1>')
    const address = await machine.fileAddress(ONE, 'page.html')
    shown.add('p1/ABC-1')
    await machine.closeTab(ONE, 'other').catch(() => {})
    await machine.sweep()
    await app.open(ONE, 'file', address)
    await seen('file', 'File')
    shown.clear()
    await machine.sweep()
    await expect(app.open(ONE, 'file', address)).rejects.toThrow('did not open: it answered 404 with an empty page')
  })

  it('films a movement there', async () => {
    await app.open(ONE, 'main', `${local.origin}/who`)
    expect((await app.motion(ONE, 'main', { start: undefined, again: undefined, on: undefined, ms: 100 })).picture!.length).toBeGreaterThan(500)
  })
})
