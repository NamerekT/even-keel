import type { Locator, Page } from 'playwright-core'
import { BrowserRefused } from './engine.js'
import type { Hidden } from './hidden.js'
import { COVER, coverGrab, coverStyle, functionOf, HOLD, MARK_BARS, SHOWN, UNCOVER, UNCOVER_GRAB, UNMARK_BARS } from './in-page.js'
import { FRAME_MS, type OwnWorld } from './own-world.js'
import type { Box, NoShot } from './place.js'
import { shoot } from './shots.js'
import { reasonOf } from './steps.js'
import { within } from './wait.js'

/** A bigger picture is scaled down before the model sees it, and one past 8000 px is refused with the whole request. */
const SHOT_SIDE = 4_000

/** A picture of a part of a view as it stands on a screen: the site is not drawn anew for it. */
export type Grab = (clip: Box) => Promise<Buffer>

export interface Shot {
  data: Buffer
  note: string
  /** What the person did in the tab since the last answer, in the page's words. */
  person?: string[]
}

/** What the pictures of a tab are taken with. */
export interface ShotDeps {
  page: Page
  world: OwnWorld
  hidden: Hidden
  limits: { stepMs: number; snapshotMs: number }
  /** A frame of the page cannot be read: every field is covered. */
  blind(): boolean
  element(on: string): Promise<Locator>
  /** `Tab.grabs`. */
  grab(): Grab | undefined
}

/** The pictures of a tab: none shows a password or a kept secret. */
export class TabShots {
  constructor(private readonly deps: ShotDeps) {}

  /** A picture of a part of what is seen, for a place the person points at. */
  async part(clip: Box): Promise<Buffer | NoShot> {
    const clear = () => this.unseen().then(() => true, () => false)
    if (!(await clear())) return 'secret'
    const grab = this.deps.grab()
    // A grab draws nothing anew, so no watcher is told of it (`shoot`).
    const taken = grab === undefined ? shoot(this.deps.page, async () => (await this.picture({ clip })).data) : this.grabbed(grab, clip)
    const data = await taken.catch(() => undefined)
    if (!(await clear())) return 'secret'
    return data ?? 'failed'
  }

  private async grabbed(grab: Grab, clip: Box): Promise<Buffer> {
    await this.deps.world.everyFrame(coverGrab(this.deps.blind()), FRAME_MS)
    try {
      return await grab(clip)
    } finally {
      await this.deps.world.everyFrame(UNCOVER_GRAB, FRAME_MS)
    }
  }

  /** Refuses a picture of a page that shows a kept secret: the text of an answer is scrubbed, a picture cannot be. */
  async unseen(): Promise<void> {
    if (!this.deps.hidden.keeps) return
    const shown = await this.deps.world.everyFrame(SHOWN, FRAME_MS)
    if (shown.some((answer) => answer === undefined || (!answer.failed && this.deps.hidden.shows(String(answer.value))))) throw new BrowserRefused('the page shows a kept secret, so there is no picture of it: read it with tab_look, where the secret is hidden')
  }

  async picture(options: { on?: string; full?: boolean; clip?: Box }): Promise<Shot> {
    const { page, world, limits } = this.deps
    await world.everyFrame(COVER, FRAME_MS)
    const common = { type: 'jpeg' as const, quality: 80, style: coverStyle(this.deps.blind()), timeout: limits.snapshotMs }
    try {
      if (options.clip !== undefined) return { data: await page.screenshot({ ...common, clip: options.clip }), note: 'a part of the tab' }
      if (options.on === undefined && options.full !== true) return { data: await page.screenshot(common), note: 'the visible part of the tab' }
      const element = options.on === undefined ? undefined : await this.deps.element(options.on)
      if (element !== undefined) {
        await element.scrollIntoViewIfNeeded({ timeout: limits.stepMs })
        await this.hold(element).catch(() => {})
      }
      // Only after the scroll: the bars and the element are placed by where the page stands.
      const bars = await within(world(MARK_BARS).catch(() => ''), FRAME_MS)
      const whole = (await page.evaluate('({ x: scrollX, y: scrollY, width: document.documentElement.scrollWidth, height: document.documentElement.scrollHeight })')) as { x: number; y: number; width: number; height: number }
      let area = { x: 0, y: 0, width: whole.width, height: whole.height }
      if (element !== undefined) {
        const box = await element.boundingBox({ timeout: limits.stepMs })
        if (box === null || box.width === 0 || box.height === 0) throw new BrowserRefused(`${options.on} is not visible`)
        area = { x: box.x + whole.x, y: box.y + whole.y, width: box.width, height: box.height }
      }
      const clip = { ...area, width: Math.min(area.width, SHOT_SIDE), height: Math.min(area.height, SHOT_SIDE) }
      const cut = clip.width < area.width || clip.height < area.height
      const note = `${options.on ?? 'the whole page'}${cut ? `, only its first ${Math.round(clip.width)}×${Math.round(clip.height)} px of ${Math.round(area.width)}×${Math.round(area.height)}` : ''}`
      // Not the element's own screenshot: it scrolls by itself, and the bars would be placed for the scroll before.
      return { data: await page.screenshot({ ...common, style: `${common.style}\n${String(bars ?? '')}`, fullPage: true, clip }), note }
    } catch (error) {
      if (error instanceof BrowserRefused) throw error
      throw new BrowserRefused(`no picture was taken: ${/Timeout/.test(String(error)) ? 'the page does not answer' : reasonOf(error)}`)
    } finally {
      await world.everyFrame(`${UNCOVER};${UNMARK_BARS}`, FRAME_MS)
    }
  }

  /** The element of a picture, the frames around it too, stays where it is (`MARK_BARS`). */
  private async hold(element: Locator): Promise<void> {
    const handle = await element.elementHandle({ timeout: this.deps.limits.stepMs })
    const mark = functionOf<void>(HOLD)
    await handle.evaluate(mark, 'it')
    for (let frame = await handle.ownerFrame(); frame !== null && frame.parentFrame() !== null; frame = frame.parentFrame()) await (await frame.frameElement()).evaluate(mark, 'over')
  }
}
