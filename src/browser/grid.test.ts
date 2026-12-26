import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Browser, BrowserContext } from 'playwright-core'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { launchEngine, site, testEngine, type Site } from './engine.fixture.js'
import { casesOf, gridOf, MAX_CASES, refuseRefs, type Case } from './grid.js'
import { Hidden } from './hidden.js'
import { stepsOf } from './steps.js'

describe('casesOf', () => {
  it('names a case by what sets it apart', () => {
    expect(casesOf([{}, { size: '390 x 844', theme: 'dark', language: 'de', reducedMotion: true, signedIn: 'true' }, { name: 'Phone', size: '390x844', theme: '', signedIn: false }])).toEqual([
      { name: '1280x800', size: { width: 1280, height: 800 } },
      { name: '390x844 dark de reduced motion signed in', size: { width: 390, height: 844 }, theme: 'dark', language: 'de', reducedMotion: true, signedIn: true },
      { name: 'Phone', size: { width: 390, height: 844 } },
    ])
    expect(casesOf('[{"size":"800x600"}]')).toHaveLength(1)
  })

  it.each([
    [undefined, 'a list of at least one'],
    [[], 'a list of at least one'],
    ['[{', 'a list of at least one'],
    [Array.from({ length: MAX_CASES + 1 }, () => ({})), `at most ${MAX_CASES} cases`],
    [[{}, 'dark'], 'case 2: it is not an object'],
    [[{ width: 390 }], 'case 1: there is no width; it has name, size'],
    [[{ size: 'phone' }], 'size must be width x height'],
    [[{ size: '100x800' }], 'a side of the size is 200 to 2560 px'],
    [[{ theme: 'blue' }], 'theme is dark or light'],
    [[{ language: 'not a language' }], 'language must be a code'],
    [[{ name: 5 }], 'name must be text'],
  ])('refuses %j', (raw, why) => {
    expect(() => casesOf(raw)).toThrow(why)
  })
})

describe('refuseRefs', () => {
  it('takes selectors only', () => {
    expect(() => refuseRefs(stepsOf([{ do: 'click', on: '#menu' }, { do: 'click', on: 'e12' }]))).toThrow('step 2: a ref is of one tab only')
    expect(() => refuseRefs(stepsOf([{ do: 'click', on: '#menu' }, { do: 'reload' }]))).not.toThrow()
  })
})

const engine = testEngine()

const PAGE = `<!doctype html><title>Site</title><style>
  body { margin: 0; font: 16px sans-serif; background: #fff; color: #111 } @media (prefers-color-scheme: dark) { body { background: #111; color: #eee } }
  header { padding: 12px; background: #36c; color: #fff } main { padding: 12px } dialog { display: block }
</style><header>Example</header><main><h1 id="hello"></h1><p id="facts"></p><button onclick="menu.hidden = false">Menu</button><nav id="menu" hidden>One, Two, Three</nav></main>
<script>
  const words = { de: 'Willkommen', fr: 'Bienvenue' }
  hello.textContent = words[navigator.language] || 'Welcome'
  facts.textContent = [innerWidth + 'x' + innerHeight, matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light', navigator.language, matchMedia('(prefers-reduced-motion: reduce)').matches ? 'still' : 'moving', document.cookie || 'a new visitor'].join(', ')
  fetch('/seen?' + encodeURIComponent(facts.textContent))
  if (navigator.language === 'fr') { fetch('/missing'); throw new Error('no French prices') }
  if (innerWidth < 300) document.querySelector('main').insertAdjacentHTML('beforeend', '<div id="wide" style="width:600px;height:20px;background:#c33"></div>')
</script>`

describe.skipIf(engine === undefined)('gridOf', { timeout: 30_000 }, () => {
  let browser: Browser
  let own: BrowserContext
  let contexts: BrowserContext[]
  let local: Site
  let seen: string[]
  const take = (cases: Partial<Record<keyof Case, unknown>>[], steps: unknown[] = [], path = '/', limits?: Parameters<typeof gridOf>[4]) =>
    gridOf(own, new Hidden(), { url: `${local.origin}${path}`, cases: casesOf(cases), steps: steps.length === 0 ? [] : stepsOf(steps) }, undefined, limits)
  /** A look by eye: `SHEETS=1 npx vitest run src/browser/grid.test.ts`. */
  const keep = (name: string, pictures: Buffer[]) => {
    if (!process.env.SHEETS) return
    mkdirSync('.temp/sheets', { recursive: true })
    pictures.forEach((picture, index) => writeFileSync(join('.temp/sheets', `${name}-${index + 1}.jpg`), picture))
  }

  beforeAll(async () => {
    local = await site({
      '/': PAGE,
      '/seen': (req, res) => (seen.push(decodeURIComponent((req.url ?? '').split('?')[1] ?? '')), res.end()),
      '/slow': (_req, res) => void setTimeout(() => res.end('<p>Slow</p>'), 3_000),
    })
    browser = await launchEngine(engine!)
  })
  afterAll(async () => {
    await browser?.close()
    await local?.close()
  })
  beforeEach(async () => {
    seen = []
    own = await browser.newContext()
    contexts = browser.contexts()
  })
  afterEach(() => own.close())

  it('draws six cases, one of them broken, each as asked', async () => {
    const { pictures, text } = await take([{}, { theme: 'dark' }, { size: '390x844' }, { size: '390x844', theme: 'dark', language: 'de' }, { size: '768x1024', reducedMotion: true }, { language: 'fr' }])
    keep('grid', pictures)
    expect(pictures).toHaveLength(2)
    const [head, ...lines] = text.split('\n')
    expect(head).toBe('6 cases on 2 sheets; nothing wrong in 5, the others:')
    expect(lines.join('\n')).toMatch(/^6\. 1280x800 fr: /)
    expect(lines.join('\n')).toContain('no French prices')
    expect(lines.join('\n')).toMatch(/404.*\/missing|\/missing.*404/)
    expect(seen.sort()).toEqual([
      '1280x800, dark, en-US, moving, a new visitor',
      '1280x800, light, en-US, moving, a new visitor',
      '1280x800, light, fr, moving, a new visitor',
      '390x844, dark, de, moving, a new visitor',
      '390x844, light, en-US, moving, a new visitor',
      '768x1024, light, en-US, still, a new visitor',
    ])
    expect(browser.contexts()).toEqual(contexts)
  })

  it('names a sideways scroll and what sticks out, and a step that failed in its case only', async () => {
    const { pictures, text } = await take([{ size: '280x600' }, { size: '800x600' }], [{ do: 'click', on: 'text=Menu' }])
    expect(pictures).toHaveLength(1)
    expect(text).toMatch(/^2 cases on 1 sheet; nothing wrong in 1, the others:\n1\. 280x600: scrolls sideways: 6\d\d px in 280, from div#wide$/)
    const broken = await take([{ size: '280x600' }, { size: '800x600' }], [{ do: 'wait', on: '#wide', ms: 300 }])
    expect(broken.text).toMatch(/\n1\. 280x600: scrolls.*\n2\. 800x600: stopped at step 1/)
    expect(broken.pictures).toHaveLength(1)
  })

  it('gives the sign-ins to the case that asks, and takes nothing back', async () => {
    await own.addCookies([{ name: 'who', value: 'john', url: local.origin }])
    const { text } = await take([{ signedIn: true }, {}])
    expect(text).toBe('2 cases on 1 sheet; no errors, no failed requests, no sideways scroll')
    expect(seen.map((each) => each.split(', ').at(-1)).sort()).toEqual(['a new visitor', 'who=john'])
  })

  it('goes without a case that is late, and one it has no time for', async () => {
    const late = await take([{}, {}], [], '/slow', { gridMs: 10_000, caseMs: 700 })
    expect(late.text).toMatch(/each has something wrong:\n1\. 1280x800: no picture: it was not ready in 1 s\n2\. /)
    expect(late.pictures).toHaveLength(1)
    expect((await take([{}], [], '/', { gridMs: 0, caseMs: 700 })).text).toContain('there was no time left for it: ask for it in another call')
    expect(browser.contexts()).toEqual(contexts)
  })

  it('goes on to a second sheet', async () => {
    const { pictures, text } = await take(Array.from({ length: 7 }, () => ({})))
    expect(pictures).toHaveLength(2)
    expect(text).toMatch(/^7 cases on 2 sheets; no errors/)
  })
})
