import { app, dialog, session, shell, type WebContents } from 'electron'
import type { AppDownloadNews } from '../../web/src/desktop/bridge.js'
import type { DownloadsAsk } from './channels.js'
import { PersonDownloads } from './downloads.js'
import { siteOf } from './rules.js'
import type { SettingsFile } from './settings.js'
import type { Texts } from './texts.js'
import { AppWindow } from './window.js'

export interface DownloadsHereDeps {
  settings: SettingsFile
  hub(): string | null
  texts(): Texts
  main(): AppWindow | null
}

/** `PersonDownloads` in the app: the downloads of the hub's page, the folder dialog and what the pages hear. */
export class DownloadsHere {
  readonly person: PersonDownloads
  /** The pictures the menu saves, which ask for their place. */
  private readonly asked = new Set<string>()
  private told = ''
  private telling: NodeJS.Immediate | undefined

  constructor(private readonly deps: DownloadsHereDeps) {
    this.person = new PersonDownloads({
      system: () => app.getPath('downloads'),
      settings: deps.settings,
      reveal: (path) => shell.showItemInFolder(path),
      changed: () => this.changed(),
      say: (news) => this.send(this.front(), news),
    })
    session.defaultSession.on('will-download', (_event, item, contents) => {
      // A sign-in window of another site and a picture saved by the menu ask where to.
      if (!this.isHubPage(contents) || this.asked.delete(item.getURLChain()[0] ?? item.getURL())) return
      this.person.fromPage(item, (news) => this.send(contents, news))
    })
  }

  savePicture(contents: WebContents, url: string): void {
    this.asked.add(url)
    contents.downloadURL(url)
  }

  /** What the hub's page asks for. */
  handle(from: WebContents, ask: DownloadsAsk): void {
    if (ask.do === 'state') from.send('page:downloads-state', this.person.state())
    if (ask.do === 'stay') this.person.stay()
    if (ask.do === 'drag' && typeof ask.id === 'string') void this.drag(from, ask.id).catch((error: unknown) => console.log(`a file was not dragged: ${(error as Error).message}`))
    if (ask.do === 'choose') void this.person.choose((folder) => this.pick(from, folder)).catch((error: unknown) => console.log(`the downloads folder was not changed: ${(error as Error).message}`))
  }

  /**
   * The system's drag of a file of this computer, under the mouse still down on its row. Electron offers a copy and a
   * link of it, never a move: the file stays where it lies.
   */
  private async drag(from: WebContents, id: string): Promise<void> {
    const path = this.person.fileOf(id)
    if (path === null) return
    const icon = await app.getFileIcon(path)
    if (!from.isDestroyed()) from.startDrag({ file: path, icon })
  }

  private async pick(from: WebContents, folder: string): Promise<string | null> {
    const options: Electron.OpenDialogOptions = { title: this.deps.texts().downloadsFolder, defaultPath: folder, properties: ['openDirectory', 'createDirectory'] }
    const window = AppWindow.of(from)?.window
    const { canceled, filePaths } = await (window === undefined ? dialog.showOpenDialog(options) : dialog.showOpenDialog(window, options))
    return canceled ? null : (filePaths[0] ?? null)
  }

  private isHubPage(contents: WebContents | null | undefined): contents is WebContents {
    return contents !== null && contents !== undefined && !contents.isDestroyed() && AppWindow.of(contents)?.page === contents && siteOf(contents.getURL()) === this.deps.hub()
  }

  private front(): WebContents | null {
    const focused = [...AppWindow.all].find(({ window, page }) => window.isFocused() && page !== null)
    return (focused ?? this.deps.main())?.page ?? null
  }

  private send(to: WebContents | null, news: AppDownloadNews): void {
    if (this.isHubPage(to)) to.send('page:downloads-news', news)
  }

  private changed(): void {
    this.telling ??= setImmediate(() => {
      this.telling = undefined
      const state = this.person.state()
      const said = JSON.stringify(state)
      if (said === this.told) return
      this.told = said
      for (const { page } of AppWindow.all) if (this.isHubPage(page)) page.send('page:downloads-state', state)
    })
  }
}
