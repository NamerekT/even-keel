import type { BrowserContext, CDPSession, Page, Response } from 'playwright-core'
import type { Places } from './addresses.js'
import type { Asks } from './asks.js'
import type { ConsentCard, Consents } from './consents.js'
import { BrowserRefused } from './engine.js'
import { isRisky, isSending } from './risky.js'
import type { SecretAnswer } from './secret-answer.js'
import { covers, siteOf, type SiteRules } from './sites.js'

/** What a press starts may come this long after its step. */
const AFTER_STEP_MS = 5_000
/** What a person's click or key starts in the tab. */
const PERSON_MS = 10_000
const LABEL_CHARS = 80
const ADDRESS_CHARS = 200

/** Whose tab it is and how a card names it. */
export interface TabOwner {
  project: string
  task: string | null
  chat: string | null
  name: string
}

export interface GateDeps {
  addresses: Places
  consents: Consents
  /** Read at every request: a change of the settings applies at once. */
  rules: () => SiteRules
  /** What waits for a yes at all; as the rules, read at every request. */
  asks: () => Asks
  words: () => readonly string[]
  unattended: () => boolean
  now: () => number
  /** Asks the hub for a kept secret to type on `origin`; read anew each time, nothing of it stays here. */
  secret: (owner: TabOwner, name: string, origin: string) => Promise<SecretAnswer>
  /** Takes the passwords out of what a card shows: the page writes its own buttons and addresses. */
  scrub: (text: string) => string
}

/** What a step is about to press: every name the element has, and the address of its document. */
export interface Pressed {
  names: string[]
  url: string
}

/** What a card says beside its kind and its address. */
type More = Pick<ConsentCard, 'label' | 'method' | 'secret' | 'origin' | 'files'>

/** The gate as a tab sees it. */
export interface Guard {
  /** The gate knows the page from here on: before it nothing is opened. */
  readonly ready: Promise<void>
  /** A request of the tab waits for a person's answer now, or a step for a person who has taken the tab over. */
  readonly held: boolean
  whenHeld(): Promise<void>
  whenFree(): Promise<void>
  /** The tab waits for a person from here on, until as many `release`. */
  hold(): void
  release(): void
  /** The pages its page opened that are no tab yet: the library tells of one only once its address answers. */
  readonly opening: ReadonlySet<string>
  /** How long the tab has waited for people in all. */
  heldMs(): number
  /** A step that may press something begins: what it sends is the agent's doing. */
  begin(): void
  /** The step is over; what it started may still come. */
  settled(): void
  /** Waits for the yes a button needs; refused — `BrowserRefused`. */
  press(pressed: Pressed): Promise<void>
  /** The value of a kept secret to type on `origin`, once a person has allowed it there; `framed` — in a frame of another site. Refused — `BrowserRefused`. */
  secret(name: string, origin: string, framed: boolean): Promise<string>
  /** Waits for the yes to give files by these names to the page at `url`; refused — `BrowserRefused`. */
  files(names: string[], url: string): Promise<void>
  /** Why something of the tab was not let through since the last ask. */
  refusal(): string | undefined
  /** The begun step presses now, or has: meanwhile the tab's doings are the agent's, whatever the person presses beside it. */
  acting(now: boolean): void
  /** A person clicked or typed in the tab; `own` — it can be nobody else's doing, as an address they wrote. */
  person(own?: boolean): void
  /** Nobody waits for the tab any more: its cards go, and nothing of it is asked about again. */
  close(): void
}

/** A tab without a gate (tests). */
export const NO_GATE: Guard = {
  ready: Promise.resolve(),
  held: false,
  whenHeld: () => new Promise(() => {}),
  whenFree: async () => {},
  hold: () => {},
  release: () => {},
  opening: new Set(),
  heldMs: () => 0,
  begin: () => {},
  settled: () => {},
  press: async () => {},
  secret: async () => Promise.reject(new BrowserRefused('no secret is kept here')),
  files: async () => {},
  refusal: () => undefined,
  acting: () => {},
  person: () => {},
  close: () => {},
}

type Paused = {
  requestId: string
  frameId: string
  resourceType: string
  request: { url: string; method: string; headers: Record<string, string>; postData?: string }
}

/** The agent's last step that pressed or typed: `until` — the end of what counts as started by it. */
interface AgentStep {
  who: 'agent'
  until: number
  label?: string
  /** The origin of the document it pressed in, a frame's too. */
  pressed?: string
  /** The person has let this step send, or has refused it: asked once a step. */
  answer?: boolean
}
type Actor = AgentStep | { who: 'person'; until: number }

export class GateTab implements Guard {
  /** The sites opened in this tab "once": until it closes. */
  readonly once: Set<string>
  readonly asking = new Map<string, Promise<boolean>>()
  readonly cards = new Set<string>()
  readonly opening = new Set<string>()
  actor: Actor | undefined
  target: string | undefined
  ready: Promise<void> = Promise.resolve()
  closed = false
  /** A new document was let through and has not come yet. */
  leaving = false
  private holding = 0
  private heldFrom = 0
  private total = 0
  private refused: string | undefined
  /** The agent's newest step, kept while a person drives the tab. */
  private step: AgentStep | undefined
  private pressing = false
  private readonly onHeld = new Set<() => void>()
  private readonly onFree = new Set<() => void>()

  constructor(
    private readonly gate: Gate,
    readonly owner: TabOwner,
    readonly page: Page | undefined,
    /** The tab whose page opened it, for a popup the session has not got yet: its calls wait for this one's requests. */
    readonly parent: GateTab | undefined,
    /** What needs a yes is refused at once: a page that is gone in a few seconds waits for nobody. */
    readonly silent: boolean = parent?.silent ?? false,
  ) {
    this.once = new Set(parent?.once)
    this.actor = parent?.actor
  }

  get held(): boolean {
    return this.holding > 0
  }

  whenHeld(): Promise<void> {
    return this.held ? Promise.resolve() : new Promise((resolve) => this.onHeld.add(resolve))
  }

  whenFree(): Promise<void> {
    return this.held ? new Promise((resolve) => this.onFree.add(resolve)) : Promise.resolve()
  }

  heldMs(): number {
    return this.total + (this.held ? Date.now() - this.heldFrom : 0)
  }

  begin(): void {
    this.actor = this.step = { who: 'agent', until: Infinity }
    this.leaving = false
  }

  acting(now: boolean): void {
    this.pressing = now
    // The person drove the tab while the step waited, and what it does now is not theirs.
    if (now && this.step !== undefined) this.actor = this.step
  }

  settled(): void {
    if (this.actor?.who === 'agent') this.actor.until = this.gate.deps.now() + AFTER_STEP_MS
  }

  /** The person clicked or typed in the tab: what it starts is their own. */
  person(own = false): void {
    if (this.pressing && !own) return
    this.actor = { who: 'person', until: this.gate.deps.now() + PERSON_MS }
  }

  /** What the tab starts now is the person's doing. */
  get persons(): boolean {
    return this.actor?.who === 'person' && this.actor.until >= this.gate.deps.now()
  }

  press(pressed: Pressed): Promise<void> {
    return this.gate.press(this, pressed)
  }

  secret(name: string, origin: string, framed: boolean): Promise<string> {
    return this.gate.secret(this, name, origin, framed)
  }

  files(names: string[], url: string): Promise<void> {
    return this.gate.files(this, names, url)
  }

  refusal(): string | undefined {
    const why = this.refused
    this.refused = undefined
    return why
  }

  hold(): void {
    if (this.holding++ === 0) {
      this.heldFrom = Date.now()
      wake(this.onHeld)
    }
    if (this.page === undefined) this.parent?.hold()
  }

  release(): void {
    if (--this.holding === 0) {
      this.total += Date.now() - this.heldFrom
      wake(this.onFree)
    }
    if (this.page === undefined) this.parent?.release()
  }

  refuse(why: string): void {
    this.refused = why
    if (this.page === undefined) this.parent?.refuse(why)
  }

  /** The page the agent's step led to is here: what it loads by itself is not the step's doing. */
  arrived(): void {
    if (this.leaving && this.actor?.who === 'agent') this.actor = undefined
    this.leaving = false
  }

  close(): void {
    this.closed = true
    this.gate.drop(this)
  }
}

function wake(waiting: Set<() => void>): void {
  const all = [...waiting]
  waiting.clear()
  for (const each of all) each()
}

/**
 * What the pages of one browser may open and send without a person (BTN-2209, `docs/browser/consent.md`). It stands on the
 * browser's own CDP session, which sees every request of every page before it leaves: redirects, new windows, frames.
 */
export class Gate {
  private readonly targets = new Map<string, GateTab>()
  private readonly tabs = new Set<GateTab>()

  private constructor(
    private readonly cdp: CDPSession,
    readonly deps: GateDeps,
  ) {}

  static async on(context: BrowserContext, deps: GateDeps): Promise<Gate> {
    const cdp = await context.browser()!.newBrowserCDPSession()
    const gate = new Gate(cdp, deps)
    cdp.on('Fetch.requestPaused', (paused) => void gate.paused(paused as Paused))
    cdp.on('Target.targetCreated', ({ targetInfo }) => gate.created(targetInfo))
    cdp.on('Target.targetDestroyed', ({ targetId }) => gate.came(targetId))
    context.on('response', (response) => void gate.answered(response))
    await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*' }] })
    await cdp.send('Target.setDiscoverTargets', { discover: true })
    return gate
  }

  /** A tab of a session; a popup takes over what its page was given while the session had no tab for it. */
  add(page: Page, owner: TabOwner, parent?: GateTab): GateTab {
    return this.keep(new GateTab(this, owner, page, parent), page)
  }

  /** A page of a grid, which asks nobody: it opens the foreign sites that are open in the session's own tabs. */
  addSilent(page: Page, owner: TabOwner): GateTab {
    const tab = new GateTab(this, owner, page, undefined, true)
    for (const site of this.onceOf(owner)) tab.once.add(site)
    // Its context is its own.
    page.on('response', (response) => void this.answered(response))
    return this.keep(tab, page)
  }

  /** Why the address would not open without asking a person; `undefined` — it opens. */
  async unasked(url: string, owner: TabOwner): Promise<string | undefined> {
    const rules = this.deps.rules()
    const place = await this.deps.addresses.placeOf(url, rules)
    if (place === 'closed') return closedWhy(url)
    return place === 'free' || !this.deps.asks().open || covers([...rules.allowed, ...this.onceOf(owner)], url) ? undefined : silentWhy(`opening ${siteOf(url)}`)
  }

  /** Where the page of a name came from: from another computer, the name is never this machine's afterwards. */
  private async answered(response: Response): Promise<void> {
    const { met } = this.deps.addresses
    if (met === undefined || !response.request().isNavigationRequest()) return
    const from = await response.serverAddr().catch(() => null)
    if (from !== null) this.deps.addresses.met?.(response.url(), from.ipAddress)
  }

  private onceOf(owner: TabOwner): string[] {
    return [...this.tabs].filter((each) => !each.closed && each.owner.task === owner.task && each.owner.chat === owner.chat).flatMap((each) => [...each.once])
  }

  /** The browser tells of a new page before the press that opened it is over. No session gets a page a grid's page opens. */
  private created({ targetId, type, openerId }: { targetId: string; type: string; openerId?: string }): void {
    const opener = type === 'page' && openerId !== undefined ? this.targets.get(openerId) : undefined
    if (opener !== undefined && !opener.silent) opener.opening.add(targetId)
  }

  /** The page is a tab now, or is gone. */
  private came(target: string): void {
    for (const tab of this.tabs) tab.opening.delete(target)
  }

  private keep(tab: GateTab, page: Page): GateTab {
    this.tabs.add(tab)
    tab.ready = this.bind(tab, page)
    page.on('close', () => {
      tab.close()
      this.tabs.delete(tab)
      for (const [target, each] of [...this.targets]) if (each === tab || each.parent === tab && each.page === undefined) this.targets.delete(target)
    })
    page.on('framenavigated', (frame) => frame === page.mainFrame() && tab.arrived())
    return tab
  }

  /** The cards of a tab nobody waits for, and of the windows it was still opening. */
  drop(tab: GateTab): void {
    for (const id of [...tab.cards]) this.deps.consents.drop(id)
    for (const each of [...this.targets.values()]) if (each.page === undefined && each.parent === tab && !each.closed) each.close()
  }

  async press(tab: GateTab, { names, url }: Pressed): Promise<void> {
    const label = names.find((each) => isRisky(each, this.deps.words()))
    const step = tab.actor?.who === 'agent' ? tab.actor : undefined
    if (step !== undefined) step.pressed = url
    const shown = label ?? names[0]
    if (step !== undefined && shown !== undefined) step.label = shown.slice(0, LABEL_CHARS)
    if (label === undefined || (await this.deps.addresses.placeOf(url, this.deps.rules())) === 'free') return
    // Its button named what it sends: with the question off that needs no yes either.
    const allowed = !this.deps.asks().press || (await this.ask(tab, 'press', url, { label: label.slice(0, LABEL_CHARS) }))
    if (step !== undefined) step.answer = allowed
    if (!allowed) throw new BrowserRefused(tab.refusal() ?? 'the tab is closed')
  }

  /** The hub holds what is allowed where: a yes binds the secret there, and the value is asked for again. */
  async secret(tab: GateTab, name: string, origin: string, framed: boolean): Promise<string> {
    const get = () => this.deps.secret(tab.owner, name, origin)
    let said = await get()
    if (said.kind === 'unbound') {
      if (framed) throw new BrowserRefused(`the field is in a frame of ${origin}, another site than the page, and the secret ${name} is not allowed there: open the frame's address in a tab of its own to ask for it`)
      if (!(await this.ask(tab, 'secret', origin, { secret: name, origin }))) throw new BrowserRefused(tab.refusal() ?? 'the tab is closed')
      said = await get()
    }
    if (said.kind === 'value') return said.value
    if (said.kind === 'away') throw new BrowserRefused(said.why)
    if (said.kind === 'unbound') throw new BrowserRefused(`the secret ${name} is not allowed on ${origin}: it was changed meanwhile, do the step again`)
    throw new BrowserRefused(`there is no secret ${name} this session may type: ask the user for it with secret_request of the secrets package, never in the chat (a package's own key is not typed)`)
  }

  /** Asked every time: the page may send a file as soon as it has it, so what the step sends then has its yes already. */
  async files(tab: GateTab, names: string[], url: string): Promise<void> {
    if ((await this.deps.addresses.placeOf(url, this.deps.rules())) === 'free') return
    const step = tab.actor?.who === 'agent' ? tab.actor : undefined
    const allowed = !this.deps.asks().file || (await this.ask(tab, 'file', url, { files: names.map((name) => this.deps.scrub(name).slice(0, LABEL_CHARS)) }))
    if (step !== undefined) step.answer = allowed
    if (!allowed) throw new BrowserRefused(tab.refusal() ?? 'the tab is closed')
  }

  private async bind(tab: GateTab, page: Page): Promise<void> {
    try {
      const session = await page.context().newCDPSession(page)
      const { targetInfo } = await session.send('Target.getTargetInfo')
      await session.detach()
      if (tab.closed) return
      const before = this.targets.get(targetInfo.targetId)
      for (const site of before?.once ?? []) tab.once.add(site)
      // Its document came before the session had the tab.
      if (before?.leaving === true) tab.actor = undefined
      tab.target = targetInfo.targetId
      this.targets.set(targetInfo.targetId, tab)
      this.came(targetInfo.targetId)
    } catch {
      // The page is gone.
    }
  }

  private async paused(paused: Paused): Promise<void> {
    const { requestId, request } = paused
    let pass = false
    try {
      pass = await this.passes(paused)
      const opening = pass && paused.resourceType === 'Document' ? this.targets.get(paused.frameId) : undefined
      if (opening !== undefined) opening.leaving = true
    } catch {
      // The browser or the tab went meanwhile: nothing goes through on a failure.
    }
    // `Aborted` leaves a page that was going elsewhere as it is; the request may be gone by now.
    await (pass ? this.cdp.send('Fetch.continueRequest', { requestId }) : this.cdp.send('Fetch.failRequest', { requestId, errorReason: paused.resourceType === 'Document' ? 'Aborted' : 'BlockedByClient' })).catch(() => {})
    if (!pass && paused.resourceType === 'Document') await this.closeEmpty(paused.frameId, request.url)
  }

  private async passes(paused: Paused): Promise<boolean> {
    const { url, method, postData } = paused.request
    const place = await this.deps.addresses.placeOf(url, this.deps.rules())
    const main = paused.resourceType === 'Document' ? await this.mainFrame(paused.frameId) : undefined
    if (place === 'closed') {
      main?.tab?.refuse(closedWhy(url))
      return false
    }
    const document = main !== undefined
    const asks = this.deps.asks()
    const sends = (document || paused.resourceType === 'Document' || paused.resourceType === 'XHR' || paused.resourceType === 'Fetch') && isSending(method, postData)
    if (document) {
      const { tab } = main
      // Nobody's window: no session can see it, so nobody can be asked for it.
      if (tab === undefined) return false
      if (place === 'foreign' && !this.opened(tab, url) && asks.open) {
        const step = agentStep(tab, this.deps.now())
        const allowed = await this.ask(tab, 'open', url, { ...(sends && { method }), ...(step?.label !== undefined && { label: step.label }) })
        if (sends && step !== undefined) step.answer = allowed
        if (!allowed) return false
      }
    }
    if (!sends) return true
    const tab = document ? main.tab : await this.tabOf(paused.frameId)
    const step = tab === undefined ? undefined : agentStep(tab, this.deps.now())
    if (tab === undefined || step === undefined || step.answer === true) return true
    if (step.answer === false) return false
    // The card would name the site it sends to: the project's own needs no yes, whoever's page sends there.
    if (!asks.send || covers(this.deps.rules().own, url)) return true
    // Nobody was asked about the site a form of an own page takes the tab to.
    const unasked = document && place === 'foreign' && !asks.open
    if (!unasked && (await this.deps.addresses.placeOf(senderOf(paused.request.headers, tab, url), this.deps.rules())) === 'free') return true
    if (!asks.open && paused.resourceType !== 'Document' && !(await this.atHome(paused.request.headers, tab, step, url))) return true
    return (step.answer = await this.ask(tab, 'send', url, { method, ...(step.label !== undefined && { label: step.label }) }))
  }

  /**
   * Whether what a page sends in the background goes to a site of its own: the page's, or that of the frame the step
   * pressed in. The rest is counters and widgets, which every page calls on a press.
   */
  private async atHome(headers: Record<string, string>, tab: GateTab, { pressed }: AgentStep, url: string): Promise<boolean> {
    const isWeb = (each: string | undefined): each is string => each !== undefined && /^https?:/.test(each)
    const homes = [tab.page?.url(), pressed].filter(isWeb)
    if (tab.page === undefined || homes.length === 0) return isSameSite(senderOf(headers, tab, url), undefined, url)
    const page = tab.page
    return (await Promise.all([...new Set(homes)].map(async (home) => isSameSite(home, await domainOf(page, home), url)))).includes(true)
  }

  /** Whether the site opens in the tab without a question: the person took it there, allowed it or let the project have it. */
  private opened(tab: GateTab, url: string): boolean {
    if (covers(this.deps.rules().allowed, url) || covers([...tab.once], url)) return true
    if (!tab.persons) return false
    tab.once.add(siteOf(url))
    return true
  }

  /** Asks the person once for all that waits for the same answer. */
  private ask(tab: GateTab, kind: ConsentCard['kind'], url: string, more: More): Promise<boolean> {
    const site = siteOf(url)
    const key = more.secret === undefined ? `${kind}|${site}` : `${kind}|${more.origin}|${more.secret}`
    const asked = tab.asking.get(key)
    if (asked !== undefined) return asked
    const mine = this.asked(tab, kind, site, url, more).finally(() => tab.asking.delete(key))
    tab.asking.set(key, mine)
    return mine
  }

  private async asked(tab: GateTab, kind: ConsentCard['kind'], site: string, url: string, given: More): Promise<boolean> {
    const more = { ...given, ...(given.label !== undefined && { label: this.deps.scrub(given.label) }) }
    const what = {
      secret: `typing the secret ${more.secret} on ${more.origin}`,
      open: `opening ${site}`,
      press: `pressing ${JSON.stringify(more.label)} on ${site}`,
      send: `sending to ${site}`,
      file: `giving ${more.files?.join(', ')} to ${site}`,
    }[kind]
    if (tab.closed) return false
    if (tab.owner.task !== null && this.deps.unattended()) {
      tab.refuse(`${what} needs a person's yes, and the chain runs unattended: go on without it and name it in your report`)
      return false
    }
    if (tab.silent) {
      tab.refuse(silentWhy(what))
      return false
    }
    const { project, task, chat, name } = tab.owner
    const { id, answer } = this.deps.consents.ask({ project, task, chat, tab: name, site, kind, address: addressOf(this.deps.scrub(url)), ...more })
    tab.cards.add(id)
    tab.hold()
    const said = await answer
    tab.cards.delete(id)
    if (said === 'deny') tab.refuse(`the person declined ${what}: go on without it and do not look for another way to it`)
    if (kind === 'open' && (said === 'once' || said === 'project')) tab.once.add(site)
    tab.release()
    return said === 'once' || said === 'project'
  }

  /** The tab of a page's own document; `undefined` — the document is of a frame inside a page. */
  private async mainFrame(frame: string): Promise<{ tab: GateTab | undefined } | undefined> {
    const known = this.targets.get(frame)
    if (known !== undefined) return { tab: known }
    const info = await this.cdp.send('Target.getTargetInfo', { targetId: frame }).then(({ targetInfo }) => targetInfo, () => undefined)
    if (info === undefined || info.type !== 'page') return undefined
    const meanwhile = this.targets.get(frame)
    if (meanwhile !== undefined) return { tab: meanwhile }
    const parent = (info.openerId === undefined ? undefined : this.targets.get(info.openerId)) ?? this.acting()
    if (parent === undefined) return { tab: undefined }
    const popup = new GateTab(this, parent.owner, undefined, parent)
    popup.target = frame
    this.targets.set(frame, popup)
    return { tab: popup }
  }

  /** The tab a frame is in; one the tabs do not know, as a frame of another process, is of the tab a step runs in. */
  private async tabOf(frame: string): Promise<GateTab | undefined> {
    const known = this.targets.get(frame)
    if (known !== undefined) return known
    const found = await Promise.all([...this.tabs].map(async (tab) => ((await framesOf(tab.page!)).has(frame) ? tab : undefined)))
    return found.find((each) => each !== undefined) ?? this.acting()
  }

  /** The tab of the agent's newest step that still counts. */
  private acting(): GateTab | undefined {
    const now = this.deps.now()
    return [...this.tabs].filter((each) => agentStep(each, now) !== undefined).sort((a, b) => b.actor!.until - a.actor!.until)[0]
  }

  /** A window that was refused its only page is closed: it would stay empty and nobody's. */
  private async closeEmpty(frame: string, url: string): Promise<void> {
    const popup = this.targets.get(frame)
    if (popup?.page !== undefined) return
    const main = popup !== undefined || (await this.mainFrame(frame)) !== undefined
    if (!main) return
    this.targets.delete(frame)
    popup?.parent?.refuse(popup.parent.refusal() ?? `a new window with ${siteOf(url)} was not opened`)
    await this.cdp.send('Target.closeTarget', { targetId: frame }).catch(() => {})
  }
}

const closedWhy = (url: string) => `${siteOf(url)} is closed to this browser: it is an address of Even Keel itself, a cloud's metadata or a file`
const silentWhy = (what: string) => `${what} needs a person's yes, and tab_grid asks nobody: do it in a tab with tab_open or tab_act; a site open in a tab of yours opens here too`

function agentStep(tab: GateTab, now: number): AgentStep | undefined {
  return tab.actor?.who === 'agent' && tab.actor.until >= now ? tab.actor : undefined
}

/** The page a request is of, by its own headers; a page with no address of its own is judged by where it sends. */
function senderOf(headers: Record<string, string>, tab: GateTab, url: string): string {
  const header = (name: string) => Object.entries(headers).find(([each]) => each.toLowerCase() === name)?.[1]
  const named = [header('origin'), header('referer'), tab.page?.url() ?? tab.parent?.page?.url()]
  return named.find((each) => each !== undefined && /^https?:/.test(each)) ?? url
}

/** `domain` — the registered one of `home`, as `example.co.uk`; without it only the same host or one under the other counts. */
function isSameSite(home: string, domain: string | undefined, url: string): boolean {
  const [from, to] = [new URL(home).hostname, new URL(url).hostname]
  const under = (host: string, parent: string) => host === parent || host.endsWith(`.${parent}`)
  return domain === undefined ? under(from, to) || under(to, from) : under(to, domain)
}

/** The registered domain of the page or of its frame of the address's origin, by the browser's own list of public suffixes; `undefined` — it has none, as `localhost` or an IP. */
async function domainOf(page: Page, url: string): Promise<string | undefined> {
  const { hostname, origin } = new URL(url)
  const frame = page.frames().find((each) => URL.canParse(each.url()) && new URL(each.url()).origin === origin)
  if (frame === undefined) return undefined
  // Only a frame of a process of its own has a session; the others are in the tree of the page.
  const session = await page.context().newCDPSession(frame).catch(() => page.context().newCDPSession(page))
  try {
    const { frameTree } = await session.send('Page.getFrameTree')
    const all = (node: typeof frameTree): (typeof frameTree)['frame'][] => [node.frame, ...(node.childFrames ?? []).flatMap(all)]
    return all(frameTree).find((each) => URL.canParse(each.url) && new URL(each.url).hostname === hostname)?.domainAndRegistry || undefined
  } finally {
    await session.detach().catch(() => {})
  }
}

async function framesOf(page: Page): Promise<Set<string>> {
  const found = new Set<string>()
  try {
    const session = await page.context().newCDPSession(page)
    const { frameTree } = await session.send('Page.getFrameTree')
    await session.detach()
    const walk = (node: typeof frameTree): void => {
      found.add(node.frame.id)
      node.childFrames?.forEach(walk)
    }
    walk(frameTree)
  } catch {
    // The page is gone, and its frames with it.
  }
  return found
}

/** A query may hold a token: the card has the address without it. */
function addressOf(url: string): string {
  try {
    const { origin, pathname } = new URL(url)
    return `${origin}${pathname}`.slice(0, ADDRESS_CHARS)
  } catch {
    return url.slice(0, ADDRESS_CHARS)
  }
}
