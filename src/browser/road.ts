import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join, relative, sep } from 'node:path'
import type { TasksScope } from '../taskmcp/calls.js'
import { callerKey, callerOfScope, CARRIED_LIMIT, scopeOf, textOfReply, toolReply, withTexts, type AppAnswer, type AppAsk, type AppMove, type CallFile, type Message, type NotInApp } from './app-call.js'
import { DOWNLOADS, saveDownload } from './downloads.js'
import { BrowserRefused } from './engine.js'
import { withFiles } from './folder.js'
import type { Caller } from './host.js'
import type { LeftTab } from './left-tab.js'
import type { TabTarget } from './live.js'
import { DATA } from './server.js'
import { stepsOf } from './steps.js'
import { refusalOf, tabLine } from './tab-log.js'
import type { UnshownPage } from './unshown.js'
import { asNotice, fail, NoticeError } from '../notice/notice.js'

const MAIN = 'main'
/** As the browser of a machine names a tab of the person. */
const NEW = 'tab'
const NONE_OPEN = 'no tab is open'

const LOST =
  "this tab was in the user's desktop app, and the app went away in the middle of the call: what the call did is not known, and it was not repeated. The tab is gone. Open its address again with tab_open, which opens it on this machine, and look at the page before you repeat a step"
const GONE = "this tab was in the user's desktop app, and the app is not connected any more: nothing was done, and the tab is gone. Open its address again with tab_open: it opens on this machine"
const HUB_AWAY = "this tab is in the user's desktop app, and Even Keel's hub, which leads there, does not answer: what the call did is not known, and it was not repeated. Look at the page in a minute, or open its address on this machine: tab_open with where machine"
/** How the browser server of an app before BTN-2714 refuses the call. */
const NO_LEAVE = 'there is no tool tab_leave'
const OLD_APP = "the user's desktop app is of a version that cannot leave them a tab, so nothing was changed: ask them to update the app, or to sign in or pass the captcha in the tab as it stands"
const MOVED = "The user moved this tab into their desktop app, on their computer: its address was opened anew there, so the fields are empty and the refs you had point at nothing."
const NOT_DONE = 'Nothing of this call was done. What is on the page now:'
const IN_APP = "The tab is open in the user's desktop app, on their computer."
const HERE = 'The tab is open in the browser of this machine.'
const UNHEARD = "The tab is open in the browser of this machine: Even Keel's hub does not answer."
const WHY: Record<NotInApp, string> = {
  away: "The tab is open in the browser of this machine: the user's desktop app is not connected.",
  locked: "The tab is open in the browser of this machine: the user's computer is locked or asleep.",
  elsewhere: "The tab is open in the browser of this machine: the user's last message in this chat did not come from their desktop app, and they are not at it with this chat open.",
}

/** The app a tab of the person goes to, and the names of the caller's tabs the hub knows in the apps. */
export interface IntoApp {
  app: string
  taken: readonly string[]
}

export interface BrowserRoadDeps {
  /** The browser of this machine. */
  local: { handle(message: Message, scope: TasksScope): Promise<Message | null> }
  /** Asks the hub's app; `undefined` — the hub is unreachable. */
  app(ask: AppAsk | AppMove): Promise<AppAnswer | undefined>
  /** Takes a tab out of this machine's browser. */
  leave(tab: TabTarget): Promise<LeftTab>
  /** Opens an address in this machine's browser for the person. */
  openFor(tab: TabTarget, url: string | null): Promise<string>
  /** The session's folder. */
  folder(caller: Caller): string | undefined
  /** The address of a page file of the session's folder, served by this machine. */
  fileAddress(caller: Caller, file: string): Promise<string>
  /** The same for a tab of the person: a refusal is a notice. */
  personFile(caller: Caller, file: string): Promise<string>
  /** Whether this machine's browser has the tab. */
  has(caller: Caller, name: string): Promise<boolean>
  /** Whether a restart or a crash closed the tab in this machine's browser, and nobody has opened it again (BTN-2592). */
  lost(caller: Caller, name: string): Promise<boolean>
  /** The names stand in the app: this machine keeps nothing of them to open again. */
  inApp(caller: Caller, names: readonly string[]): void
  /** Of `files`, the page files of the session's folder that no tab of this machine's browser shows. */
  unshown(caller: Caller, files: readonly string[]): Promise<Array<UnshownPage & { address: string }>>
  log(line: string): void
}

/**
 * The browser server as a session's machine answers it (BTN-2365, `docs/browser/app.md`): each call goes whole to where
 * its tab lives, in this machine's browser or in the person's desktop app.
 */
export class BrowserRoad {
  /** The names of the tabs in the app, by their caller. */
  private readonly there = new Map<string, Set<string>>()
  /** The tabs a person moved into the app that their agent has not heard of yet. */
  private readonly untold = new Set<string>()
  /** The calls at work that may hand a file address to the app, counted by their caller. */
  private readonly handing = new Map<string, number>()

  constructor(private readonly deps: BrowserRoadDeps) {}

  /** The callers with tabs in the app. */
  callers(): ReadonlySet<string> {
    return new Set(this.there.keys())
  }

  /** The callers whose page folders are held: an address may be given out with no tab known to stand at it yet. */
  opening(): ReadonlySet<string> {
    return new Set(this.handing.keys())
  }

  /** The person takes a tab of this machine into their app `app` ("Open here"); the next answer about it says so. Throws a notice. */
  move(tab: TabTarget, app: string): Promise<void> {
    return this.hold(tab, () => this.moveHeld(tab, app))
  }

  private async moveHeld({ name, ...caller }: TabTarget, app: string): Promise<void> {
    const left = await this.deps.leave({ ...caller, name })
    const scope = scopeOf(caller)
    const names = () => this.there.get(callerKey(caller)) ?? []
    // Before the app answers: a call that comes meanwhile is for the tab there.
    this.keep(caller, [...names(), name])
    this.untold.add(tabKey(caller, name))
    const answer = await this.deps.app({ app, scope, name, left })
    if (answer?.at === 'app' && answer.tabs.includes(name)) return this.keep(caller, answer.tabs)
    this.untold.delete(tabKey(caller, name))
    this.keep(caller, [...names()].filter((each) => each !== name))
    this.deps.log(tabLine(caller, name, 'not moved to the desktop app: opened here again'))
    await this.deps.openFor({ ...caller, name }, left.url === '' ? null : left.url)
    throw fail('browser.notMoved', {})
  }

  /**
   * Opens a tab for the person, in their app (`into`) or in this machine's browser: a new one under a name nobody has, or
   * `name` again. It is the session's from its first moment, as one opened in a browser is; an app that is away leaves it
   * to this machine. A tab `name` that stands on this machine is moved to the app. `file` — a page file of the session's
   * folder instead of the address (BTN-2566).
   */
  openFor(tab: TabTarget, url: string | null, into: IntoApp | undefined, file?: string): Promise<string> {
    return this.hold(tab, () => this.openHeld(tab, url, into, file))
  }

  private async openHeld({ name, ...caller }: TabTarget, url: string | null, into: IntoApp | undefined, file?: string): Promise<string> {
    if (into !== undefined && name !== '' && !into.taken.includes(name) && (await this.deps.has(caller, name))) {
      await this.move({ ...caller, name }, into.app)
      return name
    }
    const address = file === undefined ? url : await this.deps.personFile(caller, file)
    if (into === undefined) {
      const opened = await this.deps.openFor({ ...caller, name }, address)
      // The hub lets a named tab open here only when no app holds it: this machine answers for the name from now on.
      if (name !== '') this.forget(caller, opened)
      return opened
    }
    const { app, taken } = into
    const names = [...(this.there.get(callerKey(caller)) ?? []), ...taken]
    let free = name === '' ? NEW : name
    for (let number = 2; name === '' && (names.includes(free) || (await this.here(caller, free))); number++) free = `${NEW}-${number}`
    const answer = await this.deps.app({ app, scope: scopeOf(caller), name: free, left: { url: address ?? '', cookies: [], storage: {} }, lasts: true })
    if (answer === undefined) this.deps.log(tabLine(caller, free, 'not in the app: the hub does not answer'))
    if (answer?.at !== 'app') {
      this.forget(caller, free)
      return this.deps.openFor({ ...caller, name: free }, address)
    }
    this.keep(caller, answer.tabs)
    const { notice } = answer.reply
    if (notice !== undefined) throw new NoticeError(asNotice(notice))
    if (!answer.tabs.includes(free)) throw fail('browser.tabNotOpened', {})
    return free
  }

  /** Of `files`, the page files of the session's folder that stand in no tab of the caller, here or in the app; none while the app cannot be asked. */
  async unshown(caller: Caller, files: readonly string[]): Promise<UnshownPage[]> {
    const left = await this.deps.unshown(caller, files)
    if (left.length === 0) return []
    const message = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'tab_list', arguments: {} } }
    const answer = await this.ask(caller, { scope: scopeOf(caller), message, want: 'known', files: [] })
    if (answer === undefined || answer.at === 'lost') return []
    const shown = new Set(answer.at === 'app' ? textOfReply(answer.reply).split(/\s+/).map((word) => word.replace(/[?#].*$/, '')) : [])
    return left.filter(({ address }) => !shown.has(address)).map(({ path, file }) => ({ path, file }))
  }

  async handle(message: Message, scope: TasksScope): Promise<Message | null> {
    const params = message.params as { name?: unknown; arguments?: unknown } | undefined
    const tool = message.method === 'tools/call' ? params?.name : undefined
    const { id } = message
    if (id === undefined || id === null || typeof tool !== 'string') return this.deps.local.handle(message, scope)
    const args = typeof params?.arguments === 'object' && params.arguments !== null ? (params.arguments as Message) : {}
    const named = args.tab
    const tab = typeof named === 'string' && named.trim() !== '' ? named.trim() : MAIN
    const started = Date.now()
    const where = tool === 'tab_open' && typeof args.where === 'string' && args.where !== '' ? ` where=${args.where}` : ''
    const ended = (outcome: string) => this.deps.log(tabLine(callerOfScope(scope), tool === 'tab_list' || tool === 'tab_grid' ? '-' : tab, `call ${tool}${where}, ${Date.now() - started} ms: ${outcome}`))
    try {
      const reply = tool === 'tab_grid' ? await this.deps.local.handle(message, scope) : await this.route(message, scope, id, tool, tab, args)
      ended(outcomeOf(reply))
      return reply
    } catch (error) {
      ended(`failed: ${refusalOf((error as Error).message)}`)
      throw error
    }
  }

  private async route(message: Message, scope: TasksScope, id: unknown, tool: string, tab: string, args: Message): Promise<Message | null> {
    const caller = callerOfScope(scope)
    const there = this.there.get(callerKey(caller))
    try {
      if (tool === 'tab_list') return await this.list(message, scope)
      if (tool === 'tab_open') {
        this.untold.delete(tabKey(caller, tab))
        return await this.hold(caller, () => this.open(message, scope, caller, tab, args))
      }
      if (there?.has(tab) !== true) {
        // The person may have opened it in the app, or a page there, with no word of it here yet.
        const answer = (await this.here(caller, tab)) ? undefined : await this.beyond(message, scope, caller, args)
        if (answer !== undefined) return answer
        const reply = await this.deps.local.handle(message, scope)
        return this.untold.delete(tabKey(caller, tab)) && reply !== null ? prefixed(reply, MOVED) : reply
      }
      if (!this.untold.delete(tabKey(caller, tab)) || tool === 'tab_close') return await this.known(message, scope, caller, args)
      if (tool !== 'tab_act' && tool !== 'tab_motion') return prefixed(await this.known(message, scope, caller, args), MOVED)
      // Its steps were meant for the page before: a ref may name another thing of the new one.
      const look = await this.known({ ...message, params: { name: 'tab_look' } }, scope, caller, { tab })
      const said = prefixed(look, `${MOVED} ${NOT_DONE}`)
      return { ...said, result: { ...(said.result as Message), isError: true } }
    } catch (error) {
      if (error instanceof BrowserRefused) return toolReply(id, error.message, true)
      throw error
    }
  }

  private async open(message: Message, scope: TasksScope, caller: Caller, tab: string, { where, ...args }: Message): Promise<Message | null> {
    if (where !== undefined && where !== '' && where !== 'app' && where !== 'machine') throw new BrowserRefused('where is app or machine')
    const plain = withArguments(message, args)
    const there = this.there.get(callerKey(caller))?.has(tab) === true
    const here = !there && (await this.here(caller, tab))
    if (where === 'machine') {
      if (there) {
        await this.known({ ...message, params: { name: 'tab_close', arguments: { tab } } }, scope, caller, { tab })
        // Closed or not, the name is this machine's from here on.
        this.forget(caller, tab)
      }
      return noted(await this.deps.local.handle(plain, scope), here ? undefined : HERE)
    }
    if (here && where !== 'app') return this.deps.local.handle(plain, scope)
    const file = typeof args.file === 'string' && args.file.trim() !== '' ? args.file.trim() : undefined
    // The app has no such file: it opens the address this machine gives it at.
    const { file: _, ...rest } = args
    const wanted = file === undefined || args.url !== undefined ? plain : withArguments(message, { ...rest, url: await this.deps.fileAddress(caller, file) })
    const answer = await this.ask(caller, { scope, message: wanted, want: there ? 'known' : where === 'app' ? 'app' : 'any', files: [] })
    if (answer === undefined) this.deps.log(tabLine(caller, tab, 'not in the app: the hub does not answer'))
    if (answer?.at === 'lost') return toolReply(message.id, LOST, true)
    if (answer?.at === 'app') {
      const opened = answer.tabs.includes(tab)
      // One name is one tab: the one here gave its place up.
      if (here && opened) await this.deps.local.handle({ jsonrpc: '2.0', id: message.id, method: 'tools/call', params: { name: 'tab_close', arguments: { tab } } }, scope)
      return noted(await this.taken(caller, answer), there || !opened ? undefined : IN_APP)
    }
    return noted(await this.deps.local.handle(plain, scope), here ? undefined : answer === undefined ? UNHEARD : WHY[answer.why])
  }

  /** A call to a tab that lives in the app. */
  private async known(message: Message, scope: TasksScope, caller: Caller, args: Message): Promise<Message> {
    const { args: carried, files } = await this.attached(caller, args)
    const answer = await this.ask(caller, { scope, message: withArguments(message, carried), want: 'known', files })
    if (answer?.at === 'app') return textOfReply(answer.reply) === NO_LEAVE ? toolReply(message.id, OLD_APP, true) : this.taken(caller, answer)
    return toolReply(message.id, answer === undefined ? HUB_AWAY : answer.at === 'lost' ? LOST : GONE, true)
  }

  /** A call to a tab this machine knows nothing of; `undefined` — it is in no app either. */
  private async beyond(message: Message, scope: TasksScope, caller: Caller, args: Message): Promise<Message | undefined> {
    const had = this.there.has(callerKey(caller))
    const { args: carried, files } = await this.attached(caller, args)
    const answer = await this.ask(caller, { scope, message: withArguments(message, carried), want: 'known', files })
    if (answer?.at === 'app') return this.taken(caller, answer)
    return had || answer?.at === 'lost' ? toolReply(message.id, answer === undefined ? HUB_AWAY : answer.at === 'lost' ? LOST : GONE, true) : undefined
  }

  private async list(message: Message, scope: TasksScope): Promise<Message | null> {
    const caller = callerOfScope(scope)
    const [here, answer] = [await this.deps.local.handle(message, scope), await this.ask(caller, { scope, message, want: 'known', files: [] })]
    if (here === null || answer?.at !== 'app') return here
    const app = await this.taken(caller, answer)
    if (textOfReply(app) === NONE_OPEN) return here
    const marked = withTexts(app, (text) => text.split('\n').map((line, index) => (index === 0 ? line : `${line} (in the user's desktop app)`)).join('\n'))
    if (textOfReply(here) === NONE_OPEN) return marked
    const [, ...lines] = textOfReply(marked).split('\n')
    return withTexts(here, (text) => [text, ...lines].join('\n'))
  }

  private async ask(caller: Caller, ask: AppAsk): Promise<AppAnswer | undefined> {
    const answer = await this.deps.app(ask)
    // A hub that is away for a moment says nothing of the app: its tabs stay known.
    if (answer !== undefined) this.keep(caller, answer.tabs)
    return answer
  }

  private async hold<T>(caller: Caller, work: () => Promise<T>): Promise<T> {
    const key = callerKey(caller)
    this.handing.set(key, (this.handing.get(key) ?? 0) + 1)
    try {
      return await work()
    } finally {
      const left = this.handing.get(key)! - 1
      if (left === 0) this.handing.delete(key)
      else this.handing.set(key, left)
    }
  }

  private keep(caller: Caller, tabs: readonly string[]): void {
    if (tabs.length === 0) this.there.delete(callerKey(caller))
    else this.there.set(callerKey(caller), new Set(tabs))
    this.deps.inApp(caller, tabs)
  }

  /** The tab is this machine's: open in its browser, or waiting to be opened there again. */
  private async here(caller: Caller, name: string): Promise<boolean> {
    return (await this.deps.has(caller, name)) || this.deps.lost(caller, name)
  }

  private forget(caller: Caller, tab: string): void {
    this.keep(caller, [...(this.there.get(callerKey(caller)) ?? [])].filter((name) => name !== tab))
    this.untold.delete(tabKey(caller, tab))
  }

  /** The arguments with the files of `attach` by their paths from the session's folder, and those files. */
  private async attached(caller: Caller, args: Message): Promise<{ args: Message; files: CallFile[] }> {
    const files = new Map<string, CallFile>()
    const folder = this.deps.folder(caller)
    let size = 0
    const changed: Message = {}
    for (const name of ['steps', 'start', 'again']) {
      const steps = parsed(args[name])
      if (steps === undefined) continue
      const real = await withFiles(stepsOf(steps), folder)
      if (!real.some((step) => step.do === 'attach')) continue
      const root = await realpath(folder!)
      const carried: unknown[] = []
      for (const [index, step] of real.entries()) {
        if (step.do !== 'attach') {
          carried.push(steps[index])
          continue
        }
        const paths = step.files.map((path) => relative(root, path).split(sep).join('/'))
        for (const [at, path] of paths.entries()) {
          if (files.has(path)) continue
          const data = await readFile(step.files[at]!)
          if ((size += data.length) > CARRIED_LIMIT) throw new BrowserRefused(`the files are over ${CARRIED_LIMIT / 1024 / 1024} MB together, more than goes to the user's desktop app at once; nothing was done. Open the tab on this machine for them: tab_open with where machine`)
          files.set(path, { path, data: data.toString('base64') })
        }
        carried.push({ ...(steps[index] as Message), files: paths })
      }
      changed[name] = carried
    }
    return { args: { ...args, ...changed }, files: [...files.values()] }
  }

  /** The app's answer, with the files its pages gave put into the session's folder under free names. */
  private async taken(caller: Caller, { reply, files }: Extract<AppAnswer, { at: 'app' }>): Promise<Message> {
    if (files.length === 0) return reply
    const folder = this.deps.folder(caller)
    const names = new Map<string, string>()
    const staging = await mkdtemp(join(tmpdir(), 'even-keel-app-'))
    try {
      for (const { path, data } of files) {
        const from = join(staging, randomUUID())
        try {
          await writeFile(from, Buffer.from(data, 'base64'), { mode: 0o600 })
          if (folder === undefined) throw new Error('the session has no folder')
          names.set(path, [...DOWNLOADS, (await saveDownload(folder, from, basename(path))).name].join('/'))
        } catch (error) {
          this.deps.log(`browser: a file from the desktop app was not saved: ${(error as Error).message}`)
          names.set(path, `(not saved into the session's folder) ${path}`)
        }
      }
    } finally {
      await rm(staging, { recursive: true, force: true }).catch(() => {})
    }
    return withTexts(reply, (text) => [...names].filter(([from, to]) => from !== to).reduce((said, [from, to]) => said.replaceAll(`downloaded ${from} `, `downloaded ${to} `), text))
  }
}

function withArguments(message: Message, args: Message): Message {
  return { ...message, params: { ...(message.params as Message), arguments: args } }
}

/** How a call ended, in a word; a refusal with its first line. */
function outcomeOf(reply: Message | null): string {
  if ((reply?.result as { isError?: boolean } | undefined)?.isError !== true) return 'ok'
  const why = textOfReply(reply!).split('\n').find((line) => line !== DATA && line !== '') ?? ''
  return `failed: ${refusalOf(why)}`
}

const tabKey = (caller: Caller, name: string) => `${callerKey(caller)}\0${name}`

const prefixed = (reply: Message, line: string): Message => withTexts(reply, (text, index) => (index === 0 ? `${line}\n${text}` : text))

/** The answer of `tab_open` with the place before it; a refusal says enough by itself. */
function noted(reply: Message | null, place: string | undefined): Message | null {
  return reply === null || place === undefined || (reply.result as { isError?: boolean } | undefined)?.isError === true ? reply : prefixed(reply, place)
}

/** The steps as they came; `undefined` — none. A list that cannot be read is refused by whoever has the tab. */
function parsed(raw: unknown): unknown[] | undefined {
  let list = raw
  if (typeof raw === 'string' && raw.trim() !== '') {
    try {
      list = JSON.parse(raw)
    } catch {
      return undefined
    }
  }
  if (Array.isArray(list)) return list.length === 0 ? undefined : list
  return typeof list === 'object' && list !== null ? [list] : undefined
}
