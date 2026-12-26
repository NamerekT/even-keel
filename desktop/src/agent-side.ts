import { createReadStream } from 'node:fs'
import { copyFile, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { app, dialog, type BaseWindow, type WebContents } from 'electron'
import type { BridgedPage } from '../../src/browser/bridge.js'
import { QUIET_MS } from '../../src/browser/drive.js'
import type { PageState, TabCursor } from '../../src/browser/live.js'
import { watchState } from '../../src/browser/page-state.js'
import type { TabInput } from '../../src/browser/tab-input.js'
import { NoticeError } from '../../src/notice/notice.js'
import type { AgentTab } from './agent-tabs.js'
import { bridgedPage } from './bridged-page.js'
import { extensionsOf, inputOfKey, inputOfMouse, OwnMouse } from './native-input.js'
import type { Texts } from './texts.js'

/** The passwords are read this long after the last key: a form may leave with the Enter that follows. */
const COLLECT_MS = 150
/** A site's message in a dialog is cut to this. */
const MESSAGE_CHARS = 2_000

export interface AgentSideDeps {
  contents: WebContents
  texts(): Texts
  /** The window it is on view in. */
  window(): BaseWindow | null
  /** `state` changed. */
  changed(): void
  /** The files of the page are others now. */
  files(): void
  /** What we draw in the site is shown, or not: resolves once it is drawn so. */
  layer(on: boolean): Promise<unknown>
  close(): void
}

/** The agent's hands in a tab of the app (`docs/browser/app.md`), and the person's told to the agent. */
export class AgentSide {
  readonly page: BridgedPage
  /** The page as its browser names it; empty — not known yet. */
  target = ''
  tab: AgentTab | null = null
  state: PageState | null = null
  private readonly mouse = new OwnMouse()
  private shots = 0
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

  constructor(private readonly deps: AgentSideDeps) {
    this.page = bridgedPage(deps.contents, { before: (...sent) => this.before(...sent), after: (...sent) => this.after(...sent), close: () => deps.close() })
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
    events.on('-run-dialog', (_info: unknown, answer: (yes: boolean, text: string) => void) => {
      if (this.tab === null || !contents.debugger.isAttached()) answer(false, '')
    })
  }

  /** The agent's pointer, while it is the one at work. */
  get cursor(): TabCursor | null {
    return this.state?.driver === 'agent' ? this.state.cursor : null
  }

  /** The person drives it, and from here: what opens on this computer is for them alone. */
  get byPerson(): boolean {
    return this.tab?.tab.drive.driver === 'person' && Date.now() - this.pressedAt <= QUIET_MS
  }

  /** What the page does now, however late, comes of the person at this computer: the last press was theirs. */
  get last(): 'person' | 'other' {
    return this.mine ? 'person' : 'other'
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
      if (tab.drive.driver !== null) this.mine = this.byPerson
    }))
    this.ends.push(tab.files.onChange(() => {
      this.deps.files()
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
    const input = inputOfMouse(event)
    if (input === null) return false
    this.here()
    this.person(input)
    return false
  }

  key(key: Electron.Input): void {
    this.here()
    this.person(inputOfKey(key, process.platform === 'darwin'))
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

  /** The keyboard has gone elsewhere: what was held down is let go. */
  blurred(): void {
    this.tab?.tab.drive.left()
  }

  /** The person takes a file the page gave, where they say. */
  async save(id: string): Promise<void> {
    const file = this.tab?.tab.files.savedAt(id)
    const window = this.deps.window()
    if (file === undefined || window === null) return
    try {
      const { filePath } = await dialog.showSaveDialog(window, { defaultPath: join(app.getPath('downloads'), file.name) })
      if (filePath !== '') await copyFile(file.path, filePath)
    } catch {
      if (!window.isDestroyed()) void dialog.showMessageBox(window, { type: 'warning', title: 'Even Keel', message: this.deps.texts().fileNotSaved(file.name) })
    }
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
    if (method === 'Page.captureScreenshot') this.shots++
    else if (method === 'Page.startScreencast') this.filming.add(session)
    else return
    return this.deps.layer(false).then(() => {}, () => {})
  }

  private after(method: string, params: Record<string, unknown>, session?: string): void {
    if (method === 'Input.dispatchTouchEvent') return void this.ours.touch--
    if (method === 'Input.dispatchMouseEvent') return params.type === 'mouseWheel' ? void this.ours.wheel-- : this.mouse.done(params)
    if (method === 'Page.captureScreenshot') this.shots--
    else if (method === 'Page.stopScreencast') this.filming.delete(session)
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
    const texts = this.deps.texts()
    const url = this.deps.contents.getURL()
    const confirms = type === 'confirm'
    drive.choosing(true)
    return dialog
      .showMessageBox(window, { type: 'none', title: URL.canParse(url) ? new URL(url).host : 'Even Keel', message: message.slice(0, MESSAGE_CHARS), buttons: confirms ? ['OK', texts.cancel] : ['OK'], defaultId: 0, cancelId: confirms ? 1 : 0, noLink: true })
      .then(({ response }) => response === 0)
      .finally(() => drive.choosing(false))
  }

  /** The page asks to stay, and Electron wants the answer at once. The agent's step waits for nobody. */
  leaves(): boolean {
    const window = this.deps.window()
    const drive = this.tab?.tab.drive
    if (window === null || drive === undefined || !this.byPerson) {
      this.staying?.resolve(true)
      this.staying = undefined
      return true
    }
    const texts = this.deps.texts()
    drive.choosing(true)
    const yes = dialog.showMessageBoxSync(window, { type: 'question', title: 'Even Keel', message: texts.leaveSite, detail: texts.leaveSiteHint, buttons: [texts.leaveSiteYes, texts.leaveSiteNo], defaultId: 0, cancelId: 1, noLink: true }) === 0
    drive.choosing(false)
    this.stays().resolve(yes)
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
