/**
 * Cheap look at the page for a session: element screenshots plus a text report of layout faults, instead of
 * the Playwright MCP, whose every step returns the page's whole accessibility tree into the context.
 *
 *   npm run shot -- [route] [selector ...] [options]
 *
 * The route (`?chain=ask&card=empty`, `/stats`, `#settings`) goes to an in-process `dev:fake` server on a free
 * port, or to `--url`. Each selector is waited for and shot alone into `.temp/shot/<name>/`; with no selector,
 * the viewport. Options and steps are in `docs/web/screenshots.md` ("Screenshots").
 */
import { mkdirSync, readdirSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { OWN_PRESS } from '../web/src/ui/ownPress.ts'
import { fakeServer, launch, launchWebkit } from './shot-browser.ts'
import { ROOT, runStep, type Step } from './shot-step.ts'

interface Audit { box: string; spill: string[]; cut: string[]; overlap: string[]; double: string[] }
interface Dead { blocks: number; lines: string[] }

interface Options {
  route: string
  selectors: string[]
  steps: Step[]
  evals: string[]
  name?: string
  url?: string
  width: number
  height: number
  light: boolean
  /** The page's own theme choice, kept in the browser before the page loads (BTN-1089); the OS theme stays `light`'s. */
  theme?: string
  reducedMotion: boolean
  /** A touch screen: `(pointer: coarse)` matches, as on a phone. */
  touch: boolean
  /** The device pixel ratio: 2 for a retina shot, 4–5 to judge how a plaque's text is centred. */
  scale: number
  /** Playwright's WebKit instead of Chromium's headless shell: how Safari on iOS lays the page out. */
  webkit: boolean
  /** The browser's user agent, for the page's branches by it (the attach sheet's tiles on iOS, BTN-1897). */
  userAgent?: string
  full: boolean
  image: boolean
  settle: number
  limit: number
}

const STALE_MS = 60 * 60_000

function parse(args: string[]): Options {
  const options: Options = {
    route: '/', selectors: [], steps: [], evals: [], width: 1280, height: 800,
    light: false, reducedMotion: false, touch: false, scale: 1, webkit: false, full: false, image: true, settle: 500, limit: 8,
  }
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!
    const value = (): string => {
      const next = args[++i]
      if (next === undefined) throw new Error(`${arg} needs a value`)
      return next
    }
    if (arg === '--name') options.name = value()
    else if (arg === '--url') options.url = value().replace(/\/$/, '')
    else if (arg === '--size') {
      const [width, height] = value().split('x').map(Number)
      if (!width || !height) throw new Error('--size is WIDTHxHEIGHT')
      options.width = width
      options.height = height
    } else if (arg === '--light') options.light = true
    else if (arg === '--theme') {
      options.theme = value()
      if (!['system', 'light', 'dark'].includes(options.theme)) throw new Error('--theme is system, light or dark')
    }
    else if (arg === '--reduced-motion') options.reducedMotion = true
    else if (arg === '--touch') options.touch = true
    else if (arg === '--scale') {
      options.scale = Number(value())
      if (!(options.scale > 0 && options.scale <= 8)) throw new Error('--scale is a number above 0, up to 8')
    }
    else if (arg === '--webkit') options.webkit = true
    else if (arg === '--user-agent') options.userAgent = value()
    else if (arg === '--full') options.full = true
    else if (arg === '--no-image') options.image = false
    else if (arg === '--settle') options.settle = Number(value())
    else if (arg === '--limit') options.limit = Number(value())
    else if (arg === '--eval') options.evals.push(value())
    else if (['--click', '--context', '--hover', '--press', '--fill', '--upload', '--wait', '--wheel', '--drag'].includes(arg)) {
      options.steps.push({ kind: arg.slice(2) as Step['kind'], arg: value() })
    } else if (arg === '--drop') options.steps.push({ kind: 'drop', arg: '' })
    else if (arg.startsWith('--')) throw new Error(`unknown option ${arg}`)
    else if (/^[?/#]/.test(arg) && options.selectors.length === 0 && options.route === '/') options.route = arg
    else options.selectors.push(arg)
  }
  return options
}

const slug = (text: string): string => text.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').slice(0, 60).toLowerCase()

function print(title: string, lines: string[]): void {
  for (const line of lines) console.log(`  ${title}: ${line}`)
}

/**
 * The shots of other names older than an hour go, so a session never needs `rm -rf .temp/shot/*`, which the CLI's
 * removal check holds for a person's approval (EKR-140); a batch of names and a before/after pair stay.
 */
function dropStale(root: string): void {
  let names: string[]
  try {
    names = readdirSync(root)
  } catch {
    return
  }
  for (const each of names) {
    const path = join(root, each)
    if (Date.now() - statSync(path).mtimeMs > STALE_MS) rmSync(path, { recursive: true, force: true })
  }
}

async function main(): Promise<number> {
  const options = parse(process.argv.slice(2))
  const name = options.name ?? (slug(options.route) || 'page')
  const dir = join(ROOT, '.temp/shot', name)
  rmSync(dir, { recursive: true, force: true })
  dropStale(join(ROOT, '.temp/shot'))
  mkdirSync(dir, { recursive: true })

  const fake = options.url ? undefined : await fakeServer()
  const browser = options.webkit ? await launchWebkit() : await launch()
  let faults = 0
  try {
    const context = await browser.newContext({
      viewport: { width: options.width, height: options.height },
      colorScheme: options.light ? 'light' : 'dark',
      reducedMotion: options.reducedMotion ? 'reduce' : 'no-preference',
      hasTouch: options.touch,
      userAgent: options.userAgent,
      deviceScaleFactor: options.scale,
      // A copy button's press reaches its check only with the clipboard granted; WebKit knows no such permission.
      permissions: options.webkit ? [] : ['clipboard-read', 'clipboard-write'],
    })
    context.setDefaultTimeout(5000)
    await context.addInitScript({ path: join(ROOT, 'scripts/shot.page.js') })
    if (options.theme) await context.addInitScript({ content: `localStorage.setItem('even-keel.theme', ${JSON.stringify(options.theme)})` })
    const page = await context.newPage()
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()) })

    const url = (options.url ?? fake!.base) + (options.route.startsWith('/') ? '' : '/') + options.route
    await page.goto(url)
    for (const step of options.steps) await runStep(page, step)
    await page.waitForTimeout(options.settle)
    const theme = options.theme ? ` (page: ${options.theme})` : ''
    console.log(`${url}  ${options.light ? 'light' : 'dark'}${theme} ${options.width}x${options.height}`)

    const targets = options.selectors.length > 0 ? options.selectors : [':root']
    for (const [index, selector] of targets.entries()) {
      const locator = page.locator(selector)
      await locator.first().waitFor({ timeout: 5000 }).catch(() => undefined)
      const count = await locator.count()
      if (count === 0) {
        console.log(`${selector}  not found`)
        faults++
        continue
      }
      const first = locator.first()
      const audit = await first.evaluate(
        (el, limit) => (window as unknown as { __shot: { audit(el: Element, limit: number): Audit } }).__shot.audit(el, limit),
        options.limit,
      )
      let file = ''
      if (options.image) {
        file = join('.temp/shot', name, options.selectors.length > 0 ? `${index + 1}-${slug(selector)}.png` : 'page.png')
        const path = join(ROOT, file)
        if (options.selectors.length > 0) await first.screenshot({ path, animations: 'disabled' })
        else await page.screenshot({ path, fullPage: options.full, animations: 'disabled' })
      }
      console.log(`${selector}  ×${count}  ${audit.box}  ${file.replaceAll('\\', '/')}`)
      print('spill', audit.spill)
      print('cut', audit.cut)
      print('overlap', audit.overlap)
      print('double', audit.double)
    }
    for (const expression of options.evals) {
      const value: unknown = await page.evaluate(expression)
      console.log(`eval ${expression}  =>  ${JSON.stringify(value)}`)
    }
    for (const selector of targets) {
      const locator = page.locator(selector)
      if (await locator.count() === 0) continue
      const { blocks, lines } = await locator.first().evaluate(
        (el, [limit, own]) => (window as unknown as { __shot: { dead(el: Element, limit: number, own: string): Dead } }).__shot.dead(el, limit, own),
        [options.limit, OWN_PRESS] as const,
      )
      if (blocks > 0 || lines.length > 0) console.log(`${selector}  ${blocks} pressable blocks, ${lines.length === 0 ? 'no dead spots' : 'dead spots:'}`)
      print('dead', lines)
    }
    if (errors.length > 0) {
      faults += errors.length
      print('console', errors.slice(0, options.limit))
    }
  } finally {
    await browser.close()
    await fake?.server.close()
  }
  return faults > 0 ? 1 : 0
}

main().then((code) => process.exit(code), (error: unknown) => {
  console.error(error instanceof Error ? error.message : error)
  process.exit(2)
})
