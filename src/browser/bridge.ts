import type { ConnectOverCDPTransport } from 'playwright-core'
import { LIMITS } from './pipe.js'

type Params = Record<string, unknown>

/** One page as the desktop app holds it: the debugger of its view, whose own events come without a session. */
export interface BridgedPage {
  send(method: string, params?: Params, session?: string): Promise<unknown>
  listen(on: (method: string, params: Params, session: string | undefined) => void): void
  close(): void
}

export interface BridgeDeps {
  /** As a browser names itself: `Chrome/152.0.0.0`. */
  product: string
  userAgent: string
  /** Makes a page, which its owner then `add`s; `scratch` — of a context of its own, that nobody sees. The page's target. */
  create(scratch: boolean): Promise<string>
  cancelDownload(guid: string): void
}

interface Known {
  page: BridgedPage
  target: string
  opener: string | undefined
  context: string
  /** The session the library has for the page itself. */
  root: string
  /** The library was told of it. */
  told: boolean
  /** Its frames of other processes and its workers, and the further sessions the library asked for. */
  children: Set<string>
}

interface Message {
  id: number
  method: string
  params?: Params
  sessionId?: string
}

const PERSON = 'person'
/** What a session of a page may ask of `Target`: nothing that leads to another page. */
const OWN_TARGETS = new Set(['Target.setAutoAttach', 'Target.getTargetInfo', 'Target.detachFromTarget'])

/**
 * A browser for Playwright out of the pages the desktop app gives it (BTN-2365, `docs/browser/app.md`). The app's
 * debugger speaks for one page and knows no browser, so its part of the protocol is answered here, and what was not
 * added does not exist: neither the hub's own page nor a person's tab. It is handed to `connectOverCDP` as a transport:
 * there is no port to find.
 */
export class BrowserBridge implements ConnectOverCDPTransport {
  onmessage?: (message: object) => void
  onclose?: (reason?: string) => void
  private readonly pages = new Map<string, Known>()
  /** Every session of the library but those of the browser itself. */
  private readonly sessions = new Map<string, { of: Known; real: string | undefined; further?: boolean }>()
  private readonly browsers = new Set<string>()
  private readonly discovering = new Set<string | undefined>()
  private readonly adding = new Set<Promise<unknown>>()
  /** The requests held for the gate, by the names it has for them. */
  private readonly held = new Map<string, { of: Known; session: string | undefined; request: string }>()
  /** The browser session that decides what the pages send, with its patterns. */
  private gate: { session: string | undefined; params: Params } | undefined
  private attaching = false
  private scratches = 0
  private newest = 0
  private closed = false

  constructor(private readonly deps: BridgeDeps) {}

  send(message: object): void {
    const { id, method, params = {}, sessionId } = message as Message
    const answer = (more: object) => this.tell({ id, ...(sessionId !== undefined && { sessionId }), ...more })
    void this.answer(method, params, sessionId).then(
      (result) => answer({ result: result ?? {} }),
      (error: unknown) => answer({ error: { code: -32000, message: (error as Error).message } }),
    )
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    for (const { page } of [...this.pages.values()]) page.close()
    this.onclose?.()
  }

  /**
   * The page is the library's from here on; its target. What it sends is held for the gate before this returns, so a
   * window a page opens is added where it is made. `opener` — the page that opened it, which the browser itself does not
   * know of a page made for an address alone. `apart` — it is no new window of any page, whoever opened it: a page taken
   * back from the person, whose opener the code has seen it from already (BTN-2714).
   */
  add(page: BridgedPage, { scratch = false, opener, apart = false }: { scratch?: boolean; opener?: string; apart?: boolean } = {}): Promise<string> {
    const known: Known = { page, target: '', opener, context: scratch ? `scratch-${this.scratches}` : PERSON, root: this.name('page'), told: false, children: new Set() }
    this.sessions.set(known.root, { of: known, real: undefined })
    page.listen((method, params, session) => this.heard(known, method, params, session))
    this.guard(known, undefined)
    const work = (async () => {
      const { targetInfo } = (await page.send('Target.getTargetInfo')) as { targetInfo: { targetId: string; openerId?: string } }
      known.target = targetInfo.targetId
      known.opener = apart ? undefined : (targetInfo.openerId ?? opener)
      this.pages.set(known.target, known)
    })()
    this.adding.add(work)
    return work.then(
      async () => {
        this.adding.delete(work)
        for (const session of this.discovering) this.event('Target.targetCreated', { targetInfo: this.infoOf(known) }, session)
        this.attach(known)
        return known.target
      },
      (error: unknown) => {
        this.adding.delete(work)
        this.forget(known)
        throw error
      },
    )
  }

  /** The page is closed, or its process is gone. */
  gone(target: string): void {
    const known = this.pages.get(target)
    if (known === undefined) return
    this.pages.delete(target)
    this.forget(known)
    for (const session of this.discovering) this.event('Target.targetDestroyed', { targetId: target }, session)
    if (known.told) this.event('Target.detachedFromTarget', { sessionId: known.root, targetId: target })
  }

  /** Tells of a file a page gives (`Browser.downloadWillBegin`, `Browser.downloadProgress`). */
  download(method: 'downloadWillBegin' | 'downloadProgress', params: Params): void {
    for (const session of [undefined, ...this.browsers]) this.event(`Browser.${method}`, params, session)
  }

  private async answer(method: string, params: Params, session: string | undefined): Promise<unknown> {
    if (this.closed) throw new Error('the browser is closed')
    if (session === undefined || this.browsers.has(session)) return this.ofBrowser(method, params, session)
    const at = this.sessions.get(session)
    if (at === undefined) throw new Error('there is no such session')
    return this.ofPage(at.of, at.real, method, params)
  }

  private ofPage(known: Known, real: string | undefined, method: string, params: Params): Promise<unknown> {
    const { page, target } = known
    const refused = async () => Promise.reject(new Error(`${method} is not for a page`))
    if (method.startsWith('Browser.') || method.startsWith('Fetch.')) return refused()
    if (method.startsWith('Target.')) {
      if (!OWN_TARGETS.has(method)) return refused()
      if (method === 'Target.getTargetInfo' && params.targetId !== undefined && params.targetId !== target) return refused()
      if (method === 'Target.detachFromTarget' && !known.children.has(String(params.sessionId))) return refused()
    }
    return page.send(method, params, real)
  }

  private async ofBrowser(method: string, params: Params, session: string | undefined): Promise<unknown> {
    const target = String(params.targetId)
    switch (method) {
      case 'Browser.getVersion':
        return { protocolVersion: '1.3', product: this.deps.product, revision: '', userAgent: this.deps.userAgent, jsVersion: '' }
      case 'Browser.setDownloadBehavior':
        return {}
      case 'Browser.cancelDownload':
        return void this.deps.cancelDownload(String(params.guid))
      case 'Target.setAutoAttach':
        this.attaching = params.autoAttach === true
        for (const each of this.pages.values()) this.attach(each)
        return {}
      case 'Target.setDiscoverTargets':
        if (params.discover !== true) this.discovering.delete(session)
        else {
          this.discovering.add(session)
          for (const each of this.pages.values()) this.event('Target.targetCreated', { targetInfo: this.infoOf(each) }, session)
        }
        return {}
      case 'Target.attachToBrowserTarget': {
        const name = this.name('browser')
        this.browsers.add(name)
        return { sessionId: name }
      }
      case 'Target.getTargetInfo': {
        if (params.targetId === undefined) return { targetInfo: { targetId: 'browser', type: 'browser', title: '', url: '', attached: true, canAccessOpener: false } }
        return { targetInfo: this.infoOf(await this.known(target)) }
      }
      case 'Target.attachToTarget': {
        const known = await this.known(target)
        // Its `attachedToTarget` comes before the answer and files the session (`heard`).
        return known.page.send('Target.attachToTarget', { targetId: target, flatten: true })
      }
      case 'Target.detachFromTarget': {
        const name = String(params.sessionId)
        if (this.browsers.delete(name)) {
          this.discovering.delete(name)
          if (this.gate?.session === name) await this.ungate()
          return {}
        }
        const at = this.sessions.get(name)
        if (at?.real === undefined) return {}
        return at.of.page.send('Target.detachFromTarget', { sessionId: at.real })
      }
      case 'Target.createTarget': {
        const scratch = params.browserContextId !== undefined && params.browserContextId !== PERSON
        return { targetId: await this.deps.create(scratch) }
      }
      case 'Target.closeTarget':
        ;(await this.known(target)).page.close()
        return { success: true }
      case 'Target.createBrowserContext':
        // One at a time is enough for the sheets of `tab_motion`, and its page is told apart by the newest name.
        return { browserContextId: `scratch-${++this.scratches}` }
      case 'Target.disposeBrowserContext':
        for (const each of [...this.pages.values()]) if (each.context === params.browserContextId && each.context !== PERSON) each.page.close()
        return {}
      case 'Fetch.enable':
        this.gate = { session, params }
        await Promise.all([...this.sessions.values()].map(({ of, real, further }) => (further === true ? undefined : this.guard(of, real))))
        return {}
      case 'Fetch.disable':
        return this.ungate()
      default: {
        if (!method.startsWith('Fetch.')) throw new Error(`${method} is not for this browser`)
        const held = this.held.get(String(params.requestId))
        if (held === undefined) throw new Error('Invalid InterceptionId.')
        this.held.delete(String(params.requestId))
        return held.of.page.send(method, { ...params, requestId: held.request }, held.session)
      }
    }
  }

  /** Every page of ours, one that is being added too. */
  private async known(target: string): Promise<Known> {
    if (!this.pages.has(target)) await Promise.allSettled([...this.adding])
    const known = this.pages.get(target)
    if (known === undefined) throw new Error('No target with given id found')
    return known
  }

  /** Holds the requests of a session for the gate; a session with no requests of its own, as a worker's, refuses. */
  private guard(known: Known, real: string | undefined): Promise<void> {
    if (this.gate === undefined || known.context !== PERSON) return Promise.resolve()
    return known.page.send('Fetch.enable', this.gate.params, real).then(() => {}, () => {})
  }

  private async ungate(): Promise<void> {
    this.gate = undefined
    this.held.clear()
    await Promise.all([...this.sessions.values()].map(({ of, real }) => of.page.send('Fetch.disable', {}, real).catch(() => {})))
  }

  private heard(known: Known, method: string, params: Params, session: string | undefined): void {
    if (this.closed) return
    if (method === 'Fetch.requestPaused') return this.paused(known, params, session)
    if (method === 'Target.attachedToTarget') {
      const child = String(params.sessionId)
      const { type } = params.targetInfo as { type: string }
      known.children.add(child)
      this.sessions.set(child, { of: known, real: child, further: type === 'page' })
      // The library asked for a further session itself and hears of it from its answer.
      if (type === 'page') return
      void this.guard(known, child)
    } else if (method === 'Target.detachedFromTarget') {
      const child = String(params.sessionId)
      const further = this.sessions.get(child)?.further === true
      known.children.delete(child)
      this.sessions.delete(child)
      // Told to the page, it would read as the end of its main frame.
      if (further) return this.event('Target.detachedFromTarget', { sessionId: child })
    }
    if (session !== undefined) return this.sessions.has(session) ? this.event(method, params, session) : undefined
    if (known.told) this.event(method, params, known.root)
  }

  private paused(known: Known, params: Params, session: string | undefined): void {
    const request = String(params.requestId)
    if (this.gate === undefined) return void known.page.send('Fetch.failRequest', { requestId: request, errorReason: 'Aborted' }, session).catch(() => {})
    const name = this.name('request')
    this.held.set(name, { of: known, session, request })
    this.event('Fetch.requestPaused', { ...params, requestId: name, ...(params.request !== undefined && { request: lean(params.request as Params) }) }, this.gate.session)
  }

  private attach(known: Known): void {
    if (!this.attaching || known.told || this.closed || !this.pages.has(known.target)) return
    known.told = true
    this.event('Target.attachedToTarget', { sessionId: known.root, targetInfo: this.infoOf(known), waitingForDebugger: false })
  }

  private infoOf({ target, opener, context }: Known): Params {
    return { targetId: target, type: 'page', title: '', url: '', attached: true, canAccessOpener: opener !== undefined, browserContextId: context, ...(opener !== undefined && this.pages.has(opener) && { openerId: opener }) }
  }

  private forget(known: Known): void {
    for (const [name, { of }] of [...this.sessions]) if (of === known) this.sessions.delete(name)
    for (const [name, { of }] of [...this.held]) if (of === known) this.held.delete(name)
  }

  private name(what: string): string {
    return `${what}-${++this.newest}`
  }

  private event(method: string, params: Params, session?: string): void {
    this.tell({ method, params: method === 'Network.requestWillBeSent' ? { ...params, request: lean(params.request as Params) } : params, ...(session !== undefined && { sessionId: session }) })
  }

  private tell(message: object): void {
    if (!this.closed) this.onmessage?.(message)
  }
}

/** A long body stays with the browser (`pipe.ts`): the gate asks only whether there is one. */
function lean(request: Params): Params {
  if (typeof request.postData !== 'string' || request.postData.length <= LIMITS.kept) return request
  const { postDataEntries: _, ...rest } = request
  return { ...rest, postData: '' }
}
