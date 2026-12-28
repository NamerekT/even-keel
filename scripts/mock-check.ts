/** Walks a built mock through its switches, names what breaks and takes two pictures (`npm run mock -- <file> --check`, docs/web/mocks.md). */
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Browser, Frame, Page } from 'playwright-core'
import { ROOT } from './shot-step.ts'

type Position = Record<string, string>
interface Place { key: string; x: number; y: number }
interface Seen { problems: string[]; places: Place[] }

export interface CheckOptions {
  /** Positions of the two pictures over the first and the last ones: `state:failed,width:1000`. */
  usual?: string
  worst?: string
  /** The switches whose change must not move a control. */
  still?: readonly string[]
}

export interface CheckReport {
  /** Each thing that breaks with the positions it breaks in. */
  found: { what: string; where: string[] }[]
  shots: { path: string; position: string }[]
  checked: number
  of: number
}

/** More mixes than this, and every pair of switches is walked instead of every mix. */
const MOST = 400

export async function checkMock(browser: Browser, file: string, { usual = '', worst = '', still = ['state'] }: CheckOptions): Promise<CheckReport> {
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 }, colorScheme: 'dark' })
  try {
    await context.addInitScript({ path: join(ROOT, 'scripts/mock.page.js') })
    const page = await context.newPage()
    const found = new Map<string, Set<string>>()
    let position = 'on opening'
    const add = (what: string) => void found.set(what, (found.get(what) ?? new Set()).add(position))
    page.on('pageerror', (error) => add(`page error: ${String(error).slice(0, 200)}`))
    page.on('console', (message) => { if (message.type() === 'error') add(`console error: ${message.text().slice(0, 200)}`) })
    page.on('request', (request) => { if (/^(https?|wss?):/.test(request.url())) add(`asks the network: ${request.url().slice(0, 120)}`) })

    await page.goto(pathToFileURL(file).href)
    await page.locator('#bar button').first().waitFor({ timeout: 10_000 }).catch(() => {
      throw new Error(`the mock drew no switches: ${[...found.keys()].join('; ') || 'no error either'}`)
    })
    const switches = await switchesOf(page)
    const first = mapped(switches, (values) => values[0]!)
    const last = { ...mapped(switches, (values) => values.at(-1)!), theme: 'dark', height: 'full' }
    const label = (position: Position) => Object.keys(position).filter((name) => position[name] !== first[name]).map((name) => `${name}:${position[name]}`).join(', ') || 'the first position'
    const shots: Record<string, Position> = { usual: { ...first, ...asked(usual, switches) }, worst: { ...last, ...asked(worst, switches) } }

    const turn = async (wanted: Position): Promise<Seen> => {
      position = label(wanted)
      await press(page, wanted)
      const frame = screenOf(page)
      await frame.evaluate('window.__mock.settle()')
      return frame.evaluate<Seen>('window.__mock.look()')
    }

    const { list, of } = positions(switches, first, label)
    for (const each of list) for (const problem of (await turn(each)).problems) add(problem)

    for (const name of still.filter((each) => switches.has(each))) {
      for (const width of switches.get('width')!) {
        const from = { ...first, width }
        const before = new Map((await turn(from)).places.map((place) => [place.key, place]))
        for (const value of switches.get(name)!.slice(1)) {
          // From the first position again, so that a scroll or a focus left by the one before does not count as a move.
          await turn(from)
          // One push moves all that is under it, so the first control stands for the rest.
          const moved = (await turn({ ...from, [name]: value })).places.flatMap((place) => {
            const was = before.get(place.key)
            const [x, y] = [place.x - (was?.x ?? place.x), place.y - (was?.y ?? place.y)]
            return Math.abs(x) > 1 || Math.abs(y) > 1 ? [`${place.key} by ${x}, ${y}`] : []
          })
          if (moved.length > 0) add(`moves when "${name}" changes: ${moved[0]}${moved.length > 1 ? ` and ${moved.length - 1} more` : ''}`)
        }
      }
    }

    const taken: CheckReport['shots'] = []
    for (const [name, wanted] of Object.entries(shots)) {
      await turn(wanted)
      // What the fake answers late, and the motion it starts.
      await page.waitForTimeout(500)
      await screenOf(page).evaluate('window.__mock.settle()')
      const path = file.replace(/\.html$/, `-${name}.png`)
      await (wanted.width === '390' ? page.locator('#screen') : page).screenshot({ path })
      taken.push({ path, position: label(wanted) })
    }
    return { found: [...found].map(([what, where]) => ({ what, where: [...where] })), shots: taken, checked: list.length, of }
  } finally {
    await context.close()
  }
}

/** The bar's switches in its order; `look` stays on the mock. */
async function switchesOf(page: Page): Promise<Map<string, string[]>> {
  const switches = new Map<string, string[]>()
  const picks = await page.locator('#bar [data-pick]').evaluateAll((buttons) => buttons.map((button) => button.getAttribute('data-pick')!))
  for (const [name, value] of picks.map(split)) if (name !== 'look') switches.set(name, [...(switches.get(name) ?? []), value])
  return switches
}

function split(pick: string): [string, string] {
  const at = pick.indexOf(':')
  return [pick.slice(0, at).trim(), pick.slice(at + 1).trim()]
}

const mapped = (switches: Map<string, string[]>, pick: (values: string[]) => string): Position =>
  Object.fromEntries([...switches].map(([name, values]) => [name, pick(values)]))

function asked(text: string, switches: Map<string, string[]>): Position {
  return Object.fromEntries(text.split(',').filter((each) => each.trim() !== '').map((pick) => {
    const [name, value] = split(pick)
    if (switches.get(name)?.includes(value) !== true) throw new Error(`the bar has no "${name}:${value}"`)
    return [name, value]
  }))
}

function positions(switches: Map<string, string[]>, first: Position, label: (position: Position) => string): { list: Position[]; of: number } {
  const names = [...switches.keys()]
  const of = names.reduce((count, name) => count * switches.get(name)!.length, 1)
  if (of <= MOST) {
    return { list: names.reduce<Position[]>((list, name) => list.flatMap((each) => switches.get(name)!.map((value) => ({ ...each, [name]: value }))), [{}]), of }
  }
  const pairs = new Map<string, Position>()
  for (const one of names) for (const other of names) for (const a of switches.get(one)!) for (const b of switches.get(other)!) {
    const each = { ...first, [one]: a, [other]: b }
    pairs.set(label(each), each)
  }
  return { list: [...pairs.values()], of }
}

async function press(page: Page, wanted: Position): Promise<void> {
  await page.locator('#bar [data-pick]').evaluateAll((buttons, picks) => {
    for (const button of buttons as HTMLElement[]) if (picks.includes(button.dataset.pick!) && !button.classList.contains('on')) button.click()
  }, Object.entries(wanted).map(([name, value]) => `${name}:${value}`))
}

function screenOf(page: Page): Frame {
  const frame = page.frames().find((each) => each.parentFrame() === page.mainFrame())
  if (frame === undefined) throw new Error('the mock has no screen')
  return frame
}
