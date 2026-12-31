import type { Frame, Page, Response } from 'playwright-core'
import { functionOf } from './in-page.js'
import { bareAddress } from './mirror-look.js'
import type { Wall } from './page-shape.js'
import { within } from './wait.js'

/** Every sign of a site in the way: a new one is a line here. A block nobody knows stays unsaid, which is better than a false word. */
const SIGNS = {
  /** A captcha a person is asked to answer, by the address of its frame. */
  widgets: [
    /^https:\/\/(www\.)?(google\.com|recaptcha\.net)\/recaptcha\//,
    /^https:\/\/([\w-]+\.)*hcaptcha\.com\//,
    /^https:\/\/challenges\.cloudflare\.com\//,
    /^https:\/\/([\w-]+\.)*(arkoselabs|funcaptcha)\.com\//,
    /^https:\/\/([\w-]+\.)*captcha-delivery\.com\//,
  ],
  /** The words of a page that refuses a browser: a sign only beside its status, which a page of rights has too. */
  pages: [
    /blocked by network security/i, // Reddit
    /Sorry, you have been blocked/i, // Cloudflare
    /Request unsuccessful\. Incapsula incident ID/i, // Imperva
    /Access Denied[\s\S]{0,500}Reference #[\da-f.]+/i, // Akamai
  ],
}
const REFUSES = new Set([403, 429])
/** A widget of an invisible check shows only its badge: nobody is asked anything. */
const INVISIBLE = /[?&#]size=invisible\b/
/** A frame a person answers in has at least this box; a widget keeps its smaller frames for itself. */
const WIDGET = { width: 140, height: 55 }
/** A widget waits for its turn hidden, see-through or far above the page; one further down the page is in the way all the same. */
const SHOWN = `(element) => {
  const box = element.getBoundingClientRect()
  return box.width >= ${WIDGET.width} && box.height >= ${WIDGET.height} && box.right + scrollX > 0 && box.bottom + scrollY > 0 && element.checkVisibility({ opacityProperty: true, visibilityProperty: true })
}`
/** A page that does not answer in this long is said to have no wall. */
const LOOK_MS = 500
const SAID = 'document.title + "\\n" + (document.body?.innerText ?? "").slice(0, 5000)'

/** Whether the site stands in the way of the tab's page: by its main document and the frames on it. */
export class WallWatch {
  now: Wall | null = null
  private answer: { address: string; status: number; challenged: boolean } | undefined

  constructor(private readonly page: Page) {
    page.on('response', (response) => this.answered(response))
  }

  async look(): Promise<Wall | null> {
    this.now = (await within(this.read().catch(() => null), LOOK_MS)) ?? null
    return this.now
  }

  private answered(response: Response): void {
    const request = response.request()
    if (!request.isNavigationRequest()) return
    try {
      if (response.frame() !== this.page.mainFrame()) return
    } catch {
      // The first request of a popup has no frame yet.
      return
    }
    // Cloudflare's own header of its challenge page.
    this.answer = { address: bareAddress(response.url()), status: response.status(), challenged: response.headers()['cf-mitigated'] === 'challenge' }
  }

  private async read(): Promise<Wall | null> {
    // Without the parameters: the challenge page adds its own to the address. Another page's answer says nothing.
    const answer = this.answer?.address === bareAddress(this.page.url()) ? this.answer : undefined
    if (answer?.challenged === true || (await this.asks())) return 'captcha'
    if (answer === undefined || !REFUSES.has(answer.status)) return null
    const said = await this.page.evaluate<string>(SAID)
    return SIGNS.pages.some((sign) => sign.test(said)) ? 'blocked' : null
  }

  private async asks(): Promise<boolean> {
    for (const frame of this.page.frames()) {
      const url = frame.url()
      if (INVISIBLE.test(url) || !SIGNS.widgets.some((sign) => sign.test(url))) continue
      if (await shown(frame).catch(() => false)) return true
    }
    return false
  }
}

/** The frame and every frame around it are on view. */
async function shown(frame: Frame): Promise<boolean> {
  for (let each = frame; each.parentFrame() !== null; each = each.parentFrame()!) {
    const element = await each.frameElement()
    if (!(await element.evaluate(functionOf<boolean>(SHOWN)))) return false
  }
  return true
}
