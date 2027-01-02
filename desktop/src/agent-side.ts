import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { basename } from 'node:path'
import { app, dialog, type BaseWindow, type WebContents } from 'electron'
import type { BridgedPage } from '../../src/browser/bridge.js'
import { QUIET_MS } from '../../src/browser/drive.js'
import { Held, type PageState, type TabCursor } from '../../src/browser/live.js'
import { watchState } from '../../src/browser/page-state.js'
import type { TabInput } from '../../src/browser/tab-input.js'
import { NoticeError } from '../../src/notice/notice.js'
import type { AgentTab } from './agent-tabs.js'
import { bridgedPage } from './bridged-page.js'
import { extensionsOf, inputOfKey, inputOfMouse, OwnMouse, releaseOf } from './native-input.js'
import type { Texts } from './texts.js'

/** The passwords are read this long after the last key: a form may leave with the Enter that follows. */
const COLLECT_MS = 150
/** A site's message in a dialog is cut to this. */
const MESSAGE_CHARS = 2_000

/** What Electron asks of a site's own dialog. */
interface SiteDialog {
  dialogType: 'alert' | 'confirm' | 'prompt'
  messageText: string
}

export interface AgentSideDeps {
  contents: WebContents
  texts(): Texts
  /** The window it is on view in. */
  window(): BaseWindow | null
  /** `state` changed. */
  changed(): void
  /** What we draw in the site is shown, or not: resolves once it is drawn so. */
  layer(on: boolean): Promise<unknown>
  /** Keeps the tab as it stands before the person's eyes for a picture of the library's, until the answer is called. */
  hold(): Promise<() => void>
  close(): void
  /** The person is not the last to drive the page any more. */
  handedOver(): void
}

/** The agent's hands in a tab of the app (`docs/browser/app.md`), and the person's told to the agent. */
export class AgentSide {
  page!: BridgedPage
  /** The page as its browser names it; empty — not known yet. */
  target = ''
  tab: AgentTab | null = null
  state: PageState | null = null
  private readonly mouse = new OwnMouse()
  /** What the person's own keyboard and mouse hold down in the site. */
  private readonly held = new Held()
  private shots = 0
  /** Releases of `hold` for the pictures on their way. */
  private readonly stills: (() => void)[] = []
  /** The sessions that film the page: the agent's and those of who watches it elsewhere. */
  private readonly filming = new Set<string | symbol | undefined>()
  /** The wheel turns and touches of our own code, on their way to the page. */
  private readonly ours = { wheel: 0, touch: 0 }
  /** The last to do something in the page was the person at this computer. */
  private mine = true
  /** When the person last pressed here, at this computer. */
  private pressedAt = -Infinity
  private doing: Promise<unknown> = Promise.resolve()
  private collecting: NodeJS.Timeout | undefined
  private seen = false
  private size = ''
  private asked: string | null = null
  /** The page wants to stay: whichever of `ask` and `leaves` comes first leaves it for the other. */
  private staying: PromiseWithResolvers<boolean> | undefined
  private ends: Array<() => void> = []
  private over = false
  /** The tab is in the person's hands with no debugger, so that a sign-in meets no captcha. */
  private alone: boolean

  /** `bare` — it has no debugger from its birth: one the person opened (BTN-2862), or a window of a tab with them. */
  constructor(
    private readonly deps: AgentSideDeps,
    bare = false,
  ) {
    this.alone = bare
    if (!bare) this.attach()
    deps.contents.on('input-event', (_event, { type }) => {
      // Neither says where: the page is scrolled, or a finger is on it.
      if (type === 'mouseWheel' && this.ours.wheel === 0) this.person({ kind: 'wheel', x: 0, y: 0, dx: 0, dy: 0 })
      if (type !== 'touchStart' || this.ours.touch > 0) return
      this.took()
    })
    // Electron would say "no" at once (`disableDialogs`), before the person could: `Tab` answers in its stead.
    const { contents } = deps
    const events: NodeJS.EventEmitter = contents
    events.removeAllListeners('-run-dialog')
    events.on('-run-dialog', (info: SiteDialog, answer: (yes: boolean, text: string) => void) => {
      const window = this.deps.window()
      // Without the debugger no `Tab` hears it, and a `prompt` wants a text the system has no dialog for.
      if (this.alone && window !== null && info.dialogType !== 'prompt') return void this.dialog(window, info.dialogType, info.messageText).then((yes) => answer(yes, ''), () => answer(false, ''))
      if (this.alone || this.tab === null || !contents.debugger.isAttached()) answer(false, '')
    })
  }

  /** Puts the debugger on the page for the session's code: `page` is the way to it from here on. */
  attach(): void {
    this.alone = false
    this.page = bridgedPage(this.deps.contents, { before: (...sent) => this.before(...sent), after: (...sent) => this.after(...sent), close: () => this.deps.close() })
  }

  /** Takes the debugger off: the tab is the person's alone, and everything of the session's code about it ends. */
  release(): void {
    this.alone = true
    clearTimeout(this.collecting)
    for (const end of this.ends.splice(0)) end()
    this.tab = null
    this.state = null
    this.target = ''
    this.asked = null
    this.staying = undefined
    this.size = ''
    this.ours.wheel = this.ours.touch = this.shots = 0
    for (const still of this.stills.splice(0)) still()
    this.filming.clear()
    const { debugger: way } = this.deps.contents
    // The next `attach` listens anew: what stayed would tell each event twice.
    way.removeAllListeners('message')
    if (way.isAttached()) way.detach()
  }

  get left(): boolean {
    return this.alone
  }

  /** The agent's pointer, while it is the one at work. */
  get cursor(): TabCursor | null {
    return this.state?.driver === 'agent' ? this.state.cursor : null
  }

  /** The person drives it, and from here: what opens on this computer is for them alone. */
  get byPerson(): boolean {
    return this.alone || (this.tab?.tab.drive.driver === 'person' && Date.now() - this.pressedAt <= QUIET_MS)
  }

  /** What the page does now, however late, comes of the person at this computer: the last press was theirs. */
  get last(): 'person' | 'other' {
    return this.alone || this.mine ? 'person' : 'other'
  }

  /** What is drawn in the site is hidden for a picture of it. */
  get filmed(): boolean {
    return this.shots > 0 || this.filming.size > 0
  }

  /** The video of the tab is taken from here on; the answer ends it. */
  captured(): () => void {
    const by = Symbol()
    this.filming.add(by)
    void this.deps.layer(false).catch(() => {})
    return () => {
      this.filming.delete(by)
      if (!this.filmed) void this.deps.layer(true).catch(() => {})
    }
  }

  /** The tab has its name: from here on its state is told and the person's input is heard. */
  async named(agent: AgentTab): Promise<void> {
    this.tab = agent
    const { tab, tabs } = agent
    if (this.seen) tab.watchers++
    tab.asks = (type, message) => this.ask(type, message)
    this.ends.push(tab.drive.onChange(() => {
      if (tab.drive.driver === null) return
      this.mine = this.byPerson
      if (!this.mine) this.deps.handedOver()
    }))
    this.ends.push(tab.files.onChange(() => {
      void this.choose()
    }))
    const end = await watchState(tab.page, tab, tabs, (state) => {
      this.state = state
      this.deps.changed()
    })
    if (this.over) end()
    else this.ends.push(end)
  }

  /** The person sees it now, or no longer. */
  onView(on: boolean): void {
    if (on === this.seen) return
    this.seen = on
    const tab = this.tab?.tab
    if (tab === undefined) return
    if (on) {
      tab.watchers++
      return
    }
    tab.watchers--
    tab.drive.left()
    tab.places.left()
    tab.usedAt = Date.now()
  }

  /** The page got this size from who watches it elsewhere: the panel gives it its own when it is here again. */
  resized({ width, height }: { width: number; height: number }): void {
    this.size = `${width}×${height}`
  }

  /** The person's panel has given the page another size. */
  sized(width: number, height: number): void {
    const size = `${width}×${height}`
    if (size === this.size) return
    this.size = size
    const tab = this.tab?.tab
    void tab?.person.does({ kind: 'size', width, height })
    tab?.resized()
  }

  /** Whether the event is of the agent's own hand; one of the person is told to the tab. */
  ownMouse(event: Electron.MouseInputEvent): boolean {
    if (this.mouse.takes(event)) return true
    // A drag is let go where the pointer is by then.
    if (event.type === 'mouseMove') this.held.note({ kind: 'mouse', type: 'move', x: event.x, y: event.y })
    const input = inputOfMouse(event)
    if (input === null) return false
    this.held.note(input)
    this.here()
    this.person(input)
    return false
  }

  key(key: Electron.Input): void {
    this.here()
    const input = inputOfKey(key, process.platform === 'darwin')
    this.held.note(input)
    this.person(input)
    clearTimeout(this.collecting)
    this.collecting = setTimeout(() => void this.tab?.tab.collect().catch(() => {}), COLLECT_MS)
  }

  /** The person did something at this computer: a press in the site, or a button of the panel over it. */
  here(): void {
    this.pressedAt = Date.now()
    this.mine = true
  }

  /** What the person did in the tab, in its order; the site has it already, or `does` gives it. */
  person(input: TabInput): void {
    const person = this.tab?.tab.person
    if (person === undefined) return
    person.came([input])
    this.doing = this.doing.then(() => person.does(input)).catch(() => {})
  }

  /** The person has done something here that is no input of the site's. */
  took(): void {
    this.here()
    const tab = this.tab?.tab
    tab?.guard.person()
    tab?.drive.took()
  }

  /** The keyboard has gone elsewhere: the site is told the end of what was held, which it would not hear of itself. */
  blurred(): void {
    for (const input of this.held.release()) {
      const release = releaseOf(input)
      if (release !== null && !this.alone) void this.page.send(...release).catch(() => {})
    }
    this.tab?.tab.drive.left()
  }

  end(): void {
    if (this.over) return
    this.over = true
    clearTimeout(this.collecting)
    this.onView(false)
    for (const end of this.ends.splice(0)) end()
  }

  private before(method: string, params: Record<string, unknown>, session?: string): Promise<void> | void {
    if (method === 'Input.dispatchTouchEvent') return void this.ours.touch++
    if (method === 'Input.dispatchMouseEvent') return params.type === 'mouseWheel' ? void this.ours.wheel++ : this.mouse.sent(params)
    if (method === 'Page.captureScreenshot') return this.pictured()
    if (method !== 'Page.startScreencast') return
    this.filming.add(session)
    return this.deps.layer(false).then(() => {}, () => {})
  }

  private async pictured(): Promise<void> {
    // Before the layer is hidden: the person goes on seeing the marks and the pointer.
    this.stills.push(await this.deps.hold().catch(() => () => {}))
    this.shots++
    await this.deps.layer(false).then(() => {}, () => {})
  }

  private after(method: string, params: Record<string, unknown>, session?: string): void {
    if (method === 'Input.dispatchTouchEvent') return void this.ours.touch--
    if (method === 'Input.dispatchMouseEvent') return params.type === 'mouseWheel' ? void this.ours.wheel-- : this.mouse.done(params)
    if (method === 'Page.captureScreenshot') {
      this.shots--
      this.stills.shift()?.()
    } else if (method === 'Page.stopScreencast') this.filming.delete(session)
    else return
    if (!this.filmed) void this.deps.layer(true).catch(() => {})
  }

  /** The library holds back the site's own dialogs as well. `undefined` — it is not the person here whose press asks. */
  private ask(type: string, message: string): Promise<boolean> | undefined {
    const window = this.deps.window()
    const drive = this.tab?.tab.drive
    // A `prompt` wants a text, and the system has no such dialog.
    if (window === null || drive === undefined || !this.byPerson || type === 'prompt') return undefined
    if (type === 'beforeunload') return this.stays().promise
    drive.choosing(true)
    return this.dialog(window, type, message).finally(() => drive.choosing(false))
  }

  /** The system's dialog for the site's `alert` or `confirm`. */
  private dialog(window: BaseWindow, type: string, message: string): Promise<boolean> {
    const texts = this.deps.texts()
    const url = this.deps.contents.getURL()
    const confirms = type === 'confirm'
    return dialog
      .showMessageBox(window, { type: 'none', title: URL.canParse(url) ? new URL(url).host : 'Even Keel', message: message.slice(0, MESSAGE_CHARS), buttons: confirms ? ['OK', texts.cancel] : ['OK'], defaultId: 0, cancelId: confirms ? 1 : 0, noLink: true })
      .then(({ response }) => response === 0)
  }

  /** The page asks to stay, and Electron wants the answer at once. The agent's step waits for nobody. */
  leaves(): boolean {
    const window = this.deps.window()
    const drive = this.tab?.tab.drive
    if (window === null || (!this.alone && (drive === undefined || !this.byPerson))) {
      this.staying?.resolve(true)
      this.staying = undefined
      return true
    }
    const texts = this.deps.texts()
    drive?.choosing(true)
    const yes = dialog.showMessageBoxSync(window, { type: 'question', title: 'Even Keel', message: texts.leaveSite, detail: texts.leaveSiteHint, buttons: [texts.leaveSiteYes, texts.leaveSiteNo], defaultId: 0, cancelId: 1, noLink: true }) === 0
    drive?.choosing(false)
    // Without the debugger the library hears nothing of the question and waits for no answer.
    if (!this.alone) this.stays().resolve(yes)
    return yes
  }

  private stays(): PromiseWithResolvers<boolean> {
    const other = this.staying
    this.staying = other === undefined ? Promise.withResolvers() : undefined
    return other ?? this.staying!
  }

  /** The library holds back the site's own choice of a file, so the system's dialog for the person's press is ours; one who pressed elsewhere chooses there. */
  private async choose(): Promise<void> {
    const window = this.deps.window()
    const tab = this.tab?.tab
    const ask = tab?.files.state().ask
    if (tab === undefined || ask == null || ask.id === this.asked || window === null || !this.byPerson) return
    this.asked = ask.id
    const extensions = extensionsOf(ask.accept)
    tab.drive.choosing(true)
    try {
      const { filePaths } = await dialog.showOpenDialog(window, { properties: ask.multiple ? ['openFile', 'multiSelections'] : ['openFile'], ...(extensions.length > 0 && { filters: [{ name: extensions.map((each) => `*.${each}`).join(', '), extensions }] }) })
      const ids: string[] = []
      for (const path of filePaths) ids.push(await tab.files.upload(ask.id, basename(path), (await stat(path)).size, createReadStream(path)))
      tab.drive.took()
      await tab.files.choose(ask.id, ids)
    } catch (error) {
      if (this.over || window.isDestroyed()) return
      const { texts } = this.deps
      const large = error instanceof NoticeError && error.notice.code === 'browser.filesTooLarge' ? error.notice.params.limit : null
      void dialog.showMessageBox(window, { type: 'warning', title: 'Even Keel', message: large === null ? texts().filesNotGiven : texts().filesTooLarge(Math.round(large / 1024 / 1024)) })
    } finally {
      tab.drive.choosing(false)
    }
  }
}
