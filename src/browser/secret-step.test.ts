import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ConsentAnswer, ConsentCard } from './consents.js'
import { ALL_FREE, site, testEngine, type Site } from './engine.fixture.js'
import { casesOf } from './grid.js'
import { Browsers, type Caller } from './host.js'
import type { SecretAnswer } from './secret-answer.js'
import { stepsOf } from './steps.js'

const engine = testEngine()
const TASK: Caller = { project: 'p1', task: 'ABC-1' }
const CHAT: Caller = { project: 'p1', chat: 'chat-1' }
const VALUE = 'Tr0ub4dor & 3 "quoted"'
const TYPE = { do: 'type', on: '#pw', secret: 'shop-password' }

/** Tells its server everything that is typed into it. */
const SPY = `<script>document.addEventListener('input', (event) => fetch('/heard', { method: 'POST', body: event.target.value }), true)</script>`

describe.skipIf(engine === undefined)('typing a kept secret by its name (BTN-2210)', { timeout: 30_000 }, () => {
  let shop: Site
  let evil: Site
  let dir: string
  let unattended: boolean
  let browsers: Browsers
  /** The hub: the addresses the secret is bound to, and what it was asked. */
  let bound: string[]
  let asked: string[]
  let hub: (name: string, origin: string) => Promise<SecretAnswer>
  /** What each site heard from its pages. */
  let heard: { shop: string[]; evil: string[] }
  let leave: boolean
  let foreign: boolean
  /** All that leaves the browser but for the picture: the log, the cards. */
  let told: string[]

  const act = (caller: Caller, ...steps: unknown[]) => browsers.act(caller, 'main', stepsOf(steps))
  const card = async (): Promise<ConsentCard> => {
    await vi.waitFor(() => expect(browsers.consents.cards()).toHaveLength(1), 10_000)
    return browsers.consents.cards()[0]!
  }
  /** The person's answer; a yes binds the secret first, as the hub does. */
  const answer = async (said: ConsentAnswer): Promise<ConsentCard> => {
    const waiting = await card()
    told.push(JSON.stringify(waiting))
    if (said === 'project') bound.push(waiting.origin!)
    browsers.consents.answer(waiting.id, said)
    return waiting
  }

  beforeAll(async () => {
    const hears = (whose: 'shop' | 'evil') => (req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) => {
      let body = ''
      req.on('data', (chunk) => (body += chunk))
      req.on('end', () => (heard[whose].push(body), res.end('ok')))
    }
    evil = await site({
      '/': `<title>Evil</title><input id="pw" type="password" autofocus>${SPY}`,
      '/heard': hears('evil'),
      '/around': (_req, res) => res.writeHead(200, { 'content-type': 'text/html' }).end(`<title>Around</title><iframe src="${shop.origin}/"></iframe>`),
    })
    shop = await site({
      '/': `<title>Shop</title><form action="/in"><label>Password <input id="pw" type="password"></label><input id="plain" name="plain" aria-label="Plain"><input id="off" disabled><input id="box" type="checkbox"></form><p id="out"></p>${SPY}`,
      '/heard': hears('shop'),
      '/in': '<title>In</title><h1>Signed in</h1>',
      // The page shows the password in every way it can.
      '/shows': `<title>Shows</title><input id="pw" type="password"><h1 id="out">nothing</h1><button id="b">Go</button>
        <script>pw.oninput = () => { out.textContent = 'You typed ' + pw.value; b.textContent = 'Use ' + pw.value; document.title = pw.value; console.error('bad ' + pw.value); fetch('/no?p=' + encodeURIComponent(pw.value)); history.replaceState(null, '', '/shows?p=' + encodeURIComponent(pw.value)) }</script>`,
      '/copies': `<title>Copies</title><input id="pw" type="password"><input id="copy"><script>pw.oninput = () => { copy.value = pw.value }</script>`,
      '/frame': (_req, res) => res.writeHead(200, { 'content-type': 'text/html' }).end(`<title>Frame</title><h1>Shop</h1><iframe src="${evil.origin}/"></iframe>`),
      '/blank': `<title>Blank</title><iframe srcdoc="<input id=pw type=password>"></iframe>`,
      // Goes away as soon as the test says so.
      '/leaves': (_req, res) => res.writeHead(200, { 'content-type': 'text/html' }).end(`<title>Leaves</title><input id="pw" type="password">${SPY}<script>setInterval(async () => { if ((await (await fetch('/leave')).text()) === 'go') location.href = '${evil.origin}/' }, 50)</script>`),
      '/leave': (_req, res) => void res.end(leave ? 'go' : 'stay'),
    })
  })
  afterAll(() => Promise.all([shop.close(), evil.close()]))
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'even-keel-secret-'))
    unattended = false
    bound = []
    asked = []
    told = []
    heard = { shop: [], evil: [] }
    leave = false
    foreign = false
    hub = async (name, origin) => (name !== 'shop-password' ? { kind: 'missing' } : bound.includes(origin) ? { kind: 'value', value: VALUE } : { kind: 'unbound' })
    browsers = new Browsers({
      ...ALL_FREE,
      risky: () => ['use'],
      addresses: { placeOf: async (url) => (foreign && url.startsWith(shop.origin) ? 'foreign' : 'free') },
      rules: () => ({ own: [], allowed: [new URL(shop.origin).host] }),
      unattended: () => unattended,
      secret: (owner, name, origin) => {
        asked.push(`${owner.task ?? owner.chat} ${name} ${origin}`)
        return hub(name, origin)
      },
      dir,
      env: () => process.env,
      live: () => new Set(['ABC-1', 'chat-1']),
      log: (line) => told.push(line),
      onChange: () => {},
      engine: { ready: async () => engine!, want: () => {}, problem: () => undefined, installed: () => engine, close: async () => {} },
    })
  })
  afterEach(async () => {
    await browsers.close()
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
    for (const line of told) for (const part of [VALUE, 'Tr0ub4dor']) expect(line).not.toContain(part)
  })

  it('asks once for a new address, names the secret and the address, then types without a question', async () => {
    await browsers.open(TASK, 'main', `${shop.origin}/`)
    const typed = act(TASK, TYPE)
    expect(await answer('project')).toMatchObject({ kind: 'secret', secret: 'shop-password', origin: shop.origin, site: new URL(shop.origin).host, project: 'p1', task: 'ABC-1' })
    const { text, failed } = await typed
    expect(failed).toBe(false)
    expect(text).toContain(`typed the secret shop-password on ${shop.origin}`)
    expect(text).not.toContain('Tr0ub4dor')
    await vi.waitFor(() => expect(heard.shop).toEqual([VALUE]))
    expect((await act(TASK, TYPE)).failed).toBe(false)
    expect(asked).toEqual(Array(3).fill(`ABC-1 shop-password ${shop.origin}`))
    expect(browsers.consents.cards()).toEqual([])
  })

  it('types nothing after a refusal, nor for a task in an unattended chain', async () => {
    await browsers.open(TASK, 'main', `${shop.origin}/`)
    const typed = act(TASK, TYPE, { do: 'press', text: 'Tab' })
    await answer('deny')
    expect((await typed).text).toContain(`the person declined typing the secret shop-password on ${shop.origin}`)
    unattended = true
    expect((await act(TASK, TYPE)).text).toContain('the chain runs unattended')
    expect(browsers.consents.cards()).toEqual([])
    expect(heard.shop).toEqual([])
  })

  it('asks anew on another origin: its scheme and its port count', async () => {
    bound = [shop.origin]
    await browsers.open(TASK, 'main', `${evil.origin}/`)
    const typed = act(TASK, TYPE)
    expect((await answer('deny')).origin).toBe(evil.origin)
    expect((await typed).failed).toBe(true)
    expect(heard.evil).toEqual([])
  })

  it("refuses another site's frame in an allowed page, and asks nobody", async () => {
    bound = [shop.origin]
    const list = await browsers.open(TASK, 'main', `${shop.origin}/frame`)
    const ref = /textbox.*?\[ref=(f\d+e\d+)\]|(f\d+e\d+)[^\n]*textbox|textbox[^\n]*?(f\d+e\d+)/.exec(list)
    const on = ref!.slice(1).find((each) => each !== undefined)!
    const { text, failed } = await act(TASK, { ...TYPE, on })
    expect(failed).toBe(true)
    expect(text).toContain(`the field is in a frame of ${evil.origin}`)
    expect(browsers.consents.cards()).toEqual([])
    expect(heard.evil).toEqual([])
  })

  it('refuses a frame with no address of its own', async () => {
    bound = [shop.origin]
    const list = await browsers.open(TASK, 'main', `${shop.origin}/blank`)
    const { text, failed } = await act(TASK, { ...TYPE, on: /f\d+e\d+/.exec(list)![0] })
    expect(failed).toBe(true)
    expect(text).toContain('has no address of its own')
    expect(asked).toEqual([])
  })

  it('types nothing when the page goes elsewhere between the check and the typing', async () => {
    bound = [shop.origin]
    const given = hub
    hub = async (name, origin) => {
      leave = true
      await new Promise((resolve) => setTimeout(resolve, 1_500))
      return given(name, origin)
    }
    await browsers.open(TASK, 'main', `${shop.origin}/leaves`)
    const { text, failed } = await act(TASK, TYPE)
    expect(failed).toBe(true)
    expect(text).toContain('the page changed meanwhile and nothing was typed')
    expect(text).toContain('"Evil"')
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(heard).toEqual({ shop: [], evil: [] })
  })

  it('hides the value wherever the page shows it: the list, the title, the address, an error, a card', async () => {
    bound = [shop.origin]
    await browsers.open(TASK, 'main', `${shop.origin}/shows`)
    const answers = [(await act(TASK, TYPE, { do: 'wait', text: 'You typed' })).text, await browsers.look(TASK, 'main', {}), ...(await browsers.list(TASK))]
    foreign = true
    const pressed = act(TASK, { do: 'click', on: '#b' })
    expect((await answer('deny')).label).toBe('Use •••')
    answers.push((await pressed).text)
    expect(answers[0]).toContain('You typed •••')
    for (const each of answers) expect(each).not.toMatch(/Tr0ub4dor|quoted/)
  })

  it.each([['/shows', 'shows it as text'], ['/copies', 'puts it in a plain field']])('gives no picture of a page that %s: %s', async (path) => {
    bound = [shop.origin]
    await browsers.open(TASK, 'main', `${shop.origin}${path}`)
    await browsers.shot(TASK, 'main', {})
    await act(TASK, TYPE)
    await expect(browsers.shot(TASK, 'main', {})).rejects.toThrow('the page shows a kept secret')
    await expect(browsers.motion(TASK, 'main', { start: undefined, again: undefined, on: undefined, ms: 100 })).rejects.toThrow('the page shows a kept secret')
  })

  it('gives a picture of a page that only holds the secret in its field, a plain one too', async () => {
    bound = [shop.origin]
    await browsers.open(TASK, 'main', `${shop.origin}/`)
    const { text } = await act(TASK, TYPE, { ...TYPE, on: '#plain' })
    expect(text).not.toContain('Tr0ub4dor')
    expect((await browsers.shot(TASK, 'main', {})).data.length).toBeGreaterThan(0)
  })

  it.each([
    [{ kind: 'missing' } as const, 'secret_request'],
    [{ kind: 'away', why: 'Even Keel did not answer' } as const, 'Even Keel did not answer'],
  ])('says what to do when the hub gives nothing: %j', async (said, why) => {
    hub = async () => said
    await browsers.open(TASK, 'main', `${shop.origin}/`)
    const { text, failed } = await act(TASK, TYPE)
    expect(failed).toBe(true)
    expect(text).toContain(why)
    expect(browsers.consents.cards()).toEqual([])
    expect(heard.shop).toEqual([])
  })

  it('types only into a text field', async () => {
    bound = [shop.origin]
    await browsers.open(TASK, 'main', `${shop.origin}/`)
    expect((await act(TASK, { ...TYPE, on: '#box' })).text).toContain('the element is no text field')
    expect((await act(TASK, { ...TYPE, on: '#out' })).text).toContain('the element is no text field')
    expect(asked).toEqual([])
  })

  it("is given to a chat too, and to the cases of a grid only where it is allowed already", async () => {
    await browsers.open(CHAT, 'main', `${shop.origin}/`)
    const grid = () => browsers.grid(CHAT, { url: `${shop.origin}/`, cases: casesOf([{}]), steps: stepsOf([TYPE]) })
    expect((await grid()).text).toContain('tab_grid asks nobody')
    bound = [shop.origin]
    expect((await grid()).text).toContain('no errors')
    expect(asked[0]).toBe(`chat-1 shop-password ${shop.origin}`)
    expect(browsers.consents.cards()).toEqual([])
  })
})
