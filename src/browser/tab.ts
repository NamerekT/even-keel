import { randomUUID } from 'node:crypto'
import type { CDPSession, Dialog, Locator, Page, Request, Response } from 'playwright-core'
import { readAddress } from './address.js'
import { Drive } from './drive.js'
import { BrowserRefused } from './engine.js'
import { NO_GATE, type Guard, type Pressed } from './gate.js'
import type { Hidden } from './hidden.js'
import { CLICKED, COLLECT, COVER, coverGrab, coverLive, coverStyle, FIELD_ORIGIN, focused, functionOf, hasText, IS_FIELD, keyed, quiet, scrollPage, SHOWN, SIDEWAYS, TYPE_SECRET, UNCOVER, UNCOVER_GRAB, UNCOVER_LIVE, type Collected, type Sideways } from './in-page.js'
import { glideMs, type OpenTab } from './live.js'
import { motionOf, type Motion, type MotionAsk } from './motion.js'
import { NAME_OF } from './person-page.js'
import { Person } from './person.js'
import { ownWorld, WORLD_NAME, type OwnWorld } from './own-world.js'
import { reachesCode } from './pick-page.js'
import { Places, type PlacePage } from './pick.js'
import type { Box, NoShot } from './place.js'
import { shoot } from './shots.js'
import { changesOf, linesOf, listed, parseSnapshot, partOf, type AriaNode, type PageLine } from './snapshot.js'
import { isRef, reasonOf, stepName, type Step } from './steps.js'
import { TabFiles, type FileDeps } from './tab-files.js'
import { pause, within } from './wait.js'

const STEP_MS = 5_000
const OPEN_MS = 30_000
const ERROR_PAGE_MS = 1_000
/** A busy Windows has no socket to give for a moment (BTN-2451): nothing was sent, so the address is opened again. */
const NO_SOCKET = 'ERR_NO_BUFFER_SPACE'
const SOCKET_MS = 500
const EMPTY_ERROR = 'ERR_HTTP_RESPONSE_CODE_FAILURE'
const SNAPSHOT_MS = 10_000
const FRAME_MS = 2_000
/** The page counts as settled after this long without a change and with no request of the action's left. */
const QUIET_MS = 150
const SETTLE_MS = 3_000
/** A document on its way is waited for longer: a dev server may build the page first. */
const DOCUMENT_MS = 10_000
const POLL_MS = 100
const PAINT_MS = 1_000
/** The steps of one call: with the last wait and the answer it stays under the minute a CLI gives a call. */
const ACT_MS = 35_000
/** An answer waits this long for a file on its way; a longer one is named by a later answer. */
const DOWNLOAD_MS = 8_000
/** A download is told of a moment after the action that began it, maybe while the answer is being put together. */
const BEGUN_MS = 1_000
/** What an answer may take; the cut is named in it. */
export const LIST_CHARS = 6_000
export const CHANGES_CHARS = 3_000
const SHOWN_ERRORS = 5
const KEPT_ERRORS = 50
const ERROR_CHARS = 300
const ADDRESS_CHARS = 200
/** A bigger picture is scaled down before the model sees it, and one past 8000 px is refused with the whole request. */
const SHOT_SIDE = 4_000
const WAITED = new Set(['document', 'xhr', 'fetch', 'script'])
/** A step whose request was held has this long to end by itself once it goes on. */
const RELEASED_MS = 1_000
const CURSOR_CHARS = 40
const PRESSING_KEY = /(?:^|\+)(Enter|NumpadEnter|Space| )$/

/** What was on its way before an action: requests, and new tabs by their target. */
type Begun = ReadonlySet<Request | string>

export interface Look {
  /** One part of the page, by its ref. */
  in?: string
  /** Only the lines with every word. */
  find?: string
}

export interface Shot {
  data: Buffer
  note: string
  /** What the person did in the tab since the last answer, in the page's words. */
  person?: string[]
}

/** The library calls only a function with the element: a text that is one it would only read. */
const pressedOf = (element: Locator, source: string, timeout: number): Promise<Pressed> => element.evaluate(functionOf<Pressed>(source), undefined, { timeout })

/** What `TYPE_SECRET` says when it typed nothing. */
const NOT_TYPED: Record<string, string> = {
  moved: 'the page changed meanwhile and nothing was typed: look at it again',
  'no field': 'the element is no text field',
  closed: 'the element is not editable',
  'not taken': 'the field does not take this value: its kind is another, or the value has a line break',
}

/** The address a session named; only pages of the web: a file of the session has a way of its own (`docs/browser/files.md`). */
export function addressOf(raw: string): string {
  const read = readAddress(raw)
  if ('url' in read) return read.url
  if (read.wrong === 'empty') throw new BrowserRefused('url must be an address')
  if (read.wrong === 'unreadable') throw new BrowserRefused('url cannot be read as an address')
  throw new BrowserRefused(`the browser opens only http and https addresses, not ${read.wrong.scheme}`)
}

const placePage = (page: Page, evaluate: OwnWorld): PlacePage => ({
  isClosed: () => page.isClosed(),
  evaluate,
  // The library counts what a step would find; which element it is, only the world that kept it knows.
  reaches: async (selector, id) => (await page.locator(selector).count()) === 1 && (await evaluate(reachesCode(selector, id))) === true,
})

function originOf(url: string): string {
  try {
    return new URL(url).origin
  } catch {
    return 'null'
  }
}

/** A picture of a part of a view as it stands on a screen: the site is not drawn anew for it. */
export type Grab = (clip: Box) => Promise<Buffer>

/** One tab of a session: the page, what the session has seen of it, and what has gone wrong in it since. */
export class Tab {
  /** `OpenTab.id`. */
  readonly id = randomUUID()
  /** `OpenTab.opener`. */
  openedBy: OpenTab['opener'] = null
  /** The person opened it for themselves too, in the desktop app: only they or the agent close it. */
  lasts = false
  /** Asks the person at the tab what the page's dialog asks; `undefined` — nobody is there to ask. */
  asks: ((type: string, message: string) => Promise<boolean> | undefined) | undefined
  /**
   * How to picture the tab while a person looks at it; `undefined` — nobody does. The library's picture of a part
   * shrinks the view to that part for its time, and the person sees the window behind it (BTN-2643).
   */
  grabs: (() => Grab | undefined) | undefined
  usedAt = Date.now()
  /** Channels open on it (`Browsers.watch`). */
  watchers = 0
  /** The theme it answers the site with (BTN-2441); `null` — the browser's own. */
  private dark: boolean | null = null
  private readonly resizes = new Set<() => void>()
  private seen: PageLine[] | undefined
  private address = ''
  private readonly errors = new Map<string, number>()
  private readonly notes: string[] = []
  private readonly running = new Set<Request>()
  readonly files: TabFiles
  /** Who drives it now, a person or the agent. */
  readonly drive: Drive
  readonly person: Person
  readonly places: Places
  /** Where the passwords are read and covered, out of reach of the page's globals. */
  private readonly world: OwnWorld
  /** The secrets the steps typed and the files they attached since the last answer, in words. */
  private readonly given: string[] = []
  private blind = false
  /** The document came since the session last saw the page: its changes are the whole of it. */
  private fresh = false
  private broken = false
  /** An address was given up since the steps began: it may have been a file, told of a moment later. */
  private dropped = false

  constructor(
    readonly name: string,
    readonly page: Page,
    private readonly hidden: Hidden,
    /** Shorter ones for tests of what never comes. */
    private readonly limits = { stepMs: STEP_MS, snapshotMs: SNAPSHOT_MS, settleMs: SETTLE_MS, documentMs: DOCUMENT_MS, actMs: ACT_MS },
    readonly guard: Guard = NO_GATE,
    /** None — the tab saves no download and takes no file of a person: a page of a grid. */
    files?: FileDeps,
  ) {
    page.on('request', (request) => WAITED.has(request.resourceType()) && this.running.add(request))
    page.on('requestfinished', (request) => this.running.delete(request))
    page.on('requestfailed', (request) => {
      this.running.delete(request)
      const why = request.failure()?.errorText ?? 'failed'
      if (why === 'net::ERR_ABORTED') this.dropped ||= request.isNavigationRequest()
      else this.failed(`${request.method()} ${request.url()}: ${why}`)
    })
    page.on('response', (response) => {
      if (response.status() >= 400 && !response.url().endsWith('/favicon.ico')) this.failed(`${response.status()} for ${response.request().method()} ${response.url()}`)
    })
    page.on('console', (message) => {
      // The failed request is told by itself.
      if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) this.error(`console error: ${message.text()}`)
    })
    page.on('pageerror', (error) => this.error(`page error: ${error.message}`))
    page.on('dialog', (dialog) => void this.answer(dialog))
    this.files = new TabFiles(name, page, guard, files)
    this.drive = new Drive(guard)
    this.person = new Person({ page, hidden, guard, drive: this.drive, collect: () => this.collect() })
    this.world = ownWorld(page)
    this.places = new Places({ page: placePage(page, this.world), hidden, collect: () =>this.collect(), shot: (clip) => this.part(clip) })
    page.on('close', () => this.drive.close())
    page.on('crash', () => {
      this.broken = true
      this.drive.close()
    })
  }

  private async answer(dialog: Dialog): Promise<void> {
    const [type, said] = [dialog.type(), JSON.stringify(dialog.message())]
    const leaving = type === 'beforeunload'
    const asked = this.asks?.(type, dialog.message())
    const yes = asked === undefined ? leaving : await asked.catch(() => leaving)
    if (!leaving) this.note(asked === undefined ? `${type} dialog dismissed: ${said}` : `the person answered a ${type} dialog with ${yes ? 'OK' : 'Cancel'}: ${said}`)
    if (leaving && !yes) this.person.stays()
    await (yes ? dialog.accept() : dialog.dismiss()).catch(() => {})
  }

  /** `prefers-color-scheme` of the site, without a reload; `null` — back to the browser's own. */
  async paint(dark: boolean | null): Promise<void> {
    if (dark === this.dark) return
    this.dark = dark
    const colorScheme = dark === null ? null : dark ? 'dark' : 'light'
    // A page a dialog or a long script holds does not answer: nobody waits for its colours.
    await within(this.page.emulateMedia({ colorScheme }).catch(() => {}), PAINT_MS)
  }

  /** Tells that the page got another size, and not from who watches it; the returned function ends it. */
  onResized(listener: () => void): () => void {
    this.resizes.add(listener)
    return () => this.resizes.delete(listener)
  }

  resized(): void {
    for (const each of [...this.resizes]) each()
  }

  /** Nobody waits for the tab any more: a call of it that waits for a person ends. */
  abandon(): void {
    this.guard.close()
    this.drive.close()
  }

  /** Something the next answer says once, such as a new tab the page opened. */
  note(text: string): void {
    this.notes.push(text)
  }

  get closed(): boolean {
    return this.broken || this.page.isClosed()
  }

  /** The tab in a list of tabs. */
  async line(): Promise<string> {
    const { label } = this.person
    return `${this.name}${label === null ? '' : ` (the person calls it ${JSON.stringify(label)})`}: ${this.shown(this.page.url())}${await this.title()}`
  }

  async open(url: string): Promise<string> {
    await this.visit(url)
    return this.whole()
  }

  /** Opens the address and waits for the page, without reading it. */
  visit(url: string): Promise<void> {
    return this.drive.working(() => this.arrive(url))
  }

  private async arrive(url: string): Promise<void> {
    await this.guard.ready
    await this.free()
    await this.drive.free()
    const since = this.begun()
    const files = this.files.begun
    let failure: string | undefined
    let status: number | undefined
    const answered = (response: Response) => {
      if (response.request().isNavigationRequest() && response.frame() === this.page.mainFrame()) status = response.status()
    }
    this.guard.begin()
    for (let attempt = 0; attempt < 3; attempt++) {
      this.page.on('response', answered)
      try {
        await this.clocked(this.page.goto(url, { waitUntil: 'domcontentloaded', timeout: 0 }), OPEN_MS)
        failure = undefined
        break
      } catch (error) {
        const refused = this.guard.refusal()
        // The page before it stays in the tab.
        if (refused !== undefined) {
          this.guard.settled()
          throw new BrowserRefused(`${this.shown(url)} did not open: ${refused}`)
        }
        // The address gave a file, and the page before it stays in the tab.
        if (/Download is starting/.test(String(error))) {
          await this.files.began(files, BEGUN_MS)
          await this.files.downloaded(DOWNLOAD_MS)
          failure = undefined
          break
        }
        const interrupted = /interrupted by another navigation/.test(String(error))
        failure = interrupted ? 'another address opened meanwhile' : /Timeout/.test(String(error)) ? `no answer in ${OPEN_MS / 1000} s` : reasonOf(error)
        // The browser's own error page comes a moment after the failure and would interrupt the next address.
        if (failure.startsWith('ERR_')) await this.page.waitForURL(/^chrome-error:/, { waitUntil: 'commit', timeout: ERROR_PAGE_MS }).catch(() => {})
        if (!interrupted && failure !== NO_SOCKET) break
        // An attempt made at once would be interrupted by the one before it.
        await pause(interrupted ? POLL_MS * 2 : SOCKET_MS)
      } finally {
        this.page.off('response', answered)
      }
    }
    // The browser puts its own page in the place of an error answer without a body.
    if (failure === EMPTY_ERROR && status !== undefined) failure = `it answered ${status} with an empty page`
    this.guard.settled()
    if (failure !== undefined) {
      this.seen = undefined
      throw new BrowserRefused(`${this.shown(url)} did not open: ${failure}`)
    }
    await this.settle(since)
    this.notCome(since)
    this.late()
  }

  async look(what: Look): Promise<string> {
    await this.free()
    if (what.in === undefined && what.find === undefined) return this.whole()
    const nodes = await this.read()
    let part: AriaNode[] = nodes
    if (what.in !== undefined) {
      const found = partOf(nodes, what.in)
      if (found === undefined) throw new BrowserRefused(`there is no element ${what.in} now: look at the page again`)
      part = [found]
    }
    let lines = linesOf(part, { urls: true, whole: true })
    const words = (what.find ?? '').toLowerCase().split(/\s+/).filter((each) => each !== '')
    if (words.length > 0) lines = lines.filter(({ text }) => words.every((word) => text.toLowerCase().includes(word)))
    if (lines.length === 0) return `${await this.head()}\nnothing ${what.in === undefined ? 'on the page' : `in ${what.in}`}${words.length === 0 ? '' : ` with ${JSON.stringify(what.find)}`}`
    return [await this.head(), listed(lines, LIST_CHARS, 'narrow it with in or find'), ...this.told()].join('\n')
  }

  /** The steps in order up to the first that fails, then what changed on the page. */
  async act(steps: Step[]): Promise<{ text: string; failed: boolean }> {
    await this.free()
    if (this.seen === undefined) await this.remember()
    this.given.length = 0
    this.dropped = false
    const files = this.files.begun
    const stopped = await this.run(steps)
    if (this.dropped && stopped === undefined) await this.files.began(files, BEGUN_MS)
    await this.files.downloaded(DOWNLOAD_MS)
    const text = await this.changes()
    return { text: [...(stopped === undefined ? [] : [this.hidden.scrub(stopped)]), ...this.given, text].join('\n'), failed: stopped !== undefined }
  }

  /** The steps in order; why it stopped, not yet scrubbed, when one of them failed. */
  run(steps: Step[], ms = this.limits.actMs): Promise<string | undefined> {
    return this.drive.working(() => this.steps(steps, ms))
  }

  private async steps(steps: Step[], ms: number): Promise<string | undefined> {
    const since = this.begun()
    const deadline = Date.now() + ms - this.guard.heldMs()
    let stopped: string | undefined
    for (const [index, step] of steps.entries()) {
      try {
        await this.drive.free()
        // A person's answer takes as long as it takes: only the steps' own time counts.
        const left = deadline + this.guard.heldMs() - Date.now()
        if (left <= 0) throw new BrowserRefused(`the steps of one call have ${Math.round(ms / 100) / 10} s in all: go on with the rest in another call`)
        // A password typed now must be known before the page can show it another way.
        await this.step(step, left).finally(() => this.collect())
        if (index < steps.length - 1) await this.settle(since)
        const refused = this.guard.refusal()
        if (refused !== undefined) throw new BrowserRefused(refused)
      } catch (error) {
        const why = error instanceof BrowserRefused ? error.message : reasonOf(error)
        const rest = steps.length - index - 1
        stopped = `stopped at step ${index + 1} of ${steps.length} (${stepName(step)}): ${why}.${index === 0 ? '' : ` Done before it: ${index}.`}${rest === 0 ? '' : ` Not done: ${rest}.`}`
        break
      }
    }
    await this.settle(since)
    this.notCome(since)
    this.guard.settled()
    // Refused after the last step was done, while the page settled.
    const refused = this.guard.refusal()
    if (refused === undefined) return stopped
    return stopped === undefined ? `step ${steps.length} of ${steps.length} (${stepName(steps.at(-1)!)}): ${refused}` : `${stopped} Then: ${refused}`
  }

  /** A movement as numbers and a sheet of its frames (`motion.ts`). */
  motion(ask: MotionAsk): Promise<Motion> {
    return this.drive.working(() => this.film(ask))
  }

  private async film(ask: MotionAsk): Promise<Motion> {
    await this.free()
    await this.drive.free()
    const deadline = Date.now() + this.limits.actMs - this.guard.heldMs()
    const left = () => Math.max(deadline + this.guard.heldMs() - Date.now(), 1)
    try {
      await this.unseen()
      const { picture, text } = await motionOf(
        {
          page: this.page,
          step: async (step) => {
            const failed = (why: string) => new BrowserRefused(`the start (${stepName(step)}) failed: ${why}`)
            await this.step(step, left()).catch((error: unknown) => {
              throw failed(error instanceof BrowserRefused ? error.message : reasonOf(error))
            })
            const refused = this.guard.refusal()
            if (refused !== undefined) throw failed(refused)
          },
          steps: (steps) => this.run(steps, left()),
          find: async (on) => {
            const element = await this.element(on)
            if ((await element.count()) === 0) return undefined
            return element.elementHandle({ timeout: this.limits.stepMs })
          },
          covered: (cdp, work) => this.covered(cdp, work),
        },
        ask,
      )
      await this.collect()
      if (picture !== undefined) await this.unseen()
      this.late()
      return { picture, text: this.hidden.scrub([text, ...this.told()].join('\n')) }
    } catch (error) {
      throw new BrowserRefused(this.hidden.scrub(error instanceof BrowserRefused ? error.message : `the movement was not taken: ${this.closed ? 'the tab is closed' : reasonOf(error)}`))
    } finally {
      this.guard.settled()
    }
  }

  /** What is wrong with the page as it stands: the errors since the last answer and a sideways scroll. */
  async faults(): Promise<string[]> {
    await this.collect()
    const wide = (await within(this.page.evaluate(SIDEWAYS).catch(() => null), FRAME_MS)) as Sideways | null | undefined
    const sideways = wide === null || wide === undefined ? [] : [`scrolls sideways: ${wide.width} px in ${wide.view}${wide.name === null ? '' : `, from ${this.hidden.scrub(wide.name)}`}`]
    return [...sideways, ...this.told()]
  }

  async shot(options: { on?: string; full?: boolean }): Promise<Shot> {
    await this.free()
    await this.collect()
    await this.unseen()
    const shot = await shoot(this.page, () => this.picture(options))
    // The page may have come to show it while the picture was taken.
    await this.unseen()
    return { ...shot, person: this.person.told() }
  }

  /** A picture of a part of what is seen, for a place the person points at. */
  private async part(clip: Box): Promise<Buffer | NoShot> {
    const clear = () => this.unseen().then(() => true, () => false)
    if (!(await clear())) return 'secret'
    const grab = this.grabs?.()
    // A grab draws nothing anew, so no watcher is told of it (`shoot`).
    const taken = grab === undefined ? shoot(this.page, async () => (await this.picture({ clip })).data) : this.grabbed(grab, clip)
    const data = await taken.catch(() => undefined)
    if (!(await clear())) return 'secret'
    return data ?? 'failed'
  }

  private async grabbed(grab: Grab, clip: Box): Promise<Buffer> {
    await this.world.everyFrame(coverGrab(this.blind), FRAME_MS)
    try {
      return await grab(clip)
    } finally {
      await this.world.everyFrame(UNCOVER_GRAB, FRAME_MS)
    }
  }

  /** Refuses a picture of a page that shows a kept secret: the text of an answer is scrubbed, a picture cannot be. */
  private async unseen(): Promise<void> {
    if (!this.hidden.keeps) return
    const shown = await this.world.everyFrame(SHOWN, FRAME_MS)
    if (shown.some((answer) => answer === undefined || (!answer.failed && this.hidden.shows(String(answer.value))))) throw new BrowserRefused('the page shows a kept secret, so there is no picture of it: read it with tab_look, where the secret is hidden')
  }

  private async picture(options: { on?: string; full?: boolean; clip?: Box }): Promise<Shot> {
    await this.world.everyFrame(COVER, FRAME_MS)
    const common = { type: 'jpeg' as const, quality: 80, style: coverStyle(this.blind), timeout: this.limits.snapshotMs }
    try {
      if (options.clip !== undefined) return { data: await this.page.screenshot({ ...common, clip: options.clip }), note: 'a part of the tab' }
      if (options.on === undefined && options.full !== true) return { data: await this.page.screenshot(common), note: 'the visible part of the tab' }
      const page = (await this.page.evaluate('({ x: scrollX, y: scrollY, width: document.documentElement.scrollWidth, height: document.documentElement.scrollHeight })')) as { x: number; y: number; width: number; height: number }
      let area = { x: 0, y: 0, width: page.width, height: page.height }
      if (options.on !== undefined) {
        const element = await this.element(options.on)
        await element.scrollIntoViewIfNeeded({ timeout: this.limits.stepMs })
        const box = await element.boundingBox({ timeout: this.limits.stepMs })
        if (box === null || box.width === 0 || box.height === 0) throw new BrowserRefused(`${options.on} is not visible`)
        if (box.width <= SHOT_SIDE && box.height <= SHOT_SIDE) return { data: await element.screenshot(common), note: options.on }
        area = { x: box.x + page.x, y: box.y + page.y, width: box.width, height: box.height }
      }
      const clip = { ...area, width: Math.min(area.width, SHOT_SIDE), height: Math.min(area.height, SHOT_SIDE) }
      const cut = clip.width < area.width || clip.height < area.height
      const note = `${options.on ?? 'the whole page'}${cut ? `, only its first ${Math.round(clip.width)}×${Math.round(clip.height)} px of ${Math.round(area.width)}×${Math.round(area.height)}` : ''}`
      return { data: await this.page.screenshot({ ...common, fullPage: true, clip }), note }
    } catch (error) {
      if (error instanceof BrowserRefused) throw error
      throw new BrowserRefused(`no picture was taken: ${/Timeout/.test(String(error)) ? 'the page does not answer' : reasonOf(error)}`)
    } finally {
      await this.world.everyFrame(UNCOVER, FRAME_MS)
    }
  }

  async close(): Promise<void> {
    await within(this.page.close().catch(() => {}), SETTLE_MS)
  }

  private async covered<T>(cdp: CDPSession, work: () => Promise<T>): Promise<T> {
    await this.collect()
    const { identifier } = await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: coverLive(this.blind), worldName: WORLD_NAME })
    try {
      await this.world.everyFrame(coverLive(this.blind), FRAME_MS)
      return await work()
    } finally {
      await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier }).catch(() => {})
      await this.world.everyFrame(UNCOVER_LIVE, FRAME_MS)
    }
  }

  private async step(step: Step, left: number): Promise<void> {
    const timeout = this.limits.stepMs
    const load = { waitUntil: 'domcontentloaded' as const, timeout: 0 }
    const loadMs = Math.min(OPEN_MS, left)
    switch (step.do) {
      case 'click': {
        const element = await this.element(step.on)
        this.guard.begin()
        await this.guard.press(await pressedOf(element, CLICKED, timeout))
        return this.does(() => element.click({ timeout }), step.do, element)
      }
      case 'attach': {
        const element = await this.element(step.on)
        this.guard.begin()
        const press = async () => {
          await this.guard.press(await pressedOf(element, CLICKED, timeout))
          await this.does(() => element.click({ timeout }), step.do, element)
        }
        return void this.given.push(this.hidden.scrub(await this.files.attach(element, step.files, press, timeout)))
      }
      case 'hover': {
        const element = await this.element(step.on)
        await this.point(element, step.do, false)
        return element.hover({ timeout })
      }
      case 'type': {
        if ('secret' in step) return this.secret(step, timeout)
        const element = await this.element(step.on)
        this.guard.begin()
        return this.does(() => element.fill(step.text, { timeout }), step.do, element)
      }
      case 'select': {
        const element = await this.element(step.on)
        this.guard.begin()
        return this.does(() => element.selectOption(step.text, { timeout }), step.do, element)
      }
      case 'press': {
        const element = step.on === undefined ? undefined : await this.element(step.on)
        this.guard.begin()
        const key = PRESSING_KEY.exec(step.key)?.[1]
        if (key !== undefined) await this.pressing(element, key.endsWith('Enter'), timeout)
        return this.does(() => (element === undefined ? this.page.keyboard.press(step.key) : element.press(step.key, { timeout })), step.do, element, step.key)
      }
      case 'scroll':
        return 'on' in step ? (await this.element(step.on)).scrollIntoViewIfNeeded({ timeout }) : void (await this.page.evaluate(scrollPage(step.to)))
      case 'back':
        this.guard.begin()
        if ((await this.clocked(this.page.goBack(load), loadMs)) === null && this.page.url() === this.address) throw new BrowserRefused('there is no page to go back to')
        return
      case 'reload':
        this.guard.begin()
        return void (await this.clocked(this.page.reload(load), loadMs))
      case 'wait':
        return this.wait({ ...step, ms: Math.min(step.ms, left) })
    }
  }

  /**
   * Types a kept secret by its name (BTN-2210, `docs/browser/secrets.md`). The element is held as it is now, with its
   * document: a page that goes elsewhere meanwhile, or gives the focus to another field, gets nothing.
   */
  private async secret(step: { on: string; secret: string }, timeout: number): Promise<void> {
    const handle = await (await this.element(step.on)).elementHandle({ timeout })
    if (!(await handle.evaluate(functionOf<boolean>(IS_FIELD)))) throw new BrowserRefused(NOT_TYPED['no field']!)
    await handle.waitForElementState('editable', { timeout })
    const origin = await handle.evaluate(functionOf<string>(FIELD_ORIGIN))
    if (!/^https?:/.test(origin)) throw new BrowserRefused('the field is in a frame that has no address of its own: a secret is typed only on a known one')
    this.guard.begin()
    const value = await this.guard.secret(step.secret, origin, originOf(this.page.url()) !== origin)
    this.hidden.keep(value)
    // The person may have taken the tab while the yes was awaited.
    await this.point(await this.element(step.on), 'type', true)
    await this.drive.free()
    const said = await within(handle.evaluate(functionOf<string | null>(TYPE_SECRET), { origin, value }).catch(() => 'moved'), timeout)
    if (said === undefined) throw new BrowserRefused('the page does not answer: look whether the secret was typed')
    if (said !== null) throw new BrowserRefused(this.closed ? 'the tab is closed' : NOT_TYPED[said] ?? NOT_TYPED.moved!)
    this.given.push(`typed the secret ${step.secret} on ${origin}`)
  }

  /** The yes for the button a key presses: the element's own, or that of the focused element of whichever frame has it. */
  private async pressing(element: Locator | undefined, enter: boolean, timeout: number): Promise<void> {
    if (element !== undefined) return this.guard.press(await pressedOf(element, keyed(enter), timeout))
    const found = await Promise.all(this.page.frames().map((frame) => within(frame.evaluate(focused(enter)).catch(() => null), FRAME_MS)))
    for (const each of found) if (each !== null && each !== undefined) await this.guard.press(each as Pressed)
  }

  /** The step itself, once its cursor stands at the element and the tab is the agent's: a person may have taken it while the element was sought or a yes awaited. */
  private async does(work: () => Promise<unknown>, act: Step['do'], element: Locator | undefined, key?: string): Promise<void> {
    await this.point(element, act, true, key)
    await this.drive.free()
    this.guard.acting(true)
    try {
      await this.through(work())
    } finally {
      this.guard.acting(false)
    }
  }

  /** Shows whoever watches where the step acts, and lets the drawn cursor get there; nobody watches — nothing is asked of the page. */
  private async point(element: Locator | undefined, act: Step['do'], pressed: boolean, key?: string): Promise<void> {
    if (this.watchers === 0) return
    const before = this.drive.cursor
    if (element === undefined) {
      if (before !== null) this.drive.point({ x: before.x, y: before.y, act, name: key ?? null }, pressed)
      return
    }
    const timeout = FRAME_MS
    // The step itself says what is wrong with the element.
    const box = await element.scrollIntoViewIfNeeded({ timeout }).then(() => element.boundingBox({ timeout })).catch(() => null)
    if (box === null) return
    const name = key ?? (await element.evaluate(functionOf<string | null>(NAME_OF), undefined, { timeout }).catch(() => null))
    const to = { x: box.x + box.width / 2, y: box.y + box.height / 2, act, name: name === null ? null : this.hidden.scrub(name).slice(0, CURSOR_CHARS) }
    this.drive.point(to)
    await pause(glideMs(before, to))
    if (pressed) this.drive.point(to, true)
  }

  /**
   * A step of the library whose request a person may hold: the library waits for the page the step opens and gives up on
   * it by its own clock, though the press itself was done.
   */
  private async through(work: Promise<unknown>): Promise<void> {
    const ended = work.then(() => undefined, (error: unknown) => ({ error }))
    let held = false
    for (;;) {
      const now = held ? await within(ended.then((failure) => ({ failure })), RELEASED_MS) : await Promise.race([ended.then((failure) => ({ failure })), this.guard.whenHeld().then(() => undefined)])
      if (now !== undefined) {
        if (now.failure === undefined || (held && /Timeout \d+ms exceeded/.test(String(now.failure.error)))) return
        throw now.failure.error
      }
      if (held && !this.guard.held) return
      held = true
      await this.guard.whenFree()
    }
  }

  /** The work, given up after `ms` of its own: the time a person takes to answer does not count. */
  private async clocked<T>(work: Promise<T>, ms: number): Promise<T> {
    const ended = work.then((value) => ({ value }), (error: unknown) => ({ error }))
    const until = Date.now() + ms - this.guard.heldMs()
    for (;;) {
      const left = until + this.guard.heldMs() - Date.now()
      const now = this.guard.held ? await Promise.race([ended, this.guard.whenFree().then(() => undefined)]) : await within(ended, Math.max(left, 0))
      if (now !== undefined) {
        if ('error' in now) throw now.error
        return now.value
      }
      if (!this.guard.held && until + this.guard.heldMs() <= Date.now()) throw new Error(`Timeout ${ms}ms exceeded`)
    }
  }

  /** Before a call reads or presses: what its tab waits for from before is answered, and a refusal of it is told, not blamed on this call. */
  private async free(): Promise<void> {
    await this.guard.whenFree()
    this.late()
  }

  private late(): void {
    const refused = this.guard.refusal()
    if (refused !== undefined) this.note(refused)
  }

  private async element(on: string): Promise<Locator> {
    if (!isRef(on)) return this.page.locator(on)
    const found = this.page.locator(`aria-ref=${on}`)
    // A ref lives until the next list: the library would wait the whole timeout for one that is gone.
    if ((await found.count().catch(() => 0)) === 0) throw new BrowserRefused(`there is no element ${on} now: the page changed, look at it again`)
    return found
  }

  private async wait(step: Extract<Step, { do: 'wait' }>): Promise<void> {
    if (step.for === undefined) return void (await pause(step.ms))
    const wanted = step.for
    const deadline = Date.now() + step.ms
    const seconds = Math.round(step.ms / 100) / 10
    if ('on' in wanted) {
      return (await this.element(wanted.on)).waitFor({ state: 'visible', timeout: Math.max(step.ms, 1) }).catch((error: unknown) => {
        throw /Timeout/.test(String(error)) ? new BrowserRefused(`it did not appear in ${seconds} s`) : error
      })
    }
    const shows = async (text: string) => (await Promise.all(this.page.frames().map((frame) => within(frame.evaluate(hasText(text)).catch(() => false), FRAME_MS)))).includes(true)
    for (;;) {
      if ('url' in wanted ? this.page.url().includes(wanted.url) : 'text' in wanted ? await shows(wanted.text) : !(await shows(wanted.gone))) return
      if (this.closed) throw new BrowserRefused('the tab is closed')
      if (Date.now() >= deadline) throw new BrowserRefused(`${'url' in wanted ? 'the address did not come' : 'text' in wanted ? 'the text did not appear' : 'the text did not disappear'} in ${seconds} s`)
      await pause(POLL_MS)
    }
  }

  /** What is on its way already: an action does not wait for it. */
  private begun(): Begun {
    return new Set([...this.running, ...this.guard.opening])
  }

  private opening(since: Begun): boolean {
    return [...this.guard.opening].some((target) => !since.has(target))
  }

  /** Told of by its name once it comes (`note`). */
  private notCome(since: Begun): void {
    if (this.opening(since)) this.note('the page is opening a new tab that has not come yet: look at tab_list later')
  }

  /** Waits for what an action started: its requests and new tabs, then a document that stopped changing. */
  private async settle(since: Begun): Promise<void> {
    const started = Date.now() - this.guard.heldMs()
    const waiting = () => [...this.running].filter((request) => !since.has(request))
    const left = () => started + this.guard.heldMs() + (this.opening(since) || waiting().some((request) => request.isNavigationRequest() && request.frame() === this.page.mainFrame()) ? this.limits.documentMs : this.limits.settleMs) - Date.now()
    while (left() > 0 && !this.closed) {
      await this.guard.whenFree()
      const calm = await within(this.page.evaluate(quiet(QUIET_MS, Math.max(left(), QUIET_MS))).then(() => true, () => false), left())
      if (calm === true && waiting().length === 0 && !this.opening(since)) return
      if (calm !== true) await pause(POLL_MS / 2)
    }
  }

  /** The passwords of every frame, to be hidden from now on, and whether the document is one not looked at yet. */
  async collect(): Promise<void> {
    let blind = false
    for (const answer of await this.world.everyFrame(COLLECT, FRAME_MS)) {
      if (answer === undefined || answer.failed) {
        blind = true
        continue
      }
      const found = answer.value as Collected
      found.values.forEach((value) => this.hidden.add(value))
      if (found.fresh && answer.main) this.fresh = true
    }
    this.blind = blind
  }

  private async read(): Promise<AriaNode[]> {
    await this.collect()
    let blind = this.blind
    for (let attempt = 0; ; attempt++) {
      try {
        const raw = await this.page.ariaSnapshot({ mode: 'ai', timeout: this.limits.snapshotMs })
        await this.collect()
        blind ||= this.blind
        return parseSnapshot(raw, (text) => this.hidden.scrub(text), blind)
      } catch (error) {
        if (this.closed) throw new BrowserRefused(this.broken ? 'the page crashed: open the address again' : 'the tab is closed')
        if (/Timeout/.test(String(error))) throw new BrowserRefused('the page does not answer: its script may be busy; if it stays so, close the tab')
        if (attempt >= 3) throw new BrowserRefused('the page keeps changing address: look again in a moment')
        await pause(POLL_MS)
      }
    }
  }

  /** The list the next changes are told against. */
  private async remember(whole = true): Promise<PageLine[]> {
    const nodes = await this.read()
    if (whole) this.fresh = false
    this.address = this.page.url()
    return (this.seen = linesOf(nodes))
  }

  private async whole(): Promise<string> {
    const lines = await this.remember()
    await this.files.downloaded(BEGUN_MS)
    return [await this.head(), lines.length === 0 ? 'the page is empty' : listed(lines, LIST_CHARS), ...this.told()].join('\n')
  }

  private async changes(): Promise<string> {
    const before = this.seen ?? []
    const from = this.address
    const lines = await this.remember(false)
    await this.files.downloaded(BEGUN_MS)
    const moved = this.address === from ? [] : [`address: ${this.shown(this.address)}${await this.title()}`]
    const all = () => (lines.length === 0 ? 'the page is empty' : listed(lines, LIST_CHARS))
    if (this.fresh) {
      this.fresh = false
      return [...(moved.length === 0 ? [`address: ${this.shown(this.address)}`] : moved), 'a new page:', all(), ...this.told()].join('\n')
    }
    const { added, gone, changed } = changesOf(before, lines)
    const marked = [...changed.map((line) => ({ ...line, text: `~ ${line.text}` })), ...added.map((line) => ({ ...line, text: `+ ${line.text}` })), ...gone.map((line) => ({ ...line, text: `- ${line.text}` }))]
    const told = this.told()
    if (marked.length === 0) return [...moved, `nothing${moved.length === 0 ? '' : ' else'} changed in the list`, ...told].join('\n')
    const size = marked.reduce((sum, line) => sum + line.text.length, 0)
    // A page drawn anew by its script: the list itself is shorter than what came and went.
    if (size > lines.reduce((sum, line) => sum + line.text.length, 0) && marked.length > lines.length) return [...moved, 'most of the page changed, it is now:', all(), ...told].join('\n')
    return [...moved, listed(marked, CHANGES_CHARS, 'look at the page for the rest'), ...told].join('\n')
  }

  private async head(): Promise<string> {
    return `tab ${this.name}: ${this.shown(this.page.url())}${await this.title()}`
  }

  private async title(): Promise<string> {
    const title = (await within(this.page.title().catch(() => ''), FRAME_MS)) ?? ''
    return title === '' ? '' : ` ${JSON.stringify(this.hidden.scrub(title).slice(0, ADDRESS_CHARS))}`
  }

  private shown(url: string): string {
    const text = this.hidden.scrub(url)
    return text.length <= ADDRESS_CHARS ? text : `${text.slice(0, ADDRESS_CHARS)}…`
  }

  private failed(what: string): void {
    this.error(`request failed: ${what}`)
  }

  private error(text: string): void {
    const known = this.errors.get(text)
    if (known !== undefined || this.errors.size < KEPT_ERRORS) this.errors.set(text, (known ?? 0) + 1)
  }

  /** The errors and notes since the last answer, each told once. */
  private told(): string[] {
    // Cut only after the scrub: a cut through a password would leave a part of it.
    const clean = (text: string) => {
      const said = this.hidden.scrub(text).replace(/\s+/g, ' ')
      return said.length > ERROR_CHARS ? `${said.slice(0, ERROR_CHARS)}…` : said
    }
    const errors = [...this.errors].map(([text, times]) => `${clean(text)}${times === 1 ? '' : ` (${times} times)`}`)
    const notes = [...this.notes.splice(0), ...this.files.told()].map(clean)
    this.errors.clear()
    const cut = errors.length - SHOWN_ERRORS
    return [...this.person.told(), ...notes, ...errors.slice(0, SHOWN_ERRORS), ...(cut > 0 ? [`… ${cut} more errors not shown`] : [])]
  }
}
