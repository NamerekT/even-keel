import type { Browser, BrowserContext } from 'playwright-core'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { launchEngine, testEngine } from './engine.fixture.js'
import { Hidden } from './hidden.js'
import type { PageState } from './live.js'
import { watchState } from './page-state.js'
import { Tab } from './tab.js'

const engine = testEngine()

const RECAPTCHA = 'https://www.google.com/recaptcha/api2'
const frame = (src: string, width: number, height: number, style = '') => `<iframe src="${src}" style="border:0;width:${width}px;height:${height}px;${style}"></iframe>`
const REDDIT = "<title>Blocked</title><h1>whoa there, pardner!</h1><p>You've been blocked by network security.</p>"

interface Answer {
  status?: number
  headers?: Record<string, string>
  body: string
}

/** The pages of a made-up site, by their paths. */
const PAGES: Record<string, Answer> = {
  '/plain': { body: '<title>Plain</title><h1>Hello</h1>' },
  '/challenge': { status: 403, headers: { 'cf-mitigated': 'challenge' }, body: '<title>Just a moment...</title>' },
  '/blocked': { status: 403, body: REDDIT },
  '/limited': { status: 429, body: REDDIT },
  '/quoted': { body: `<title>News</title><p>They saw "blocked by network security".</p>` },
  '/forbidden': { status: 403, body: '<title>403</title><h1>Forbidden</h1><p>You may not read this page.</p>' },
  '/checkbox': { body: `<form>${frame(`${RECAPTCHA}/anchor?k=x&size=normal`, 304, 78)}</form>` },
  '/invisible': {
    body: `<form><input></form>${frame(`${RECAPTCHA}/anchor?k=x&size=invisible`, 256, 60, 'position:fixed;right:0;bottom:14px')}
      <div style="visibility:hidden;position:absolute;top:-10000px">${frame(`${RECAPTCHA}/bframe?k=x`, 400, 580)}</div>`,
  },
  '/puzzle': { body: frame(`${RECAPTCHA}/bframe?k=x`, 400, 580) },
  '/see-through': { body: `<div style="opacity:0">${frame(`${RECAPTCHA}/bframe?k=x`, 400, 580)}</div>` },
  '/below-the-fold': { body: `<div style="height:3000px"></div>${frame('https://newassets.hcaptcha.com/captcha/v1/x/static/hcaptcha.html#frame=checkbox', 303, 78)}` },
  '/speck': { body: frame('https://challenges.cloudflare.com/cdn-cgi/challenge-platform/x', 1, 1) },
  '/shadow': {
    body: `<div id="host"></div><script>document.getElementById('host').attachShadow({ mode: 'closed' }).innerHTML = '<iframe src="https://challenges.cloudflare.com/cdn-cgi/challenge-platform/x" style="width:300px;height:65px"></iframe>'</script>`,
  },
}

describe.skipIf(engine === undefined)('WallWatch', { timeout: 30_000 }, () => {
  let browser: Browser
  let context: BrowserContext
  let tab: Tab
  const at = (path: string) => `https://shop.example.com${path}`

  beforeAll(async () => {
    browser = await launchEngine(engine!)
  })
  afterAll(() => browser?.close())
  beforeEach(async () => {
    context = await browser.newContext()
    await context.route('**/*', (route) => {
      const url = new URL(route.request().url())
      if (url.host !== 'shop.example.com') return route.fulfill({ contentType: 'text/html', body: '<p>widget</p>' })
      const { status = 200, headers = {}, body } = PAGES[url.pathname] ?? { status: 404, body: '' }
      return route.fulfill({ status, headers, contentType: 'text/html', body })
    })
    tab = new Tab('main', await context.newPage(), new Hidden())
  })
  afterEach(() => context.close())

  const wallOf = async (path: string) => {
    await tab.visit(at(path))
    return tab.wall.look()
  }

  it.each(['/challenge', '/checkbox', '/puzzle', '/below-the-fold', '/shadow'])('sees a captcha on %s', async (path) => {
    expect(await wallOf(path)).toBe('captcha')
  })

  it.each(['/blocked', '/limited'])('sees a refusal of the browser on %s', async (path) => {
    expect(await wallOf(path)).toBe('blocked')
  })

  // A badge of an invisible check, a text that only quotes a block page and a 403 of rights are no wall.
  it.each(['/plain', '/invisible', '/see-through', '/speck', '/quoted', '/forbidden'])('sees no wall on %s', async (path) => {
    expect(await wallOf(path)).toBeNull()
  })

  it.each(['/challenge', '/blocked'])('forgets the wall of %s once the tab has left it', async (path) => {
    await wallOf(path)
    expect(await wallOf('/plain')).toBeNull()
  })

  it('keeps a challenge whose script has added a parameter to the address', async () => {
    await tab.visit(at('/challenge'))
    await tab.page.evaluate("history.replaceState(null, '', location.pathname + '?__cf_chl_rt_tk=x')")
    expect(await tab.wall.look()).toBe('captcha')
  })

  it.each([
    ['/checkbox', /captcha/],
    ['/blocked', /refuses this browser/],
  ])('tells the agent of the wall on %s in every answer while it is there', async (path, said) => {
    expect(await tab.open(at(path))).toMatch(said)
    expect(await tab.look({})).toMatch(said)
    expect(await tab.look({ find: 'nothing of the kind' })).toMatch(said)
    expect((await tab.act([{ do: 'wait', ms: 1 }])).text).toMatch(said)
    expect(await tab.open(at('/plain'))).not.toMatch(said)
  })

  // A captcha is rarely passed in a machine's browser (BTN-2803). The tabs of the app: `host-aside.test.ts`.
  it('sends the agent to the desktop app with a captcha met on a machine', async () => {
    const said = await tab.open(at('/checkbox'))
    expect(said).toContain('open the address with tab_open and where app, leave them that tab with tab_leave')
    expect(said).toContain('do without the page')
    expect(said).not.toContain('pass it in this tab')
  })

  it('tells whoever watches the tab of the wall', async () => {
    await tab.visit(at('/blocked'))
    const told: PageState[] = []
    const end = await watchState(tab.page, tab, { list: () => [], onChange: () => () => {} }, (state) => told.push(state))
    end()
    expect(told.at(-1)?.wall).toBe('blocked')
  })
})
