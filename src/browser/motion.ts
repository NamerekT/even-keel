import type { CDPSession, ElementHandle, Page } from 'playwright-core'
import { BrowserRefused } from './engine.js'
import { factsOf, momentsOf, onOneClock, progressAt, wordsOf } from './motion-facts.js'
import { at, calm, finish, HOLD, record, RELEASE, STOP, WATCH, type Seen } from './motion-page.js'
import { drawSheets, roomFor, sheetsOf, type Cell } from './sheet.js'
import { shoot } from './shots.js'
import type { Step } from './steps.js'
import { within } from './wait.js'

export const MOTION_MS = 1_000
export const MAX_MOTION_MS = 5_000
const MOST_FRAMES = 12
/** A script's movement is taken this often at most. */
const SERIES_MS = 50
const QUALITY = 80
const CALM_MS = 3_000
const ANSWER_MS = 5_000
const FIRST_FRAME_MS = 500
const AROUND = 8
const CAPTION_ANIMATIONS = 2
/** Three pictures of a desktop page side by side. */
const BOX = { width: 503, height: 500 }

export interface MotionAsk {
  /** What starts the movement; `undefined` — it goes already. */
  start: Step | undefined
  /** The way back to before it, for a run of its own for the pictures. */
  again: Step[] | undefined
  on: string | undefined
  ms: number
}

export interface Motion {
  /** The sheet; `undefined` — the text says why there is none. */
  picture: Buffer | undefined
  text: string
}

/** What the tab does for it. */
export interface MotionTab {
  page: Page
  step: (step: Step) => Promise<void>
  /** The steps with the waits between them; the reason when one failed. */
  steps: (steps: Step[]) => Promise<string | undefined>
  /** The element of the page now, or `undefined` when there is none yet. */
  find: (on: string) => Promise<ElementHandle | undefined>
  /** Runs the work with the passwords drawn as dots, in the documents that open meanwhile too. */
  covered: <T>(cdp: CDPSession, work: () => Promise<T>) => Promise<T>
}

interface Shown {
  /** On the document's timeline once `Seen.origin` is taken off. */
  wall: number
  data: Buffer
}

interface Size {
  width: number
  height: number
}

interface Area extends Size {
  x: number
  y: number
}

/**
 * One movement as numbers and a sheet of frames (BTN-2212, `docs/browser/motion.md`). The numbers come from a run in
 * which nothing is drawn for us, wherever there is a second one for the pictures.
 */
export async function motionOf(tab: MotionTab, ask: MotionAsk): Promise<Motion> {
  const cdp = await tab.page.context().newCDPSession(tab.page)
  try {
    // Without it the scripts for a new document are never run in it.
    await cdp.send('Page.enable')
    return await tab.covered(cdp, () => film(tab, cdp, ask))
  } finally {
    await within(tab.page.evaluate(STOP).catch(() => {}), ANSWER_MS)
    await cdp.detach().catch(() => {})
  }
}

async function film(tab: MotionTab, cdp: CDPSession, ask: MotionAsk): Promise<Motion> {
  // A reload and what goes already can be done once more without a way back.
  const again = ask.again ?? (ask.start === undefined || ask.start.do === 'reload' ? [] : undefined)
  const first = await run(tab, cdp, ask, again === undefined)
  const facts = factsOf(first.seen)
  const text = wordsOf(first.seen, facts)
  const view = await viewOf(tab.page)
  const area = await areaOf(tab, ask.on, first.seen, view)
  if (typeof area === 'string') return { picture: undefined, text: [...text, `no pictures: ${area}`].join('\n') }

  let cells: Cell[] | string
  if (onOneClock(first.seen)) {
    cells = await clocked(tab.page, first.seen, area, facts.span)
    text.push('the pictures: the animations stopped at each moment on one clock')
  } else if (again === undefined) {
    cells = series(first, view, area, facts.span)
    text.push('the pictures: what the page drew, by time')
  } else {
    const stopped = again.length === 0 ? undefined : await tab.steps(again)
    if (stopped !== undefined) return { picture: undefined, text: [...text, `no pictures: the way back ${stopped}`].join('\n') }
    const second = await run(tab, cdp, ask, true)
    cells = series(second, view, unionOf(area, second.seen.area, view), factsOf(second.seen).span)
    text.push('the pictures: what the page drew in a second run, by time')
  }
  if (again === undefined) text.push('there was one run for the numbers and the pictures: filming costs the page a little, so with doubts about missed frames give again, the steps back to before the movement')
  if (typeof cells === 'string') return { picture: undefined, text: [...text.filter((each) => !each.startsWith('the pictures:')), `no pictures: ${cells}`].join('\n') }
  const [picture] = await drawSheets(tab.page.context().browser()!, sheetsOf(cells, BOX))
  return { picture, text: text.join('\n') }
}

interface Run {
  seen: Seen
  shown: Shown[]
}

/** The start of the movement and what the page saw in it; with `filmed` also every picture the page drew. */
async function run(tab: MotionTab, cdp: CDPSession, ask: MotionAsk, filmed: boolean): Promise<Run> {
  const { page } = tab
  if (ask.start !== undefined) await within(page.evaluate(calm(CALM_MS)).catch(() => {}), CALM_MS + ANSWER_MS)
  const watched = ask.on === undefined ? undefined : await tab.find(ask.on)
  await watched?.scrollIntoViewIfNeeded({ timeout: ANSWER_MS }).catch(() => {})
  const { identifier } = await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: record(true) })
  const shown: Shown[] = []
  const take = ({ data, metadata, sessionId }: { data: string; metadata: { timestamp?: number }; sessionId: number }) => {
    void cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {})
    shown.push({ wall: (metadata.timestamp ?? Date.now() / 1000) * 1000, data: Buffer.from(data, 'base64') })
  }
  try {
    if (filmed) {
      cdp.on('Page.screencastFrame', take)
      const drawn = new Promise((resolve) => cdp.once('Page.screencastFrame', resolve))
      await cdp.send('Page.startScreencast', { format: 'jpeg', quality: QUALITY, everyNthFrame: 1 })
      await within(drawn, FIRST_FRAME_MS)
    }
    await answered(page.evaluate(record(ask.start === undefined)), ANSWER_MS)
    if (watched !== undefined) await watched.evaluate(WATCH)
    if (ask.start !== undefined) await tab.step(ask.start)
    const seen = await finished(page, ask.ms)
    return { seen, shown }
  } finally {
    if (filmed) {
      await cdp.send('Page.stopScreencast').catch(() => {})
      cdp.off('Page.screencastFrame', take)
    }
    await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier }).catch(() => {})
  }
}

async function answered<T>(work: Promise<T>, ms: number): Promise<T> {
  const done = await within(work.then((value) => ({ value })), ms)
  if (done === undefined) throw new BrowserRefused('the page does not answer: its script may be busy')
  return done.value
}

/** The start may open another document, which takes the recorder of the first one with it. */
async function finished(page: Page, ms: number): Promise<Seen> {
  for (let attempt = 0; attempt < 3; attempt++) {
    // Twice the time: a movement may begin at the end of the wait for it.
    const seen = await answered((page.evaluate(finish(ms)) as Promise<Seen | null>).catch((error: unknown) => (page.isClosed() ? Promise.reject(error as Error) : null)), 2 * ms + ANSWER_MS)
    if (seen !== null) return seen
    await page.waitForLoadState('domcontentloaded', { timeout: ANSWER_MS }).catch(() => {})
  }
  throw new BrowserRefused('the page keeps changing address: nothing was measured')
}

/** What of the viewport the pictures show, or why there is nothing to show. */
async function areaOf(tab: MotionTab, on: string | undefined, seen: Seen, view: Size): Promise<Area | string> {
  if (on === undefined) return unionOf(undefined, undefined, view)
  // Its ref is gone with a document the start has replaced.
  const element = await tab.find(on).catch(() => undefined)
  const box = (await element?.boundingBox().catch(() => null)) ?? undefined
  const now = box === undefined || box.width === 0 || box.height === 0 ? undefined : box
  if (now === undefined && seen.area === null) return `${on} was not on the page`
  const area = unionOf(now, seen.area, view)
  return area.width <= 0 || area.height <= 0 ? `${on} is outside the visible part of the page` : area
}

/** Of a tab in the desktop app the library knows no size: it is as large as the person's panel. */
async function viewOf(page: Page): Promise<Size> {
  return page.viewportSize() ?? answered(page.evaluate(() => ({ width: innerWidth, height: innerHeight })), ANSWER_MS)
}

/** Both areas with some room around, cut to the viewport; the whole viewport for none. */
function unionOf(one: Area | undefined, other: Area | null | undefined, view: Size): Area {
  const boxes = [one, other].filter((each) => each !== undefined && each !== null)
  if (boxes.length === 0) return { x: 0, y: 0, ...view }
  const x = Math.max(0, Math.floor(Math.min(...boxes.map((each) => each.x)) - AROUND))
  const y = Math.max(0, Math.floor(Math.min(...boxes.map((each) => each.y)) - AROUND))
  const right = Math.min(view.width, Math.ceil(Math.max(...boxes.map((each) => each.x + each.width)) + AROUND))
  const bottom = Math.min(view.height, Math.ceil(Math.max(...boxes.map((each) => each.y + each.height)) + AROUND))
  return { x, y, width: right - x, height: bottom - y }
}

/** The page's own animations stand still, and copies of them are drawn at each moment. */
async function clocked(page: Page, seen: Seen, area: Area, span: number): Promise<Cell[] | string> {
  const lines = 1 + Math.min(seen.animations.length, CAPTION_ANIMATIONS)
  const moments = momentsOf(seen, span, Math.min(MOST_FRAMES, roomFor(area, lines, BOX)))
  const cells: Cell[] = []
  try {
    await answered(page.evaluate(HOLD), ANSWER_MS)
    for (const moment of moments) {
      const time = seen.zero + moment
      await answered(page.evaluate(at(time)), ANSWER_MS)
      const picture = await shoot(page, () => page.screenshot({ type: 'jpeg', quality: QUALITY, clip: area, timeout: ANSWER_MS }))
      const caption = [`${Math.round(moment)} ms`, ...seen.animations.slice(0, CAPTION_ANIMATIONS).map((each) => progressAt(each, time))]
      const { width, height } = area
      cells.push({ caption, picture: { data: picture, width, height }, part: { x: 0, y: 0, width, height } })
    }
    return cells
  } catch {
    return 'the page changed while they were taken'
  } finally {
    await within(page.evaluate(RELEASE).catch(() => {}), ANSWER_MS)
  }
}

/** The pictures of the run at an even step; one shown again is said to be so: the page drew nothing new. Each is of the whole `view`. */
function series({ seen, shown }: Run, view: Size, area: Area, span: number): Cell[] | string {
  if (shown.length === 0) return 'the page drew nothing'
  const start = seen.origin + seen.zero
  const lastDrawn = shown.at(-1)!.wall - start
  // Something the recorder does not know, a canvas say, still moves on the pictures.
  const length = Math.max(1, seen.animations.length + seen.scripts.length === 0 ? lastDrawn : span)
  const most = Math.min(MOST_FRAMES, roomFor(area, 1, BOX))
  const count = Math.max(2, Math.min(most, Math.floor(length / SERIES_MS) + 1))
  let before: Shown | undefined
  return Array.from({ length: count }, (_, index) => {
    const moment = (length * index) / (count - 1)
    // Half a frame ahead: a picture's time is that of its showing.
    const picture = shown.findLast((each) => each.wall - start <= moment + 8) ?? shown[0]!
    const caption = `${Math.round(moment)} ms${picture === before ? ', nothing new drawn' : ''}`
    before = picture
    return { caption: [caption], picture: { data: picture.data, ...view }, part: area }
  })
}
