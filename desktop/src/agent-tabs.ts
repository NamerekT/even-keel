import { createHash } from 'node:crypto'
import { mkdirSync, rmSync } from 'node:fs'
import { mkdir, open, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import type { BrowserContext } from 'playwright-core'
import { Addresses, isLoopbackAddress, isLoopbackIp, thisMachine, type Places } from '../../src/browser/addresses.js'
import { callerKey, callerOfScope, CARRIED_LIMIT, scopeOf, textOfReply, toolReply, withTexts, type AppDown, type AppHere, type AppRules, type AppUp, type CallFile, type KeptTabs, type Message } from '../../src/browser/app-call.js'
import { agentTabId } from '../../src/browser/app-name.js'
import { asksOf } from '../../src/browser/asks.js'
import type { CaptureRoom } from '../../src/browser/capture.js'
import { DownloadRecords } from '../../src/browser/download-records.js'
import { isInside } from '../../src/browser/folder.js'
import { fail, NoticeError } from '../../src/notice/notice.js'
import { SHARE_LIMIT } from '../../src/sessions/share.js'
import { Browsers, type Caller } from '../../src/browser/host.js'
import type { BrowsersDeps } from '../../src/browser/host-types.js'
import type { TabSink } from '../../src/browser/live.js'
import type { OwnerTabs } from '../../src/browser/owner-tabs.js'
import type { SecretAnswer } from '../../src/browser/secret-answer.js'
import { BrowserMcp } from '../../src/browser/server.js'
import { tabLine } from '../../src/browser/tab-log.js'
import { parsed } from '../../src/browser/sites.js'
import type { Tab } from '../../src/browser/tab.js'
import type { CarryTab } from '../../src/link/tab-line.js'

/** Over the wait of the hub for its own answer (`useSecret`). */
const SECRET_MS = 20_000
/** The most one part of a file is read at once for the hub. */
const PART_BYTES = 2 * 1024 * 1024
const AWAY: SecretAnswer = { kind: 'away', why: 'Even Keel did not answer, so nothing was typed: try again in a minute' }

/** Whose sign-ins and whose `localhost` a tab has. */
export interface AgentPlace {
  machine: string
  project: string
}

/** A tab of a session as it stands in the app. */
export interface AgentTab extends AgentPlace {
  /** `agentTabId`. */
  id: string
  name: string
  tab: Tab
  tabs: OwnerTabs
  /** Closes it as the person does: the agent hears of it. `why` — the app did it by itself. */
  close(why?: string): void
  /** A `tab:` line about it, for the log here and the hub's. */
  told(event: string): void
}

export interface AgentTabsDeps {
  /** A folder for this alone. */
  dir: string
  /** The files its tabs have taken, which stay through every start and hub. */
  downloadsDir: string
  /** `BrowsersDeps.own`: where the person's downloads go. */
  own?: BrowsersDeps['own']
  version: string
  /** The address the app reaches the hub by. */
  hub(): string | null
  /** The app's pages as a browser for the project of that machine. */
  context(place: AgentPlace, downloadsPath: string): Promise<BrowserContext>
  say(up: AppUp): void
  /** Shows a tab to the hub, for the person elsewhere, by the channel the hub named. */
  carry: CarryTab
  /** `BrowsersDeps.resize`. */
  resize(tab: Tab, size: { width: number; height: number }): boolean
  /** `BrowsersDeps.sizeOf`. */
  sizeOf(tab: Tab): { width: number; height: number } | undefined
  /** `BrowsersDeps.paints`. */
  paints(tab: Tab): boolean
  /** `BrowsersDeps.leaves`. */
  leaves?: NonNullable<BrowsersDeps['leaves']>
  /** `BrowsersDeps.bare`. */
  bare?: NonNullable<BrowsersDeps['bare']>
  /** `BrowsersDeps.captures`. */
  captures?: () => Promise<CaptureRoom>
  /** A tab has its name. */
  came(tab: AgentTab): void
  log(line: string): void
}

type Call = Extract<AppDown, { kind: 'call' }>
type Watch = Extract<AppDown, { kind: 'watch' }>
type Work = Call | Watch | Extract<AppDown, { kind: 'move' }>

/** The browser of one machine's sessions. */
interface Machine {
  browsers: Browsers
  mcp: BrowserMcp
  rules: Map<string, AppRules>
  here: AppHere | undefined
  callers: Map<string, Whose>
}

interface Whose {
  caller: Caller
  folder: string
  tabs: OwnerTabs | undefined
  /** At work now. */
  calls: number
  /** A tab on its way from the machine: the calls after it are for the tab here. */
  moving: Promise<unknown>
}

/**
 * What a tab of the app never opens: Even Keel itself, and what the proxy does not lead to the session's machine. The app
 * would open its own computer there, and `localhost` is a free address to the agent. `here` — the session's machine: its
 * addresses are free too, but not one that is this computer's as well, as a container bridge's, unless they are one.
 */
export function appAddresses(closed: () => readonly string[], here: () => AppHere | undefined = () => undefined, mine: () => readonly string[] = thisMachine): Places {
  const isSame = (): boolean => {
    const own = mine()
    const hosts = here()?.hosts ?? []
    return own.length > 0 && own[0] === hosts[0] && own.slice(1).some((ip) => hosts.includes(ip))
  }
  const addresses = new Addresses({
    ports: () => here()?.ports ?? [],
    urls: closed,
    here: () => here()?.hosts ?? [],
    elsewhere: (ip) => (isLoopbackIp(ip) || mine().includes(ip)) && !isSame(),
  })
  return {
    met: (raw, ip) => addresses.met(raw, ip),
    placeOf: async (raw, rules) => {
      const url = parsed(raw)
      return url !== undefined && url.hostname !== '' && isLoopbackAddress(url) && !isLed(url.hostname) ? 'closed' : addresses.placeOf(raw, rules)
    },
  }
}

/** What Chromium itself takes for this computer, and so gives to the proxy (`<-loopback>`). */
export const isLed = (host: string): boolean => host === 'localhost' || host.endsWith('.localhost') || host === '[::1]' || /^127\.\d+\.\d+\.\d+$/.test(host)

/** The newest stand last: what is one for all projects is read from there. */
function keep(rules: Map<string, AppRules>, project: string, given: AppRules): void {
  rules.delete(project)
  rules.set(project, given)
}

/** A name of a folder out of what the hub calls a thing. */
const folderOf = (name: string): string => createHash('sha256').update(name).digest('hex').slice(0, 16)

/**
 * The tabs of the sessions in the app (BTN-2365, `docs/browser/app.md`): the same browser code as on a session's machine,
 * over the app's own pages. A call comes whole from the hub, and its answer goes back whole.
 */
export class AgentTabs {
  private readonly machines = new Map<string, Machine>()
  private readonly secrets = new Map<string, (answer: SecretAnswer) => void>()
  private newest = 0
  /** The hub takes `tab:` lines. */
  private logs = false
  readonly records: DownloadRecords
  private telling: NodeJS.Immediate | undefined

  constructor(private readonly deps: AgentTabsDeps) {
    this.clean()
    this.records = new DownloadRecords(deps.downloadsDir)
    this.records.onChange(() => (this.telling ??= setImmediate(() => this.tellDownloads())))
  }

  private tellDownloads(): void {
    this.telling = undefined
    this.deps.say({ kind: 'downloads', files: this.records.list() })
  }

  take(down: AppDown): void {
    switch (down.kind) {
      case 'hello':
        this.logs = down.logs === true
        if (down.fresh && down.keeps === true) this.forgotten()
        else if (down.fresh) this.reset()
        this.tellDownloads()
        return
      case 'download':
        return void this.download(down)
      case 'call':
      case 'move':
      case 'watch':
        return void this.work(down)
      case 'rules': {
        const rules = this.machines.get(down.machine)?.rules
        if (rules?.has(down.project) === true) keep(rules, down.project, down)
        return
      }
      case 'close':
        return void this.machines.get(down.machine)?.browsers.closeFor({ ...callerOfScope(down.scope), name: down.name }).catch((error: unknown) => this.deps.log(`agent tabs: ${(error as Error).message}`))
      case 'consent':
        for (const { browsers } of this.machines.values()) if (browsers.consents.cards().some(({ id }) => id === down.id)) browsers.consents.answer(down.id, down.answer)
        return
      case 'secret':
        return this.secrets.get(down.id)?.(down.answer)
    }
  }

  /** The person, from elsewhere or here, takes a part of a file, stops it or takes it again. */
  private async download({ id, project, chat, file, act, offset = 0, length = 0 }: Extract<AppDown, { kind: 'download' }>): Promise<void> {
    try {
      const record = this.records.find(file)
      if (record === undefined || record.project !== project || record.chat !== chat) throw fail('browser.fileGone', {})
      if (act !== 'read') {
        const control = this.records.control(file)
        if (control === undefined) throw fail('browser.fileGone', {})
        if (act === 'cancel') control.cancel()
        else await control.retry()
        return this.deps.say({ kind: 'part', id })
      }
      const handle = record.path === undefined ? undefined : await open(record.path, 'r').catch(() => undefined)
      if (handle === undefined) throw fail('browser.fileGone', {})
      try {
        const buffer = Buffer.alloc(Math.max(0, Math.min(length, PART_BYTES)))
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, offset)
        const { size } = await handle.stat()
        this.deps.say({ kind: 'part', id, size, data: buffer.subarray(0, bytesRead).toString('base64') })
      } finally {
        await handle.close()
      }
    } catch (error) {
      this.deps.say({ kind: 'part', id, failed: error instanceof NoticeError ? error.notice : fail('browser.fileGone', {}).notice })
    }
  }

  /** The hub has started anew, or gave this app up: the tabs of the agents are over, and those the person opened go on. */
  private forgotten(): void {
    const tabs: KeptTabs[] = []
    for (const [machine, { browsers, callers }] of this.machines) {
      for (const { caller, tabs: own } of callers.values()) {
        const names: string[] = []
        for (const tab of [...[...(own?.values() ?? [])].filter((each) => !each.closed), ...browsers.asideOf(caller)]) {
          if (tab.lasts) names.push(tab.name)
          else void browsers.closeTab(caller, tab.name, 'by the app: the hub started anew').catch(() => {})
        }
        if (names.length > 0) tabs.push({ machine, scope: scopeOf(caller), names })
      }
    }
    if (tabs.length > 0) this.deps.say({ kind: 'tabs', tabs })
  }

  /** It is another hub, or one that does not take the tabs back. */
  reset(): void {
    const all = [...this.machines.values()]
    this.machines.clear()
    if (all.length === 0) return
    void Promise.all(all.map(({ browsers }) => browsers.close().catch(() => {}))).then(() => {
      if (this.machines.size === 0) this.clean()
    })
  }

  private clean(): void {
    try {
      rmSync(this.deps.dir, { recursive: true, force: true })
    } catch {
      // A file of it is still read by a page: it goes at the next start.
    }
  }

  private async work(down: Work): Promise<void> {
    const machine = this.machineOf(down.machine)
    const caller = callerOfScope(down.scope)
    keep(machine.rules, caller.project, down)
    if (down.kind !== 'watch') machine.here = down.here
    const whose = this.whoseOf(down.machine, machine, caller)
    whose.calls++
    try {
      const answer = down.kind === 'move' ? await this.move(machine, whose, caller, down) : down.kind === 'watch' ? await this.show(machine, whose, caller, down) : await this.call(machine, whose, down)
      const tabs = [...[...(whose.tabs ?? [])].filter(([, tab]) => !tab.closed).map(([name]) => name), ...machine.browsers.asideOf(caller).map(({ name }) => name)]
      if (this.machines.get(down.machine) === machine) this.deps.say({ kind: 'answer', id: down.id, tabs, ...answer })
    } finally {
      whose.calls--
      this.leave(machine, caller)
    }
  }

  private async move({ browsers }: Machine, whose: Whose, caller: Caller, { name, left, lasts }: Extract<Work, { kind: 'move' }>): Promise<{ reply: Message; files: CallFile[] }> {
    const moved = browsers.openFor({ ...caller, name }, left.url === '' ? null : left.url, lasts === true ? { lasts } : { left }).then(
      () => ({}),
      (error: unknown) => {
        this.deps.log(`agent tabs: a tab did not open: ${(error as Error).message}`)
        return error instanceof NoticeError ? { notice: error.notice } : {}
      },
    )
    whose.moving = Promise.all([whose.moving, moved])
    return { reply: await moved, files: [] }
  }

  /** The person looks at the tab elsewhere. A refusal goes by the channel itself, and the hub waits for the answer all the same. */
  private async show({ browsers }: Machine, whose: Whose, caller: Caller, { name, channel, cast }: Watch): Promise<{ reply: Message; files: CallFile[] }> {
    await whose.moving
    const watch = (sink: TabSink) => browsers.watch(caller, name, sink, cast)
    await this.deps.carry(channel, watch).catch((error: unknown) => this.deps.log(`agent tabs: a tab is not shown elsewhere: ${(error as Error).message}`))
    return { reply: {}, files: [] }
  }

  private async call({ mcp }: Machine, whose: Whose, { message, scope, files }: Call): Promise<{ reply: Message; files: CallFile[] }> {
    try {
      await whose.moving
      for (const { path, data } of files) {
        const at = resolve(whose.folder, path)
        if (!isInside(whose.folder, at)) throw new Error(`${path} leads out of the folder of the call`)
        await mkdir(dirname(at), { recursive: true })
        await writeFile(at, Buffer.from(data, 'base64'), { mode: 0o600 })
      }
      const reply = (await mcp.handle(message, scope)) ?? {}
      return await this.given(whose.folder, reply)
    } catch (error) {
      this.deps.log(`agent tabs: a call failed: ${(error as Error).message}`)
      return { reply: toolReply(message.id, 'the desktop app could not do the call: open the tab on the machine of the session, tab_open with where machine', true), files: [] }
    }
  }

  /** The answer with the files of the pages it names. Those of a click of the person wait for the answer that tells of them. */
  private async given(folder: string, reply: Message): Promise<{ reply: Message; files: CallFile[] }> {
    const files: CallFile[] = []
    const heavy: string[] = []
    let size = 0
    for (const [, path] of textOfReply(reply).matchAll(/^downloaded (\.temp\/downloads\/[^/\n]+) in the session's folder, \d+ bytes$/gm)) {
      const at = join(folder, path!)
      const found = await stat(at).catch(() => undefined)
      if (found === undefined) continue
      size += found.size
      if (size > CARRIED_LIMIT) heavy.push(path!)
      else files.push({ path: path!, data: (await readFile(at)).toString('base64') })
      await rm(at, { force: true }).catch(() => {})
    }
    if (heavy.length === 0) return { reply, files }
    return { reply: withTexts(reply, (text) => heavy.reduce((said, path) => said.replace(`downloaded ${path} in the session's folder`, `not brought from the desktop app, too large together with the others: ${path}`), text)), files }
  }

  private machineOf(id: string): Machine {
    const known = this.machines.get(id)
    if (known !== undefined) return known
    const rules = new Map<string, AppRules>()
    const callers = new Map<string, Whose>()
    const of = (project: string) => rules.get(project)
    const dir = join(this.deps.dir, folderOf(id))
    const browsers: Browsers = new Browsers({
      dir,
      env: () => ({}),
      live: () => undefined,
      log: this.deps.log,
      tabLog: (line) => this.tabLog(line),
      onChange: () => this.deps.say({ kind: 'cards', cards: [...this.machines.values()].flatMap((each) => each.browsers.consents.cards()) }),
      addresses: appAddresses(() => [...(this.deps.hub() === null ? [] : [this.deps.hub()!]), ...[...rules.values()].flatMap(({ closed }) => closed)], () => this.machines.get(id)?.here),
      rules: (project) => of(project)?.rules ?? { own: [], allowed: [] },
      asks: () => {
        const last = [...rules.values()].at(-1)
        return last?.asks ?? asksOf({ browserAskForeign: last?.askForeign === true })
      },
      risky: () => [...rules.values()].at(-1)?.risky ?? [],
      unattended: () => [...rules.values()].at(-1)?.unattended ?? false,
      secret: (owner, name, origin) => this.secret(id, owner, name, origin),
      folder: (caller) => {
        const { folder } = this.whoseOf(id, this.machines.get(id)!, caller)
        mkdirSync(folder, { recursive: true, mode: 0o700 })
        return folder
      },
      fileLimit: CARRIED_LIMIT,
      // What the person takes stays here and never goes beside a call.
      downloadLimit: SHARE_LIMIT,
      records: this.records,
      ...(this.deps.own !== undefined && { own: this.deps.own }),
      engine: { ready: async () => '', want: () => {}, problem: () => undefined, installed: () => 'the app', close: async () => {} },
      context: (project, downloadsPath) => this.deps.context({ machine: id, project }, downloadsPath),
      resize: (tab, size) => this.deps.resize(tab, size),
      sizeOf: (tab) => this.deps.sizeOf(tab),
      paints: (tab) => this.deps.paints(tab),
      ...(this.deps.leaves !== undefined && { leaves: this.deps.leaves }),
      ...(this.deps.bare !== undefined && { bare: this.deps.bare }),
      ...(this.deps.captures !== undefined && { captures: this.deps.captures }),
      onTab: (caller, tab, tabs) => {
        const machine = this.machines.get(id)
        if (machine === undefined) return
        this.whoseOf(id, machine, caller).tabs = tabs
        tab.page.once('close', () => this.leave(machine, caller))
        const close = (why?: string) => void browsers.closeFor({ ...caller, name: tab.name }, why).catch((error: unknown) => this.deps.log(`agent tabs: ${(error as Error).message}`))
        const told = (event: string) => this.tabLog(tabLine(caller, tab.name, event))
        this.deps.came({ machine: id, project: caller.project, id: agentTabId(callerKey(caller), tab.name), name: tab.name, tab, tabs, close, told })
      },
    })
    const machine: Machine = { browsers, mcp: new BrowserMcp(browsers, this.deps.version), rules, here: undefined, callers }
    this.machines.set(id, machine)
    return machine
  }

  private tabLog(line: string): void {
    this.deps.log(line)
    if (this.logs) this.deps.say({ kind: 'log', line })
  }

  private whoseOf(id: string, machine: Machine, caller: Caller): Whose {
    const key = callerKey(caller)
    let whose = machine.callers.get(key)
    if (whose === undefined) machine.callers.set(key, (whose = { caller, folder: join(this.deps.dir, folderOf(id), 'folders', folderOf(key)), tabs: undefined, calls: 0, moving: Promise.resolve() }))
    return whose
  }

  /** With its last tab a caller leaves nothing behind: until then a page may still read a file it was given. */
  private leave(machine: Machine, caller: Caller): void {
    const whose = machine.callers.get(callerKey(caller))
    if (whose === undefined || whose.calls > 0 || [...(whose.tabs?.values() ?? [])].some((tab) => !tab.closed) || machine.browsers.asideOf(caller).length > 0) return
    machine.callers.delete(callerKey(caller))
    void rm(whose.folder, { recursive: true, force: true }).catch(() => {})
  }

  private secret(machine: string, { project, task, chat }: { project: string; task: string | null; chat: string | null }, name: string, origin: string): Promise<SecretAnswer> {
    const id = String(++this.newest)
    return new Promise<SecretAnswer>((done) => {
      const timer = setTimeout(() => done(AWAY), SECRET_MS)
      this.secrets.set(id, (answer) => {
        clearTimeout(timer)
        done(answer)
      })
      this.deps.say({ kind: 'secret', id, machine, project, task, chat, name, origin })
    }).finally(() => this.secrets.delete(id))
  }
}
