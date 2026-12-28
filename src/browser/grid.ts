import type { Browser, BrowserContext, BrowserContextOptions, Page } from 'playwright-core'
import { BrowserRefused } from './engine.js'
import { NO_GATE, type Guard } from './gate.js'
import type { Hidden } from './hidden.js'
import { drawSheets, sheetsOf, type Cell } from './sheet.js'
import { isRef, reasonOf, type Step } from './steps.js'
import { Tab } from './tab.js'
import { within } from './wait.js'

export const MAX_CASES = 12
/** Each case is a renderer process of its own. */
const AT_ONCE = 3
/** All the cases of a call: with the launch before and the sheet after it stays near the minute a CLI gives a call. */
const GRID_MS = 45_000
const CASE_MS = 20_000
const CLOSE_MS = 3_000
const SIZE = { width: 1280, height: 800 }
const SIDES = [200, 2_560] as const
const NAME_CHARS = 60
/** Two desktop pages side by side: their text can still be read. */
const BOX = { width: 762, height: 720 }
/** The room of a case with no picture. */
const EMPTY = { x: 0, y: 0, width: 390, height: 120 }

export interface Case {
  name: string
  size: { width: number; height: number }
  theme?: 'dark' | 'light'
  language?: string
  reducedMotion?: true
  /** With the project's sign-ins, copied: what the case does to them stays in it. */
  signedIn?: true
}

export interface GridAsk {
  url: string
  cases: Case[]
  steps: Step[]
}

export interface Grid {
  pictures: Buffer[]
  text: string
}

/** The JSON schema of one case, for the tool's description. */
export const CASE_SCHEMA = {
  type: 'object',
  properties: {
    name: { type: 'string', description: 'its caption; without it what sets it apart' },
    size: { type: 'string', description: `width x height, ${SIZE.width}x${SIZE.height} by default` },
    theme: { type: 'string', enum: ['dark', 'light'] },
    language: { type: 'string', description: 'as de or pt-BR' },
    reducedMotion: { type: 'boolean' },
    signedIn: { type: 'boolean', description: "with the project's sign-ins; without it a new visitor" },
  },
  additionalProperties: false,
} as const

export function casesOf(raw: unknown): Case[] {
  let list = raw
  if (typeof raw === 'string') {
    try {
      list = JSON.parse(raw)
    } catch {
      list = undefined
    }
  }
  if (!Array.isArray(list) || list.length === 0) throw new BrowserRefused('cases must be a list of at least one case')
  if (list.length > MAX_CASES) throw new BrowserRefused(`at most ${MAX_CASES} cases a call: nothing was done`)
  return list.map((each, index) => caseOf(each, index + 1))
}

function caseOf(raw: unknown, number: number): Case {
  const wrong = (why: string) => new BrowserRefused(`case ${number}: ${why}; nothing was done`)
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw wrong('it is not an object')
  const given = raw as Record<string, unknown>
  const known = Object.keys(CASE_SCHEMA.properties)
  const unknown = Object.keys(given).find((each) => !known.includes(each))
  if (unknown !== undefined) throw wrong(`there is no ${unknown}; it has ${known.join(', ')}`)
  const text = (name: string): string | undefined => {
    const value = given[name]
    if (value === undefined || value === null || value === '') return undefined
    if (typeof value !== 'string') throw wrong(`${name} must be text`)
    return value.trim()
  }
  const flag = (name: string) => given[name] === true || given[name] === 'true'
  const side = /^(\d{2,5})\s*[x×*]\s*(\d{2,5})$/i.exec(text('size') ?? `${SIZE.width}x${SIZE.height}`)
  if (side === null) throw wrong('size must be width x height, as 390x844')
  const size = { width: Number(side[1]), height: Number(side[2]) }
  if (Object.values(size).some((each) => each < SIDES[0] || each > SIDES[1])) throw wrong(`a side of the size is ${SIDES[0]} to ${SIDES[1]} px`)
  const theme = text('theme')
  if (theme !== undefined && theme !== 'dark' && theme !== 'light') throw wrong('theme is dark or light')
  const language = text('language')
  if (language !== undefined && !isLanguage(language)) throw wrong('language must be a code, as de or pt-BR')
  const made: Omit<Case, 'name'> = { size, ...(theme !== undefined && { theme }), ...(language !== undefined && { language }), ...(flag('reducedMotion') && { reducedMotion: true as const }), ...(flag('signedIn') && { signedIn: true as const }) }
  return { name: (text('name') ?? nameOf(made)).slice(0, NAME_CHARS), ...made }
}

function nameOf({ size, theme, language, reducedMotion, signedIn }: Omit<Case, 'name'>): string {
  return [`${size.width}x${size.height}`, theme, language, reducedMotion && 'reduced motion', signedIn && 'signed in'].filter((each) => typeof each === 'string').join(' ')
}

function isLanguage(code: string): boolean {
  try {
    return Intl.getCanonicalLocales(code).length === 1
  } catch {
    return false
  }
}

/** The refs of a list are of one tab, and each case has a page of its own. */
export function refuseRefs(steps: readonly Step[]): void {
  const index = steps.findIndex((step) => [('on' in step && step.on) || '', (step.do === 'wait' && step.for !== undefined && 'on' in step.for && step.for.on) || ''].some(isRef))
  if (index !== -1) throw new BrowserRefused(`step ${index + 1}: a ref is of one tab only, the cases need a CSS or text= selector; nothing was done`)
}

interface Taken {
  cell: Cell
  faults: string[]
}

/**
 * One address in many cases as sheets of pictures (BTN-2212, `docs/browser/motion.md`). Each case is a context of its
 * own, closed at its end; a case that breaks is a line and an empty cell, the others go on.
 */
export async function gridOf(own: BrowserContext, hidden: Hidden, ask: GridAsk, guardOf: (page: Page) => Guard = () => NO_GATE, limits = { gridMs: GRID_MS, caseMs: CASE_MS }): Promise<Grid> {
  const browser = own.browser()!
  const deadline = Date.now() + limits.gridMs
  const signIns = ask.cases.some((each) => each.signedIn) ? await own.storageState().catch(() => undefined) : undefined
  const taken: Taken[] = []
  let next = 0
  const worker = async () => {
    for (let index = next++; index < ask.cases.length; index = next++) {
      const left = Math.min(limits.caseMs, deadline - Date.now())
      taken[index] = left <= 0 ? broken(ask.cases[index]!, index, 'there was no time left for it: ask for it in another call') : await take(browser, hidden, guardOf, ask, index, signIns, left)
    }
  }
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, ask.cases.length) }, worker))
  const sheets = sheetsOf(taken.map((each) => each.cell), BOX)
  const lines = taken.flatMap(({ faults, cell }) => (faults.length === 0 ? [] : [`${cell.caption[0]}: ${faults.join('; ')}`]))
  const quiet = taken.length - lines.length
  const head = `${taken.length} case${taken.length === 1 ? '' : 's'} on ${sheets.length} sheet${sheets.length === 1 ? '' : 's'}`
  return {
    pictures: await drawSheets(browser, sheets),
    text: [`${head}; ${lines.length === 0 ? 'no errors, no failed requests, no sideways scroll' : quiet === 0 ? 'each has something wrong:' : `nothing wrong in ${quiet}, the others:`}`, ...lines].join('\n'),
  }
}

type SignIns = Awaited<ReturnType<BrowserContext['storageState']>>

async function take(browser: Browser, hidden: Hidden, guardOf: (page: Page) => Guard, ask: GridAsk, index: number, signIns: SignIns | undefined, ms: number): Promise<Taken> {
  const one = ask.cases[index]!
  let context: BrowserContext | undefined
  let late = false
  const work = async (): Promise<Taken> => {
    context = await browser.newContext(optionsOf(one, signIns))
    if (late) throw new BrowserRefused('late')
    const until = Date.now() + ms
    const page = await context.newPage()
    const tab = new Tab(one.name, page, hidden, undefined, guardOf(page))
    await tab.visit(ask.url)
    const stopped = ask.steps.length === 0 ? undefined : await tab.run(ask.steps, until - Date.now())
    const { data } = await tab.shot({})
    const faults = await tab.faults()
    if (one.signedIn && signIns === undefined) faults.unshift("the project's sign-ins could not be read, so it is a new visitor's page")
    return {
      cell: { caption: [captionOf(one, index)], picture: { data, ...one.size }, part: { x: 0, y: 0, ...one.size } },
      faults: stopped === undefined ? faults : [hidden.scrub(stopped), ...faults],
    }
  }
  try {
    return (await within(work(), ms)) ?? broken(one, index, `it was not ready in ${Math.round(ms / 1000)} s`)
  } catch (error) {
    return broken(one, index, error instanceof BrowserRefused ? error.message : reasonOf(error))
  } finally {
    late = true
    if (context !== undefined) await within(context.close().catch(() => {}), CLOSE_MS)
  }
}

const captionOf = (one: Case, index: number) => `${index + 1}. ${one.name}`

function broken(one: Case, index: number, why: string): Taken {
  return { cell: { caption: [captionOf(one, index), 'no picture'], picture: undefined, part: EMPTY }, faults: [`no picture: ${why}`] }
}

function optionsOf(one: Case, signIns: SignIns | undefined): BrowserContextOptions {
  return {
    viewport: one.size,
    acceptDownloads: false,
    ...(one.theme !== undefined && { colorScheme: one.theme }),
    ...(one.language !== undefined && { locale: one.language }),
    ...(one.reducedMotion && { reducedMotion: 'reduce' as const }),
    ...(one.signedIn && signIns !== undefined && { storageState: signIns }),
  }
}
