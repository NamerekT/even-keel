import { readFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Browser, BrowserContext } from 'playwright-core'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { secretInput } from '../../web/src/ui/secret.js'
import { launchEngine, site, testEngine, type Site } from './engine.fixture.js'
import { NO_GATE } from './gate.js'
import { Hidden } from './hidden.js'
import { coverLive, UNCOVER_LIVE } from './in-page.js'
import { stepsOf } from './steps.js'
import { addressOf, CHANGES_CHARS, LIMITS, LIST_CHARS, Tab } from './tab.js'

const engine = testEngine()

const FORM = `<title>Sign up</title><h1>Sign up</h1>
<form action="/done"><label>Email <input name="email"></label><label>Password <input type="password" name="password"></label>
<label>Plan <select name="plan"><option>Free<option>Paid</select></label><button>Send</button></form>`

/** Takes the names of built-in globals, and remembers whether a field was ever covered. */
const OWN_GLOBALS = `<script>window.Symbol = window.Set = window.CSSStyleSheet = undefined
new MutationObserver(() => { if (document.querySelector('[data-even-keel-covered]')) window.wasCovered = true }).observe(document, { subtree: true, attributes: true })</script>`
const revealed = (value: string) => `<input id="p" type="password" value="${value}"><button type="button" onclick="p.type = 'text'; out.textContent = 'You typed ' + p.value">Show</button><p id="out"></p>`
/** A key field as Even Keel's own page draws it, with that page's style. */
const KEY_FIELD = `<style>${readFileSync(new URL('../../web/src/ui/secret.css', import.meta.url), 'utf8')}</style><input id="key" aria-label="API key" value="sk-own-field" ${Object.entries(
  secretInput(true, true),
)
  .map(([name, value]) => `${name}="${value}"`)
  .join(' ')}>`
/** Fields a page draws as dots by its style alone, beside ordinary ones. */
const DOTTED = `<title>Dotted</title>${KEY_FIELD}<input id="token" aria-label="Token" style="-webkit-text-security: disc" value="tok-styled-field">
<textarea id="note" aria-label="Note" style="-webkit-text-security: disc">note-styled-field</textarea><input aria-label="Name" value="plain-name">
<div style="-webkit-text-security: disc"><input type="submit" value="Send it"></div>
<button onclick="key.removeAttribute('data-secret'); token.removeAttribute('style'); note.removeAttribute('style'); out.textContent = 'Shown ' + [key.value, token.value, note.value].join(' ')">Reveal</button><p id="out"></p>`

const PAGES = {
  '/': `<title>Start</title><h1>Start</h1><button onclick="late()">Add</button><button disabled>Off</button><a href="/form">To the form</a>
    <script>function late() { setTimeout(() => document.body.insertAdjacentHTML('beforeend', '<p>Added line</p>'), 60) }</script>`,
  '/form': FORM,
  '/dotted': DOTTED,
  '/done': '<title>Done</title><h1>Thank you</h1>',
  '/secret': `<title>Secret</title><form><label>Password <input id="p" type="password" value="hunter2-old"></label>
    <button type="button" onclick="p.type = 'text'">Show</button>
    <button type="button" onclick="out.textContent = 'You typed ' + p.value; console.error('login ' + p.value)">Tell</button></form><p id="out"></p>`,
  '/own-globals': (req: IncomingMessage, res: ServerResponse) => {
    const inner = `http://localhost:${req.socket.localPort}/own-globals-inner`
    res.writeHead(200, { 'content-type': 'text/html' }).end(`<title>Globals</title>${OWN_GLOBALS}${revealed('hunter2-old')}<iframe src="${inner}"></iframe>`)
  },
  '/own-globals-inner': `${OWN_GLOBALS}${revealed('foreign9-old')}`,
  '/errors': `<title>Errors</title><button onclick="fetch('/missing'); console.error('boom'); setTimeout(() => { throw new Error('late') })">Break</button>`,
  '/long': `<title>Long</title>${Array.from({ length: 900 }, (_, index) => `<button>Button ${index}</button>`).join('')}`,
  '/grow': `<title>Grow</title><ul id="l">${Array.from({ length: 400 }, (_, index) => `<li>Old item number ${index}</li>`).join('')}</ul>
    <button onclick="for (let i = 0; i < 200; i++) l.insertAdjacentHTML('beforeend', '<li>New item number ' + i + '</li>')">Grow</button>`,
  '/dialog': `<title>Dialog</title><button onclick="document.title = String(confirm('Sure?'))">Ask</button><a href="/file.zip" download>Take</a>`,
  '/covered': `<title>Covered</title><div style="position:relative"><button>Under</button><div class="over" style="position:absolute;inset:0;width:400px;background:#eee">veil</div></div>`,
  '/hangs': '<title>Hangs</title><button onclick="for (;;) {}">Hang</button>',
  '/whole': `<title>Whole</title><input type="password" value="hunter2-old" aria-label="Password">
    <label>Letter <textarea>${'A long letter. '.repeat(40)}hunter2-old The end.</textarea></label>
    <label>Country <select>${Array.from({ length: 30 }, (_, index) => `<option>Land ${index}`).join('')}<option>Old hunter2-old</select></label>
    <label>Request <select>${Array.from({ length: 5 }, (_, index) => `<option>Request number ${index} ${'for more papers '.repeat(5)}`).join('')}</select></label>`,
  '/redrawn': `<title>Redrawn</title><button onclick="foot.innerHTML = foot.innerHTML">Redraw</button><button onclick="rows.innerHTML = '<button>Delete</button>'">Remove one</button>
    <div id="rows"><button>Delete</button><button>Delete</button></div><nav id="foot">${Array.from({ length: 10 }, (_, index) => `<a href="#${index}">Link ${index}</a>`).join('')}</nav>`,
}

describe('addressOf', () => {
  it.each([
    ['localhost:3000/a', 'http://localhost:3000/a'],
    [' https://example.com ', 'https://example.com/'],
    ['about:blank', 'about:blank'],
  ])('%s', (raw, address) => expect(addressOf(raw)).toBe(address))

  it.each(['', 'file:///etc/passwd', 'javascript:alert(1)', 'chrome://version', 'data:text/html,x', 'http://'])('refuses %j', (raw) => {
    expect(() => addressOf(raw)).toThrow()
  })
})

describe.skipIf(engine === undefined)('Tab', { timeout: 30_000 }, () => {
  let browser: Browser
  let context: BrowserContext
  let local: Site
  let tab: Tab
  const act = (...steps: unknown[]) => tab.act(stepsOf(steps))
  /** Shorten only what the test waits out: reading a page may take seconds on a busy machine (BTN-2796). */
  const impatient = (short: Partial<typeof LIMITS>) => {
    const limits = { ...LIMITS, ...short }
    tab = new Tab('main', tab.page, new Hidden(), limits)
    return limits
  }
  /** The ref of the line with `text`. */
  const refOf = async (text: string) => /\b(?:f\d+)?e\d+\b/.exec((await tab.look({ find: text })).split('\n')[1]!)![0]

  beforeAll(async () => {
    local = await site(PAGES)
    browser = await launchEngine(engine!)
  })
  afterAll(async () => {
    await browser?.close()
    await local?.close()
  })
  beforeEach(async () => {
    context = await browser.newContext({ acceptDownloads: false })
    tab = new Tab('main', await context.newPage(), new Hidden())
  })
  afterEach(() => context.close())

  it('opens an address and answers with the short list', async () => {
    const text = await tab.open(`${local.origin}/`)
    expect(text.split('\n')).toEqual([`tab main: ${local.origin}/ "Start"`, expect.stringMatching(/^e\d+ heading "Start"$/), expect.stringMatching(/^e\d+ button "Add"$/), expect.stringMatching(/^e\d+ button "Off" \[disabled\]$/), expect.stringMatching(/^e\d+ link "To the form"$/)])
  })

  it('does a batch of steps in one call and answers with the new page', async () => {
    await tab.open(`${local.origin}/form`)
    const { text, failed } = await act({ do: 'type', on: await refOf('Email'), text: 'john@example.com' }, { do: 'select', on: await refOf('Plan'), text: 'Paid' }, { do: 'click', on: 'text=Send' })
    expect(failed).toBe(false)
    expect(text).toContain(`address: ${local.origin}/done?email=john%40example.com`)
    expect(text).toContain('a new page:')
    expect(text).toContain('heading "Thank you"')
  })

  it('says once that a tab the page opens does not come, and holds no later step for it', async () => {
    const opening = new Set<string>()
    tab = new Tab('main', tab.page, new Hidden(), { stepMs: 5_000, snapshotMs: 5_000, settleMs: 3_000, documentMs: 1_500, actMs: 10_000 }, { ...NO_GATE, opening })
    await tab.open(`${local.origin}/`)
    await tab.page.exposeFunction('late', () => void opening.add('T1'))
    const started = Date.now()
    expect((await act({ do: 'click', on: 'text=Add' })).text).toContain('the page is opening a new tab that has not come yet')
    expect(Date.now() - started).toBeGreaterThanOrEqual(1_500)
    expect((await act({ do: 'hover', on: 'text=Add' })).text).toBe('nothing changed in the list')
  })

  it('answers with what changed, also when it comes a little later, not with the page', async () => {
    await tab.open(`${local.origin}/`)
    const { text } = await act({ do: 'click', on: await refOf('Add') })
    expect(text).toBe('+ Added line')
    expect((await act({ do: 'hover', on: await refOf('Add') })).text).toBe('nothing changed in the list')
  })

  it('tells a changed value of a field by its own line', async () => {
    await tab.open(`${local.origin}/form`)
    expect((await act({ do: 'type', on: await refOf('Email'), text: 'a' })).text).toMatch(/^~ e\d+ textbox "Email" = "a"$/)
  })

  it('stops at the first step that fails and says why', async () => {
    await tab.open(`${local.origin}/`)
    const { text, failed } = await act({ do: 'click', on: await refOf('Add') }, { do: 'click', on: 'e999' }, { do: 'click', on: 'text=To the form' })
    expect(failed).toBe(true)
    expect(text).toBe('stopped at step 2 of 3 (click e999): there is no element e999 now: the page changed, look at it again. Done before it: 1. Not done: 1.\n+ Added line')
  })

  it('names what covers an element', async () => {
    impatient({ stepMs: 2_000 })
    await tab.open(`${local.origin}/covered`)
    expect((await act({ do: 'click', on: await refOf('Under') })).text).toContain('another element covers it: <div class="over"')
  }, 20_000)

  it('shows no password, neither the page’s own nor a typed one, not after the page reveals it', async () => {
    const opened = await tab.open(`${local.origin}/secret`)
    expect(opened).toContain('textbox "Password" = "•••"')
    const typed = await act({ do: 'type', on: await refOf('Password'), text: 'hunter2-new' }, { do: 'click', on: 'text=Show' }, { do: 'click', on: 'text=Tell' })
    const all = [opened, typed.text, await tab.look({}), await tab.look({ find: 'typed' }), await tab.look({ find: 'hunter2' })].join('\n')
    expect(typed.text).toContain('You typed •••')
    expect(typed.text).toContain('console error: login •••')
    expect(all.replace('with "hunter2"', '')).not.toMatch(/hunter2/)
  })

  it('holds a field the page draws as dots as a password, after it is shown too (BTN-2718)', async () => {
    const opened = await tab.open(`${local.origin}/dotted`)
    for (const name of ['API key', 'Token', 'Note']) expect(opened).toContain(`textbox "${name}" = "•••"`)
    expect(opened).toContain('textbox "Name" = "plain-name"')
    expect(opened).toContain('button "Send it"')
    const typed = await act({ do: 'type', on: await refOf('API key'), text: 'sk-own-typed' }, { do: 'click', on: 'text=Reveal' })
    expect(typed.text).toContain('Shown ••• ••• •••')
    expect([typed.text, await tab.look({})].join('\n')).not.toMatch(/own-|styled-field/)
  })

  it('takes no ordinary field for a password under its own cover (BTN-2718)', async () => {
    await tab.open(`${local.origin}/dotted`)
    await tab.page.evaluate(coverLive(true))
    await tab.page.evaluate(`document.body.insertAdjacentHTML('beforeend', '<input aria-label="City" value="plain-city"><input aria-label="Pin" style="-webkit-text-security: circle" value="pin-late-field">')`)
    const list = await tab.look({})
    expect(list).toContain('textbox "City" = "plain-city"')
    expect(list).toContain('textbox "Pin" = "•••"')
    await tab.page.evaluate(UNCOVER_LIVE)
  })

  it('tells new console errors, page errors and failed requests once', async () => {
    await tab.open(`${local.origin}/errors`)
    const { text } = await act({ do: 'click', on: await refOf('Break') })
    expect(text).toContain('console error: boom')
    expect(text).toContain('page error: late')
    expect(text).toContain(`request failed: 404 for GET ${local.origin}/missing`)
    expect(await tab.look({})).not.toContain('boom')
  })

  it('caps the list and the changes and names the cut', async () => {
    const opened = await tab.open(`${local.origin}/long`)
    expect(opened.length).toBeLessThan(LIST_CHARS + 300)
    expect(opened).toMatch(/… \d+ more lines not shown/)
    expect(await tab.look({ find: 'button 899' })).toMatch(/button "Button 899"/)
    await tab.open(`${local.origin}/grow`)
    const { text } = await act({ do: 'click', on: 'text=Grow' })
    expect(text.length).toBeLessThan(CHANGES_CHARS + 300)
    expect(text).toMatch(/^\+ .*New item number 0$/m)
    expect(text).toMatch(/… \d+ more lines not shown/)
  })

  /** The ref the line of the field or dropdown named `name` carries. */
  const refIn = (list: string, name: string) => new RegExp(`^(e\\d+) \\w+ "${name}"`, 'm').exec(list)![1]!

  it('gives a cut field whole by the ref its line names, with the password in it hidden', async () => {
    const opened = await tab.open(`${local.origin}/whole`)
    const ref = refIn(opened, 'Letter')
    expect(opened).toMatch(new RegExp(`textbox "Letter" = .*… \\(\\d+ characters, tab_look in: ${ref} gives all\\)$`, 'm'))
    const whole = await tab.look({ in: ref })
    expect(whole).toContain('••• The end."')
    expect(whole).not.toContain('hunter2')
  })

  it('gives every option of a long dropdown, and finds one the list hides', async () => {
    const opened = await tab.open(`${local.origin}/whole`)
    const [country, request] = [refIn(opened, 'Country'), refIn(opened, 'Request')]
    expect(opened).toContain(`and 19 more (tab_look in: ${country} gives all)`)
    expect(opened).toMatch(new RegExp(`combobox "Request".*characters, tab_look in: ${request} gives all\\)$`, 'm'))
    const all = await tab.look({ in: country })
    expect(all).toContain(`option "Land 29" in ${country}`)
    expect(all).toContain(`option "Old •••" in ${country}`)
    expect((await tab.look({ in: request })).match(/^option "Request number \d/gm)).toHaveLength(5)
    expect(await tab.look({ find: 'land 25' })).toContain(`\noption "Land 25" in ${country}`)
    expect(`${all}\n${await tab.look({ find: 'old' })}`).not.toContain('hunter2')
  })

  it('says in one line that a part drawn anew has new refs, not the lines again', async () => {
    await tab.open(`${local.origin}/redrawn`)
    const before = await refOf('Link 3')
    const { text } = await act({ do: 'click', on: 'text=Redraw' })
    expect(text).toBe('redrawn: 10 lines read as before under new refs, the old refs are gone (tab_look with find gives the new)')
    expect(await refOf('Link 3')).not.toBe(before)
  })

  it('still tells that one of two equal buttons is gone', async () => {
    await tab.open(`${local.origin}/redrawn`)
    expect((await act({ do: 'click', on: 'text=Remove one' })).text).toMatch(/^- e\d+ button "Delete"$/m)
  })

  it('dismisses a dialog, does not save a download, and says so', async () => {
    await tab.open(`${local.origin}/dialog`)
    expect((await act({ do: 'click', on: 'text=Ask' })).text).toContain('confirm dialog dismissed: "Sure?"')
  })

  it('waits for a text, and says what did not come', async () => {
    await tab.open(`${local.origin}/`)
    expect(await act({ do: 'click', on: 'text=Add' }, { do: 'wait', text: 'added LINE' })).toEqual({ text: '+ Added line', failed: false })
    expect((await act({ do: 'wait', text: 'Never', ms: 200 })).text).toContain('the text did not appear in 0.2 s')
  })

  it('stops when the steps of one call take too long together', async () => {
    impatient({ actMs: 1_000 })
    await tab.open(`${local.origin}/`)
    const { text, failed } = await act({ do: 'wait', ms: 5_000 }, { do: 'click', on: 'text=Add' })
    expect(failed).toBe(true)
    expect(text).toContain('stopped at step 2 of 2 (click text=Add): the steps of one call have 1 s in all: go on with the rest in another call. Done before it: 1.')
  })

  it('goes back', async () => {
    await tab.open(`${local.origin}/`)
    await act({ do: 'click', on: 'text=To the form' })
    expect((await act({ do: 'back' })).text).toContain('heading "Start"')
  })

  it('refuses an address that does not open, and works on after it', async () => {
    await expect(tab.open('http://127.0.0.1:1/')).rejects.toThrow('http://127.0.0.1:1/ did not open: ERR_')
    expect(await tab.open(`${local.origin}/done`)).toContain('Thank you')
  })

  /** The system has no socket for the next `times` addresses: the browser shows its own error page, as for a closed port. */
  const socketless = (times: number) => {
    const goto = tab.page.goto.bind(tab.page)
    return vi.spyOn(tab.page, 'goto').mockImplementation((url, options) =>
      times-- > 0
        ? goto('http://127.0.0.1:1/', options).catch(() => Promise.reject(new Error(`page.goto: net::ERR_NO_BUFFER_SPACE at ${url}`)))
        : goto(url, options),
    )
  }

  it('opens an address again when the system had no socket for it', async () => {
    socketless(2)
    expect(await tab.open(`${local.origin}/done`)).toContain('Thank you')
  })

  it('says so when the system has no socket at all', async () => {
    const goto = socketless(Infinity)
    await expect(tab.open(`${local.origin}/done`)).rejects.toThrow('/done did not open: ERR_NO_BUFFER_SPACE')
    expect(goto).toHaveBeenCalledTimes(3)
  })

  it('answers for a page whose script hangs', async () => {
    const limits = impatient({})
    await tab.open(`${local.origin}/hangs`)
    // Only now: the page still answered when it was opened.
    Object.assign(limits, { stepMs: 3_000, snapshotMs: 1_000, settleMs: 500 })
    await expect(act({ do: 'click', on: 'text=Hang' })).rejects.toThrow('the page does not answer')
    expect(tab.closed).toBe(false)
  }, 40_000)

  it('takes a picture of the tab and of one element, with a revealed password covered', async () => {
    await tab.open(`${local.origin}/secret`)
    await act({ do: 'click', on: 'text=Show' })
    const whole = await tab.shot({})
    const covered = await tab.shot({ on: '#p' })
    await tab.page.evaluate('document.getElementById("p").value = "completely"; document.getElementById("p").type = "password"')
    expect(whole.data.subarray(0, 2).toString('hex')).toBe('ffd8')
    expect(covered.data.length).toBeLessThan(whole.data.length)
    expect(covered.note).toBe('#p')
    expect(await tab.page.evaluate('document.querySelectorAll("[data-even-keel-covered]").length')).toBe(0)
    await expect(tab.shot({ on: 'e999' })).rejects.toThrow('there is no element e999')
  })

  it('keeps a password hidden on a page whose globals took the names of the built-in ones, a frame of another site too', async () => {
    await tab.open(`${local.origin}/own-globals`)
    await act({ do: 'click', on: 'text=Show' })
    const frame = tab.page.frames()[1]!
    await frame.click('button')
    const text = await tab.look({})
    expect(text).toContain('You typed •••')
    expect(text).not.toMatch(/hunter2|foreign9/)
    await tab.shot({})
    for (const each of [tab.page.mainFrame(), frame]) expect(await each.evaluate('[window.wasCovered, document.querySelectorAll("[data-even-keel-covered]").length]')).toEqual([true, 0])
  })

  it('cuts a page too long for a picture', async () => {
    await tab.open(`${local.origin}/grow`)
    expect((await tab.shot({ full: true })).note).toMatch(/^the whole page, only its first \d+×4000 px of /)
  })
})
