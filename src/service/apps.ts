import type { TabDownload } from '../browser/download-list.js'
import { randomUUID } from 'node:crypto'
import { callerKey, callerOfScope, notInApp, scopeOf, textOfReply, withTexts, type AppAnswer, type AppAsk, type AppDown, type AppMove, type AppPresence, type AppRules, type AppUp, type AppWant, type KeptTabs, type NotInApp } from '../browser/app-call.js'
import { callerOfKey, cleaned, isTabLineOf, tabLine } from '../browser/tab-log.js'
import type { ConsentAnswer, ConsentCard } from '../browser/consents.js'
import type { Caller } from '../browser/host.js'
import type { TabChannel, TabSink, TabTarget } from '../browser/live.js'
import type { Cast } from '../browser/mirror-shape.js'
import type { SecretAnswer } from '../browser/secret-answer.js'
import { TabDoor } from '../link/tab-door.js'
import { fail, NoticeError } from '../notice/notice.js'
import type { TasksScope } from '../taskmcp/calls.js'

/** An app beside the machines, under a key no machine has. */
export const appKey = (id: string): string => `app\0${id}`

/** An app that comes back sooner has only lost its line: its tabs and the calls in them go on. */
const BACK_MS = 15_000
/** Above the longest call of the browser: one waits up to 10 minutes for a person. */
const CALL_MS = 11 * 60_000

export interface AppLine {
  send(down: AppDown): void
  close(): void
}

export interface AppsDeps {
  /** What the app's browser needs of a project. */
  rulesOf(project: string): AppRules
  /** Whether the person of the app's device may work in the project. */
  may(device: string | undefined, project: string): Promise<boolean>
  /** Whether both devices are one person's: the sign-ins of an app's tabs are theirs alone. */
  same(device: string | undefined, viewer: string | undefined): boolean
  /** Whether the machine has the project's sessions. */
  works(machine: string, project: string): Promise<boolean>
  /** A kept secret for a tab of a session (`docs/browser/secrets.md`). */
  secret(ask: Extract<AppUp, { kind: 'secret' }>): Promise<SecretAnswer>
  /** `cards()` changed. */
  changed(): void
  /** What the app of this device says its tabs have taken (`DownloadBook.appTold`). */
  downloads(device: string | undefined, files: TabDownload[]): void
  log(line: string): void
  now?(): number
  /** Tests. */
  backMs?: number
}

/** How long an app has to answer with a part of a file. */
const PART_MS = 60_000

type Ask = Extract<AppDown, { kind: 'download' }>
type Part = Extract<AppUp, { kind: 'part' }>
type Told = Extract<AppUp, { kind: 'answer' }>
/** What the app is asked to do, without whose it is. */
type Work = Pick<Extract<AppDown, { kind: 'call' }>, 'kind' | 'message' | 'files' | 'here'> | Pick<Extract<AppDown, { kind: 'move' }>, 'kind' | 'name' | 'left' | 'here'> | Pick<Extract<AppDown, { kind: 'watch' }>, 'kind' | 'name' | 'channel' | 'cast'>

interface App {
  id: string
  device: string | undefined
  line: AppLine | undefined
  /** It shows its tabs elsewhere (BTN-2435). */
  live: boolean
  presence: AppPresence | undefined
  /** When its person last touched the computer. */
  touched: number
  /** What is said to it while its line is broken. */
  waiting: AppDown[]
  calls: Map<string, { machine: string; done: (answer: Told | undefined) => void }>
  /** The machines and callers of the secrets it may ask for: those of its calls. */
  callers: Set<string>
  cards: ConsentCard[]
  gone: NodeJS.Timeout | undefined
}

/** The desktop apps connected to this hub and the tabs of the sessions in them (BTN-2365, `docs/browser/app.md`). */
export class Apps {
  private readonly apps = new Map<string, App>()
  /** The app of each tab, by the machine and the caller, then by the tab's name. */
  private readonly tabs = new Map<string, Map<string, string>>()
  /** The app of each tab the person closed from the page, until its agent has heard of it: by the key of `tabs` and the name. */
  private readonly closed = new Map<string, string>()
  private readonly door = new TabDoor()
  /** What waits for a `part` from an app. */
  private readonly reads = new Map<string, (part: Part | undefined) => void>()
  /** The app the person's last message in a chat came from, by the caller. */
  private readonly writers = new Map<string, { id: string; device: string | undefined }>()
  /** The hub is stopping: its state database closes next. */
  private over = false

  constructor(private readonly deps: AppsDeps) {}

  /** The person wrote to the chat: from the app `app`, or, without one, from elsewhere. The id is the page's word, checked when used. */
  wrote(project: string, chat: string, app?: string, device?: string): void {
    const key = callerKey({ project, task: chat })
    if (app === undefined) this.writers.delete(key)
    else this.writers.set(key, { id: app, device })
  }

  /** The app's line is up; what its end calls. */
  join(id: string, device: string | undefined, line: AppLine, live = false): () => void {
    // No `hello`: the app keeps what it has to say and comes again.
    if (this.over) {
      line.close()
      return () => {}
    }
    let app = this.apps.get(id)
    // An id is the app's own word, and another device with it is another app.
    if (app !== undefined && app.device !== device) {
      this.leave(app)
      app = undefined
    }
    const fresh = app === undefined
    if (app === undefined) {
      app = { id, device, line: undefined, live, presence: undefined, touched: 0, waiting: [], calls: new Map(), callers: new Set(), cards: [], gone: undefined }
      this.apps.set(id, app)
      this.deps.log('browser: a desktop app is connected')
    }
    clearTimeout(app.gone)
    app.line?.close()
    app.line = line
    app.live = live
    line.send({ kind: 'hello', fresh, keeps: true, logs: true })
    for (const each of app.waiting.splice(0)) line.send(each)
    const joined = app
    return () => {
      if (joined.line !== line) return
      joined.line = undefined
      joined.gone = setTimeout(() => this.leave(joined), this.deps.backMs ?? BACK_MS)
      joined.gone.unref()
    }
  }

  /** What the app sent; `false` — no such app of this device, and it is to connect anew. */
  take(id: string, device: string | undefined, up: AppUp): boolean {
    const app = this.apps.get(id)
    if (app === undefined || app.device !== device) return false
    switch (up.kind) {
      case 'presence': {
        const { locked, front, idleMs, chats } = up
        app.presence = { locked, front, idleMs, chats }
        app.touched = this.now() - idleMs
        return true
      }
      case 'answer':
        app.calls.get(up.id)?.done(up)
        return true
      case 'tabs':
        this.aside(this.kept(app, up.tabs), 'the tabs of a desktop app were not taken')
        return true
      case 'cards':
        app.cards = up.cards.filter((card) => [...app.callers].some((each) => each.endsWith(`\0${card.project}/${card.task ?? card.chat ?? ''}`)))
        this.deps.changed()
        return true
      case 'secret':
        this.aside(this.secret(app, up), 'a desktop app got no answer about a secret')
        return true
      case 'log':
        // Only of the sessions whose tabs it has had.
        if (isTabLineOf(up.line, [...app.callers].map((key) => key.slice(key.indexOf('\0') + 1)))) this.deps.log(cleaned(up.line).slice(0, 500))
        return true
      case 'downloads':
        this.aside(this.took(app, up.files), 'the downloads of a desktop app were not taken')
        return true
      case 'part':
        this.reads.get(up.id)?.(up)
        return true
    }
  }

  /** What an app's word starts and nobody awaits: its failure must not end the process. */
  private aside(work: Promise<void>, failed: string): void {
    void work.catch((error: unknown) => this.deps.log(`browser: ${failed}: ${error instanceof Error ? error.message : String(error)}`))
  }

  /** A session's call as its machine sent it. */
  async call(machine: string, ask: AppAsk): Promise<AppAnswer> {
    const caller = callerOfScope(ask.scope)
    const key = `${machine}\0${callerKey(caller)}`
    const params = ask.message.params as { name?: string; arguments?: { tab?: unknown } }
    const tabs = this.tabs.get(key)
    if (params.name === 'tab_list') return this.list(key, machine, ask, [...new Set(tabs?.values())])
    const named = params.arguments?.tab
    const tab = typeof named === 'string' && named.trim() !== '' ? named.trim() : 'main'
    // A tab the person closed from the page: its app says who closed it. A new one goes where any other would.
    const shut = params.name === 'tab_open' && ask.want !== 'known' ? undefined : this.closed.get(`${key}\0${tab}`)
    this.closed.delete(`${key}\0${tab}`)
    const id = tabs?.get(tab) ?? shut ?? (ask.want === 'known' ? tabs?.values().next().value : undefined)
    const fresh = id === undefined && ask.want !== 'known'
    const written = fresh ? await this.writtenFrom(caller) : undefined
    const app = id !== undefined ? this.apps.get(id) : !fresh ? undefined : written !== undefined && written.presence?.locked !== true ? written : await this.nearest(caller.project)
    const why = notInApp(id === undefined ? ask.want : 'known', caller, app === undefined ? undefined : (app.presence ?? { locked: false, front: false, idleMs: Infinity, chats: [] }), app !== undefined && app === written)
    if (why !== undefined) {
      if (params.name === 'tab_open') this.notHere(caller, tab, why, ask.want, app)
      return { at: 'machine', why, tabs: this.namesOf(key) }
    }
    return this.run(app!, key, machine, ask.scope, { kind: 'call', message: ask.message, files: ask.files, ...(ask.here !== undefined && { here: ask.here }) })
  }

  /** The person takes a tab of the machine into their app ("Open here"), or opens a new one there. */
  async move(machine: string, { app: id, scope, name, left, lasts, here }: AppMove): Promise<AppAnswer> {
    const caller = callerOfScope(scope)
    const key = `${machine}\0${callerKey(caller)}`
    const app = this.apps.get(id)
    if (app === undefined || !(await this.deps.may(app.device, caller.project))) {
      this.deps.log(tabLine(caller, name, 'not in the app: away (the person asked; that app is not connected)'))
      return { at: 'machine', why: 'away', tabs: this.namesOf(key) }
    }
    return this.run(app, key, machine, scope, { kind: 'move', name, left, ...(lasts === true && { lasts }), ...(here !== undefined && { here }) })
  }

  /** The person closes a tab of an app from the page: its name is free at once; `false` — it stands in none. */
  closeFor(machine: string, { name, ...caller }: TabTarget): boolean {
    const key = `${machine}\0${callerKey(caller)}`
    const tabs = this.tabs.get(key)
    const app = tabs?.get(name)
    if (tabs === undefined || app === undefined) return false
    this.say(this.apps.get(app), { kind: 'close', machine, scope: scopeOf(caller), name })
    tabs.delete(name)
    if (tabs.size === 0) this.tabs.delete(key)
    this.closed.set(`${key}\0${name}`, app)
    return true
  }

  /** The person opens the name anew on the machine: whatever closed under it before is no news. */
  reopened(machine: string, { name, ...caller }: TabTarget): void {
    this.closed.delete(`${machine}\0${callerKey(caller)}\0${name}`)
  }

  /** Whether the app is connected, and of this device. */
  has(id: string, device: string | undefined): boolean {
    const app = this.apps.get(id)
    return app?.line !== undefined && app.device === device
  }

  /** Whether the tab stands in an app. */
  holds(machine: string, caller: Caller, name: string): boolean {
    return this.tabs.get(`${machine}\0${callerKey(caller)}`)?.has(name) === true
  }

  /** The names of the caller's tabs in the apps. */
  names(machine: string, caller: Caller): string[] {
    return this.namesOf(`${machine}\0${callerKey(caller)}`)
  }

  /** Whether the tab stands in another app than `id`; one that is away may have quit, and its name is free. */
  holdsBeside(id: string, machine: string, { name, ...caller }: TabTarget): boolean {
    const holder = this.tabs.get(`${machine}\0${callerKey(caller)}`)?.get(name)
    return holder !== undefined && holder !== id && this.apps.get(holder)?.line !== undefined
  }

  /** The tab that stands in an app, for the person of that app elsewhere; `undefined` — it is not for this one, or the app cannot show it. */
  tabFor(machine: string, { name, ...caller }: TabTarget, viewer: string | undefined): { app: string; open(sink: TabSink, cast?: Cast): Promise<TabChannel> } | undefined {
    const key = `${machine}\0${callerKey(caller)}`
    const app = this.apps.get(this.tabs.get(key)?.get(name) ?? '')
    if (app === undefined || !app.live || !this.deps.same(app.device, viewer)) return undefined
    const scope = scopeOf(caller)
    return {
      app: app.id,
      open: (sink, cast) =>
        this.door.open(appKey(app.id), name, sink, async (channel) => {
          // Said to a broken line it would come after the page has given up.
          const answer = app.line === undefined ? undefined : await this.run(app, key, machine, scope, { kind: 'watch', name, channel, ...(cast !== undefined && { cast }) })
          if (answer?.at !== 'app') throw fail('browser.channelLost', { name })
        }),
    }
  }

  /** Where the app of this device brings its tabs, and its name there. */
  live(id: string, device: string | undefined): { door: TabDoor; machine: string } | undefined {
    const app = this.apps.get(id)
    return app === undefined || app.device !== device ? undefined : { door: this.door, machine: appKey(id) }
  }

  /** The machine of the sessions whose tabs the app has, for its `localhost`. */
  serves(id: string, device: string | undefined, machine: string, project: string): boolean {
    const app = this.apps.get(id)
    return app !== undefined && app.device === device && [...app.callers].some((each) => each.startsWith(`${machine}\0${project}/`))
  }

  /** Why a new tab is not in the app, with what the hub knew of the person this second. */
  private notHere(caller: Caller, name: string, why: NotInApp, want: AppWant, app: App | undefined): void {
    const presence = app?.presence
    const from = this.writers.get(callerKey(caller))?.id
    const known =
      why === 'away'
        ? 'no app of this person is connected'
        : presence === undefined
          ? 'the app has told nothing of the person'
          : `last message from ${from === undefined ? 'no app' : from === app!.id ? 'it' : 'another app'}, app window ${presence.front ? 'in front' : 'behind'}, ${Math.round(presence.idleMs / 1_000)} s without mouse or keyboard, chat ${presence.chats.includes(callerKey(caller)) ? 'open' : 'not open'}, computer ${presence.locked ? 'locked' : 'unlocked'}`
    this.deps.log(tabLine(caller, name, `not in the app: ${why} (asked ${want}; ${known})`))
  }

  /** The app the person last wrote the caller's chat from, while it is connected, of the device that wrote and may work in the project. */
  private async writtenFrom(caller: Caller): Promise<App | undefined> {
    const from = this.writers.get(callerKey(caller))
    const app = from === undefined ? undefined : this.apps.get(from.id)
    if (app?.line === undefined || app.device !== from!.device) return undefined
    return (await this.deps.may(app.device, caller.project)) ? app : undefined
  }

  private namesOf(key: string): string[] {
    return [...(this.tabs.get(key)?.keys() ?? [])]
  }

  /** What waits for a person's yes in the apps' tabs, each app's by its id. */
  cards(): Array<[app: string, cards: ConsentCard[]]> {
    return [...this.apps.values()].map(({ id, cards }) => [id, cards])
  }

  /** The settings changed: a call under way goes on by the new ones, and does not wait for the next call to bring them. */
  rulesChanged(): void {
    for (const app of this.apps.values()) {
      const places = new Set([...app.callers].map((key) => key.slice(0, key.indexOf('/', key.indexOf('\0')))))
      for (const place of places) {
        const [machine, project] = place.split('\0') as [string, string]
        this.say(app, { kind: 'rules', machine, project, ...this.deps.rulesOf(project) })
      }
    }
  }

  answer(app: string, id: string, answer: ConsentAnswer): void {
    this.say(this.apps.get(app), { kind: 'consent', id, answer })
  }

  /** For good: no app is let in after it. */
  close(): void {
    this.over = true
    for (const app of [...this.apps.values()]) this.leave(app)
  }

  /** Whether an app of this device has its line. */
  online(device: string | undefined): boolean {
    return this.appOf(device) !== undefined
  }

  /** Part of the file `file` in the app of `device`, with its whole size. Throws a notice. */
  async readDownload(device: string | undefined, of: Omit<Ask, 'kind' | 'id' | 'act' | 'offset' | 'length'>, offset: number, length: number): Promise<{ size: number; data: string }> {
    const part = await this.askDownload(device, { ...of, act: 'read', offset, length })
    if (part.failed !== undefined) throw new NoticeError(part.failed)
    if (part.size === undefined || part.data === undefined) throw fail('browser.fileGone', {})
    return { size: part.size, data: part.data }
  }

  /** The person stops a file in the app of `device`, or takes it again. Throws a notice. */
  async actDownload(device: string | undefined, of: Omit<Ask, 'kind' | 'id' | 'offset' | 'length'>): Promise<void> {
    const { failed } = await this.askDownload(device, of)
    if (failed !== undefined) throw new NoticeError(failed)
  }

  private async askDownload(device: string | undefined, ask: Omit<Ask, 'kind' | 'id'>): Promise<Part> {
    const app = this.appOf(device)
    if (app === undefined) throw fail('browser.appOffline', {})
    const id = randomUUID()
    let timer: NodeJS.Timeout | undefined
    const part = await new Promise<Part | undefined>((done) => {
      this.reads.set(id, done)
      timer = setTimeout(() => done(undefined), PART_MS).unref()
      this.say(app, { kind: 'download', id, ...ask })
    })
    clearTimeout(timer)
    this.reads.delete(id)
    if (part === undefined) throw fail('browser.appOffline', {})
    return part
  }

  private appOf(device: string | undefined): App | undefined {
    return [...this.apps.values()].find((app) => app.device === device && app.line !== undefined)
  }

  /** Only of projects its device may work in. */
  private async took(app: App, files: TabDownload[]): Promise<void> {
    const allowed = new Set<string>()
    for (const project of new Set(files.map((file) => file.project))) if (await this.deps.may(app.device, project)) allowed.add(project)
    if (this.apps.get(app.id) === app) this.deps.downloads(app.device, files.filter((file) => allowed.has(file.project)))
  }

  /** Of several apps the one where the person was last. */
  private async nearest(project: string): Promise<App | undefined> {
    for (const app of [...this.apps.values()].filter((each) => each.line !== undefined).sort((a, b) => Number(a.presence?.locked ?? false) - Number(b.presence?.locked ?? false) || b.touched - a.touched)) {
      if (await this.deps.may(app.device, project)) return app
    }
    return undefined
  }

  private async run(app: App, key: string, machine: string, scope: TasksScope, work: Work): Promise<AppAnswer> {
    const id = randomUUID()
    app.callers.add(key)
    let timer: NodeJS.Timeout | undefined
    const told = await new Promise<Told | undefined>((done) => {
      app.calls.set(id, { machine, done })
      timer = setTimeout(() => done(undefined), CALL_MS).unref()
      this.say(app, { ...work, id, machine, scope, ...this.deps.rulesOf(scope.project ?? '') })
    })
    clearTimeout(timer)
    app.calls.delete(id)
    if (told === undefined) return { at: 'lost', tabs: this.namesOf(key) }
    const tabs = new Map([...(this.tabs.get(key) ?? [])].filter(([, each]) => each !== app.id))
    for (const name of told.tabs) tabs.set(name, app.id)
    if (tabs.size === 0) this.tabs.delete(key)
    else this.tabs.set(key, tabs)
    return { at: 'app', reply: told.reply, tabs: [...tabs.keys()], files: told.files }
  }

  /** The tabs the person opened go on where this hub, or an app away for long, had lost them. An app's word on whose they are is checked: they lead to a machine's `localhost`. */
  private async kept(app: App, tabs: readonly KeptTabs[]): Promise<void> {
    for (const { machine, scope, names } of tabs) {
      const caller = callerOfScope(scope)
      if (!(await this.deps.works(machine, caller.project)) || !(await this.deps.may(app.device, caller.project)) || this.apps.get(app.id) !== app) continue
      const key = `${machine}\0${callerKey(caller)}`
      app.callers.add(key)
      const known = this.tabs.get(key) ?? new Map<string, string>()
      for (const name of names) if (!known.has(name)) known.set(name, app.id)
      if (known.size > 0) this.tabs.set(key, known)
      this.say(app, { kind: 'rules', machine, project: caller.project, ...this.deps.rulesOf(caller.project) })
    }
  }

  private async list(key: string, machine: string, ask: AppAsk, ids: string[]): Promise<AppAnswer> {
    let whole: Extract<AppAnswer, { at: 'app' }> | undefined
    for (const id of ids) {
      const app = this.apps.get(id)
      const answer = app === undefined ? undefined : await this.run(app, key, machine, ask.scope, { kind: 'call', message: ask.message, files: [], ...(ask.here !== undefined && { here: ask.here }) })
      if (answer?.at !== 'app') continue
      const more = whole === undefined ? [] : textOfReply(answer.reply).split('\n').slice(1)
      whole = whole === undefined ? answer : { ...answer, reply: withTexts(whole.reply, (text) => [text, ...more].join('\n')) }
    }
    return whole ?? { at: 'machine', why: 'away', tabs: this.namesOf(key) }
  }

  private async secret(app: App, ask: Extract<AppUp, { kind: 'secret' }>): Promise<void> {
    const known = app.callers.has(`${ask.machine}\0${ask.project}/${ask.task ?? ask.chat ?? ''}`)
    const answer: SecretAnswer = known ? await this.deps.secret(ask).catch(() => ({ kind: 'away', why: 'Even Keel did not answer, so nothing was typed: try again in a minute' })) : { kind: 'missing' }
    this.say(app, { kind: 'secret', id: ask.id, answer })
  }

  private say(app: App | undefined, down: AppDown): void {
    if (app === undefined) return
    if (app.line === undefined) app.waiting.push(down)
    else app.line.send(down)
  }

  private leave(app: App): void {
    clearTimeout(app.gone)
    if (this.apps.get(app.id) !== app) return
    this.apps.delete(app.id)
    app.line?.close()
    app.line = undefined
    for (const [key, tabs] of [...this.tabs]) {
      for (const [name, id] of [...tabs]) {
        if (id !== app.id) continue
        tabs.delete(name)
        this.deps.log(tabLine(callerOfKey(key.slice(key.indexOf('\0') + 1)), name, 'closed: the desktop app is gone'))
      }
      if (tabs.size === 0) this.tabs.delete(key)
    }
    for (const { done } of [...app.calls.values()]) done(undefined)
    this.door.drop(appKey(app.id))
    if (app.cards.length > 0) this.deps.changed()
    this.deps.log('browser: a desktop app is gone')
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }
}
