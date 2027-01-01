import type { Page } from 'playwright-core'
import { notice, type Notice } from '../notice/notice.js'
import { readAddress } from './address.js'
import { Did } from './did.js'
import type { Drive } from './drive.js'
import type { Guard } from './gate.js'
import type { Hidden } from './hidden.js'
import { letsGo, takesOver, type PagePicker, type TabInput } from './live.js'
import { FOCUSED, SELECTED, TOUCHED, type Touched } from './person-page.js'
import { Picker } from './picker.js'
import { reasonOf } from './steps.js'
import { within } from './wait.js'

/** A page that does not say what is under the pointer in this long is pressed without a name. */
const READ_MS = 300
const OPEN_MS = 30_000
/** The selection is read once the input has been still for this long. */
const SELECTION_MS = 120
const NAME_CHARS = 80
/** Keys that move or edit inside a field: a part of typing in it. */
const EDITS = /^(Backspace|Delete|Arrow(Left|Right|Up|Down)|Home|End|PageUp|PageDown)$/
const SILENT = /^(Shift|Control|Alt|Meta|AltGraph|CapsLock|NumLock|Dead|Process|Unidentified|Tab)$/
const STAYS = Symbol('stays')

interface Deps {
  page: Page
  hidden: Hidden
  guard: Guard
  drive: Drive
  /** Reads the passwords of the page as they stand, to be hidden from now on. */
  collect: () => Promise<void>
}

/** The person at a watched tab: what they did, told to the agent once, and the input that is no key or button of the page. */
export class Person {
  /** Their name for the tab. */
  label: string | null = null
  selection = ''
  failed: Notice | null = null
  /** The address, without parameters, whose mirror differs from the page even drawn anew. */
  inexact: string | null = null
  private readonly picking: Picker
  private readonly did = new Did()
  private readonly listeners = new Set<() => void>()
  private reading: NodeJS.Timeout | undefined
  private size: string | undefined
  private stayed: ((stays: typeof STAYS) => void) | undefined

  constructor(private readonly deps: Deps) {
    this.picking = new Picker(deps.page, () => this.listeners.size > 0, (open) => {
      deps.drive.choosing(open)
      this.changed()
    })
  }

  /** The list, the calendar or the palette open in the page. */
  get picker(): PagePicker | null {
    return this.picking.now
  }

  /** Tells every change of the fields above; the returned function ends it. */
  onChange(listener: () => void): () => void {
    this.listeners.add(listener)
    if (this.picker !== null) this.picking.look()
    return () => this.listeners.delete(listener)
  }

  /** As the input comes, before its turn: from here on the tab is the person's and what it starts is their doing. */
  came(batch: readonly TabInput[]): void {
    if (batch.some(takesOver)) {
      this.deps.guard.person()
      // The key that opened a tab too many is let go after the word of it.
      if (this.failed !== null && !batch.every((input) => letsGo(input) || !takesOver(input))) this.set({ failed: null })
    }
    this.deps.drive.input(batch)
  }

  /** They chose not to leave the page that asked: the navigation they began never comes. */
  stays(): void {
    this.stayed?.(STAYS)
  }

  private async unlessStays<T>(going: Promise<T>): Promise<T | typeof STAYS> {
    const stayed = new Promise<typeof STAYS>((resolve) => (this.stayed = resolve))
    return Promise.race([going, stayed]).finally(() => (this.stayed = undefined))
  }

  /** What a check of the mirror found of the page at this address. */
  mirrored(address: string, exact: boolean): void {
    if (!exact) this.set({ inexact: address })
    else if (this.inexact === address) this.set({ inexact: null })
  }

  /** The page opened a tab past the limit, and it was closed. */
  noRoom(limit: number): void {
    this.set({ failed: notice('browser.popupFull', { limit }) })
  }

  /** A tab of the session was closed. */
  roomAgain(): void {
    if (this.failed?.code === 'browser.popupFull') this.set({ failed: null })
  }

  /** In the input's turn, right before the page gets it; `true` — it was done here and is nothing for the page. */
  async does(input: TabInput): Promise<boolean> {
    this.picking.heard(input)
    switch (input.kind) {
      case 'name':
        this.set({ label: input.name === '' ? null : input.name })
        return true
      case 'go':
        await this.go(input.to)
        return true
      case 'url':
        await this.open(input.url)
        return true
      case 'pick':
        await this.pick(input)
        return true
      case 'size':
        this.size = `${input.width}×${input.height}`
        return false
      case 'wheel':
      case 'scroll':
        this.did.add('scrolled')
        return false
      case 'caret':
        return false
      case 'text':
        this.typed(await this.focused(), 'pasted')
        this.picking.look()
        return false
      case 'key':
        if (input.type === 'down') await this.key(input)
        else this.selected()
        return false
      case 'mouse':
        if (input.type === 'down') await this.pressed(input, input.button ?? 'left')
        else if (input.type === 'up') this.selected()
        return false
      case 'touch':
        if (input.type === 'start' && input.points.length === 1) await this.pressed(input.points[0]!, 'left')
        else if (input.type === 'end') this.selected()
        return false
      case 'show':
        this.did.add('scrolled')
        return true
      // Holding a file over the page is nothing to tell; the drop is told by `dropped`.
      case 'drag':
        return false
      case 'look':
      case 'point':
      case 'marks':
      case 'check':
        return true
    }
  }

  /** Files of theirs were dropped on the page. */
  dropped(count: number): void {
    this.did.add(count === 1 ? 'dropped a file on the page' : `dropped ${count} files on the page`, true)
  }

  /** What they did since the last answer, told once, scrubbed. */
  told(): string[] {
    if (this.size !== undefined) this.did.add(`the page is now ${this.size}, as wide as their panel`)
    this.size = undefined
    return this.did.take().map((line) => this.deps.hidden.scrub(line))
  }

  private async pick({ id, value }: Extract<TabInput, { kind: 'pick' }>): Promise<void> {
    const name = this.picker?.name ?? null
    if (await this.picking.pick(id, value)) this.did.add(`chose in ${name === null ? 'a field' : this.named(name)}`)
  }

  private async pressed(at: { x: number; y: number }, button: string): Promise<void> {
    // The press may send a form away: its passwords are known only while it stands.
    const [found] = await Promise.all([this.ask<Touched>(this.deps.page.mainFrame(), TOUCHED(at)), within(this.deps.collect(), READ_MS)])
    const what = found?.name == null ? `the page at ${Math.round(at.x)},${Math.round(at.y)}` : this.named(found.name)
    this.did.add(`${button === 'left' ? 'pressed' : `pressed with the ${button} button`} ${what}`, true)
  }

  private async key({ key, text, mods = 0, primary }: Extract<TabInput, { kind: 'key' }>): Promise<void> {
    if (SILENT.test(key)) return
    if (key === 'Enter') await within(this.deps.collect(), READ_MS)
    const field = await this.focused()
    const command = primary === true || (mods & 0b111) !== 0
    if (field !== undefined && !command && key !== 'Enter' && key !== 'Escape' && (text !== undefined || EDITS.test(key))) return this.typed(field, 'typed')
    // A letter on its own would tell what was typed: into a page that listens to keys, or a field the focus of which is not seen.
    if (!command && key.length === 1) return void this.did.add('pressed keys')
    this.did.add(`pressed ${primary === true ? 'Control+' : ''}${key === ' ' ? 'Space' : key}`, true)
  }

  private typed(field: Touched | undefined, how: 'typed' | 'pasted'): void {
    this.did.add(field === undefined ? `${how} text` : `${how} in ${field.name === null ? 'a field' : this.named(field.name)}`)
  }

  private async focused(): Promise<Touched | undefined> {
    const found = await Promise.all(this.deps.page.frames().map((frame) => this.ask<Touched>(frame, FOCUSED)))
    return found.find((each) => each !== undefined)
  }

  private async go(to: 'back' | 'forward' | 'reload' | 'stop'): Promise<void> {
    const { page } = this.deps
    const load = { waitUntil: 'commit' as const, timeout: OPEN_MS }
    this.did.add({ back: 'went back', forward: 'went forward', reload: 'reloaded the page', stop: 'stopped the loading' }[to], true)
    if (to === 'stop') return void (await this.ask(page.mainFrame(), 'window.stop()'))
    await this.unlessStays((to === 'back' ? page.goBack(load) : to === 'forward' ? page.goForward(load) : page.reload(load)).catch(() => {}))
  }

  private async open(raw: string): Promise<void> {
    const { page, guard, hidden } = this.deps
    const read = readAddress(raw)
    if ('wrong' in read) return this.set({ failed: notice('browser.badAddress', { address: raw.trim() }) })
    this.did.add(`opened ${hidden.scrub(read.url).slice(0, 200)}`)
    // A refusal of before is the agent's to hear, not theirs.
    const before = guard.refusal()
    guard.person(true)
    const failure = await this.unlessStays(page.goto(read.url, { waitUntil: 'commit', timeout: OPEN_MS }).then(() => undefined, (error: unknown) => error))
    const refused = guard.refusal()
    if (before !== undefined) this.did.add(before)
    if (failure === undefined || failure === STAYS || /interrupted by another navigation|Download is starting/.test(String(failure))) return
    this.set({ failed: refused !== undefined ? notice('browser.addressClosed', { address: read.url }) : notice('browser.addressFailed', { address: read.url }, { detail: reasonOf(failure) }) })
  }

  private selected(): void {
    this.picking.look()
    clearTimeout(this.reading)
    this.reading = setTimeout(() => {
      void Promise.all(this.deps.page.frames().map((frame) => this.ask<string>(frame, SELECTED))).then((found) => {
        const selection = found.find((each) => each !== undefined && each !== '') ?? ''
        if (selection !== this.selection) this.set({ selection })
      })
    }, SELECTION_MS).unref()
  }

  private named(name: string): string {
    // Cut only after the scrub: a cut through a password would leave a part of it.
    const said = this.deps.hidden.scrub(name)
    return JSON.stringify(said.length > NAME_CHARS ? `${said.slice(0, NAME_CHARS)}…` : said)
  }

  private async ask<T>(frame: ReturnType<Page['mainFrame']>, code: string): Promise<T | undefined> {
    return ((await within(frame.evaluate(code).catch(() => undefined), READ_MS)) as T | null | undefined) ?? undefined
  }

  private set(change: Partial<Pick<Person, 'label' | 'selection' | 'failed' | 'inexact'>>): void {
    Object.assign(this, change)
    this.changed()
  }

  private changed(): void {
    for (const each of [...this.listeners]) each()
  }
}
