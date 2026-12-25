import { createReadStream } from 'node:fs'
import { copyFile, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { app, dialog, type BaseWindow, type WebContents } from 'electron'
import type { BridgedPage } from '../../src/browser/bridge.js'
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

/** What a tab of the app has more when it is a session's (`docs/browser/app.md`): the agent's hands in it, and the person's told to the agent. */
export class AgentSide {
  readonly page: BridgedPage
  /** The page as its browser names it; empty — not known yet. */
  target = ''
  tab: AgentTab | null = null
  state: PageState | null = null
  private readonly mouse = new OwnMouse()
  private shots = 0
  private filming = false
  private doing: Promise<unknown> = Promise.resolve()
  private collecting: NodeJS.Timeout | undefined
  private seen = false
  private size = ''
  private asked: string | null = null
  private ends: Array<() => void> = []
  private over = false

  constructor(private readonly deps: AgentSideDeps) {
    this.page = bridgedPage(deps.contents, { before: (method, params) => this.before(method, params), after: (method, params) => this.after(method, params), close: () => deps.close() })
    deps.contents.on('input-event', (_event, { type }) => {
      // Neither says where: the page is scrolled, or a finger is on it.
      if (type === 'mouseWheel') this.person({ kind: 'wheel', x: 0, y: 0, dx: 0, dy: 0 })
      if (type === 'touchStart') this.took()
    })
  }

  /** The agent's pointer, while it is the one at work. */
  get cursor(): TabCursor | null {
    return this.state?.driver === 'agent' ? this.state.cursor : null
  }

  get byPerson(): boolean {
    return this.tab?.tab.drive.driver === 'person'
  }

  /** The tab has its name: from here on its state is told and the person's input is heard. */
  async named(agent: AgentTab): Promise<void> {
    this.tab = agent
    const { tab, tabs } = agent
    if (this.seen) tab.watchers++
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

  /** The person's panel has given the page another size. */
  sized(width: number, height: number): void {
    const size = `${width}×${height}`
    if (size === this.size) return
    this.size = size
    void this.tab?.tab.person.does({ kind: 'size', width, height })
  }

  /** Whether the event is of the agent's own hand; one of the person is told to the tab. */
  ownMouse(event: Electron.MouseInputEvent): boolean {
    if (this.mouse.takes(event)) return true
    const input = inputOfMouse(event)
    if (input !== null) this.person(input)
    return false
  }

  key(key: Electron.Input): void {
    this.person(inputOfKey(key, process.platform === 'darwin'))
    clearTimeout(this.collecting)
    this.collecting = setTimeout(() => void this.tab?.tab.collect().catch(() => {}), COLLECT_MS)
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

  private before(method: string, params: Record<string, unknown>): Promise<void> | void {
    if (method === 'Input.dispatchMouseEvent') return this.mouse.sent(params)
    if (method === 'Page.captureScreenshot') this.shots++
    else if (method === 'Page.startScreencast') this.filming = true
    else return
    return this.deps.layer(false).then(() => {}, () => {})
  }

  private after(method: string, params: Record<string, unknown>): void {
    if (method === 'Input.dispatchMouseEvent') return this.mouse.done(params)
    if (method === 'Page.captureScreenshot') this.shots--
    else if (method === 'Page.stopScreencast') this.filming = false
    else return
    if (this.shots === 0 && !this.filming) void this.deps.layer(true).catch(() => {})
  }

  /** The library holds back the site's own choice of a file, so the system's dialog for the person's press is ours. */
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
