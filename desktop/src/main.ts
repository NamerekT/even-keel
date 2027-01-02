import { join } from 'node:path'
import { app, dialog, ipcMain, nativeImage, nativeTheme, net, Notification, session, Tray, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron'
import type { AppNotification } from '../../web/src/desktop/bridge.js'
import { AgentEnd } from './agent-end.js'
import type { AgentAsk, DownloadsAsk, ShellAsk, TabsAsk } from './channels.js'
import { dockerDeps, searchDeps, type Post } from './docker-here.js'
import { DockerSetup } from './docker.js'
import { DownloadsHere } from './downloads-here.js'
import { setupDeps } from './here.js'
import type { Get } from './hub.js'
import { setApplicationMenu, showAppMenu, trayMenu, type MenuActions } from './menu.js'
import { AppNotifications } from './notifications.js'
import { appAgent, mayUse, siteOf } from './rules.js'
import { HubSearch } from './search.js'
import { SettingsFile } from './settings.js'
import { LocalSetup } from './setup.js'
import { SiteTabs } from './site-tabs.js'
import { languageOf, textsOf } from './texts.js'
import { Updates } from './updates.js'
import { AppWindow, ASSETS, type AppContext } from './window.js'

/** As the installer names it (`appId` of electron-builder.yml): Windows ties the notifications to it. */
const APP_ID = 'io.github.namerekt.even-keel'
const CHECK_MS = 8_000

// From the sources (`npm run desktop`): settings and sign-ins of its own, and the hub's address on the command line.
const dev = !app.isPackaged
if (dev) app.setPath('userData', join(app.getPath('appData'), 'Even Keel (dev)'))
app.setAppUserModelId(dev ? process.execPath : APP_ID)
// A press on a notification of an earlier run starts the app: by an id of every run, not one of its own.
if (process.platform === 'win32') app.setToastActivatorCLSID(dev ? '{7E0C2B0F-5E3D-4B0E-9C0B-6D7A3C1F2E51}' : '{B1D6A4C2-0E57-4C39-8A6F-2F94E7D35A10}')
const HUB_ARG = '--hub='
const hubArg = process.argv.find((each) => each.startsWith(HUB_ARG))?.slice(HUB_ARG.length) ?? null

// A window behind another one draws nothing with it, and the steps of a session in a tab there would wait.
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion')

if (app.requestSingleInstanceLock()) void app.whenReady().then(start)
else app.quit()

function start(): void {
  const settings = new SettingsFile(join(app.getPath('userData'), 'app.json'))
  const asked = hubArg === null ? null : siteOf(hubArg)
  if (asked !== null) settings.save({ hub: asked })

  let quitting = false
  let main: AppWindow | null = null
  const language = () => languageOf(settings.current.language, app.getLocale())
  const texts = () => textsOf(language())
  const quit = () => {
    quitting = true
    app.quit()
  }
  app.on('before-quit', () => (quitting = true))

  const updates = new Updates(app.isPackaged, () => refresh())
  const get: Get = (url) => net.fetch(url, { headers: { accept: 'text/html,application/manifest+json' }, cache: 'no-store', signal: AbortSignal.timeout(CHECK_MS) })
  const post: Post = (url, body, key) =>
    net.fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...(key !== undefined && { authorization: `Bearer ${key}` }) }, body: JSON.stringify(body), credentials: 'include', signal: AbortSignal.timeout(CHECK_MS) })
  const setupChanged = () => AppWindow.all.forEach((each) => each.setupChanged())
  // Linux and macOS come with BTN-2367 and BTN-2368.
  const setup = process.platform === 'win32' ? new LocalSetup(setupDeps(get), setupChanged, (url) => AppWindow.all.forEach((each) => each.setupReady(url))) : null
  const docker = setup === null ? null : new DockerSetup(dockerDeps(get, post), setupChanged)
  const context: AppContext = {
    settings,
    id: () => agentEnd.id,
    pageCame: () => agentEnd.pageCame(),
    version: app.getVersion(),
    icon: dev ? join(import.meta.dirname, '..', '..', '..', '..', '..', 'web', 'public', 'icon-512.png') : undefined,
    get,
    savePicture: (contents, url) => downloads.savePicture(contents, url),
    setup,
    docker,
    search: new HubSearch(searchDeps(get), () => AppWindow.all.forEach((each) => each.searchChanged())),
    language,
    update: () => (updates.ready === settings.current.updateLater ? null : updates.ready),
    installUpdate: () => install(),
    updateLater: () => {
      settings.save({ updateLater: updates.ready })
      refresh()
    },
    menu: (window, at) => showAppMenu(actions(), window, at),
    hubChanged: (by) => {
      for (const each of AppWindow.all) if (each !== by && !each.main) each.window.close()
      if (!by.main) main?.open()
      agentEnd.toHub()
      siteTabs.closeAll()
      refresh()
    },
  }
  const install = () => {
    quitting = true
    updates.install()
  }
  const actions = (): MenuActions => ({
    texts: texts(),
    version: app.getVersion(),
    hub: settings.current.hub,
    update: updates.ready,
    installUpdate: install,
    checkUpdates: () => void checkUpdates(),
    quit,
  })
  const checkUpdates = async () => {
    const answer = await updates.check()
    if (updates.ready !== null) return
    const message = answer.kind === 'loading' ? texts().updateLoading(answer.version) : answer.kind === 'latest' ? texts().upToDate : texts().updateFailed
    void dialog.showMessageBox({ type: answer.kind === 'failed' ? 'warning' : 'info', title: 'Even Keel', message })
  }

  const openMain = (path?: string): AppWindow => {
    if (main === null || main.window.isDestroyed()) {
      const window = new AppWindow(context, true)
      main = window
      window.open(path)
      window.window.on('close', (event) => {
        if (quitting) return
        event.preventDefault()
        window.window.hide()
        if (settings.current.toldTray) return
        settings.save({ toldTray: true })
        new Notification({ title: 'Even Keel', body: texts().stays }).show()
      })
    } else {
      if (path !== undefined) main.open(path)
      main.bringForward()
    }
    return main
  }

  const siteTabs: SiteTabs = new SiteTabs({
    hub: () => settings.current.hub,
    texts,
    agent: () => app.userAgentFallback,
    permissions: join(app.getPath('userData'), 'site-permissions.json'),
    holdPasskeys: () => settings.current.holdPasskeys,
    stageOf: (contents) => {
      const window = AppWindow.of(contents)
      return window !== null && window.page === contents ? window.stage : null
    },
    tunnel: (place) => agentEnd.tunnel(place),
    listed: (ids) => {
      for (const { page } of AppWindow.all) if (page !== null) sendList(page, ids)
    },
  })
  const sendList = (page: Electron.WebContents, ids: string[]) => {
    if (!page.isDestroyed() && siteOf(page.getURL()) === settings.current.hub) page.send('page:agent-list', ids)
  }
  const inFront = () => [...AppWindow.all].some((each) => each.window.isFocused() && !each.window.isMinimized() && each.page !== null)

  const { defaultSession } = session
  app.userAgentFallback = appAgent(app.userAgentFallback, app.getName(), app.getVersion())
  defaultSession.setUserAgent(app.userAgentFallback)
  defaultSession.setPermissionRequestHandler((_contents, permission, answer, details) => answer(mayUse(permission, 'securityOrigin' in details && details.securityOrigin ? details.securityOrigin : details.requestingUrl, settings.current.hub)))
  defaultSession.setPermissionCheckHandler((_contents, permission, origin) => mayUse(permission, origin, settings.current.hub))

  const downloads: DownloadsHere = new DownloadsHere({ settings, hub: () => settings.current.hub, texts, main: () => (main === null || main.window.isDestroyed() ? null : main) })
  const agentEnd: AgentEnd = new AgentEnd({
    hub: () => settings.current.hub,
    front: inFront,
    context: (place, downloads) => siteTabs.context(place, downloads),
    own: (id, from, name) => downloads.person.take(id, from, name),
    came: (tab) => siteTabs.came(tab),
    resize: (tab, size) => siteTabs.resize(tab, size),
    sizeOf: (tab) => siteTabs.sizeOf(tab),
    paints: (tab) => siteTabs.paints(tab),
    leaves: (tab, hooks) => siteTabs.leave(tab, hooks),
    bare: (context, tab, hooks) => siteTabs.bare(context, tab, hooks),
    captures: () => siteTabs.captures(),
    list: (page) => sendList(page, siteTabs.agents()),
  })
  downloads.person.follow(agentEnd.records)

  const notifications = new AppNotifications<Electron.WebContents>({
    show: (options, events) => {
      const toast = new Notification(options)
      toast.on('click', () => events.click())
      toast.on('action', (details) => events.action(details.actionIndex))
      toast.on('close', (details) => events.close(details.reason))
      toast.show()
      return toast
    },
    remove: (tag) => {
      if (process.platform === 'darwin') Notification.remove(tag)
    },
    // A minimized window goes on saying it is focused.
    openApp: () => openMain(),
    inFront,
    answer: (from, answer) => {
      const window = from.isDestroyed() ? null : AppWindow.of(from)
      if (answer.kind === 'open' || answer.action === 'open') (window ?? openMain()).bringForward()
      if (window !== null && window.page === from) from.send('page:answer', answer)
      else if (answer.kind === 'open') openMain(answer.notification.path)
    },
  })

  app.on('will-quit', () => notifications.clearAll())
  if (process.platform === 'win32') Notification.handleActivation(({ type, arguments: told, actionIndex }) => notifications.activated(new URLSearchParams(told).get('tag'), type === 'action' ? (actionIndex ?? null) : null))

  /** Only the hub's own page, in its main frame, is listened to. */
  const fromHub = (event: IpcMainEvent | IpcMainInvokeEvent): boolean => event.senderFrame !== null && event.senderFrame.parent === null && siteOf(event.senderFrame.url) === settings.current.hub
  ipcMain.on('page:notify', (event, notification: AppNotification) => fromHub(event) && notifications.notify(event.sender, notification))
  ipcMain.on('page:clear', (event, tags: unknown) => fromHub(event) && Array.isArray(tags) && notifications.clear(tags.filter((tag) => typeof tag === 'string')))
  ipcMain.on('page:tabs', (event, ask: TabsAsk) => fromHub(event) && siteTabs.handle(event.sender, ask))
  ipcMain.on('page:agent', (event, ask: AgentAsk) => fromHub(event) && agentEnd.handle(event.sender, ask))
  ipcMain.on('page:downloads', (event, ask: DownloadsAsk) => fromHub(event) && downloads.handle(event.sender, ask))
  ipcMain.handle('page:downloads-show', (event, id: unknown) => fromHub(event) && typeof id === 'string' && downloads.person.show(id))
  ipcMain.handle('page:tabs-sites', (event, project: unknown) => (fromHub(event) ? siteTabs.sites(project) : []))
  ipcMain.handle('page:tabs-sign-out', (event, project: unknown, what: unknown) => (fromHub(event) ? siteTabs.signOutSites(project, what) : undefined))
  ipcMain.handle('page:passkeys', (event, on: unknown) => {
    if (!fromHub(event)) return false
    if (typeof on === 'boolean' && on !== settings.current.holdPasskeys) {
      settings.save({ holdPasskeys: on })
      siteTabs.passkeys()
    }
    return settings.current.holdPasskeys
  })
  // The app's own tabs answer a site with this one (BTN-2441).
  ipcMain.on('page:theme', (event, choice: unknown) => {
    if (fromHub(event) && (choice === 'system' || choice === 'light' || choice === 'dark')) nativeTheme.themeSource = choice
  })
  ipcMain.on('page:language', (event, lang: unknown) => {
    if (!fromHub(event) || (lang !== 'en' && lang !== 'ru') || lang === settings.current.language) return
    settings.save({ language: lang })
    refresh()
  })
  ipcMain.on('shell:ask', (event, ask: ShellAsk) => {
    const window = AppWindow.of(event.sender)
    if (window !== null && event.sender === window.window.webContents) window.handle(ask)
  })

  const tray = new Tray(trayIcon())
  tray.on('click', () => openMain())
  const refresh = () => {
    tray.setImage(trayIcon())
    tray.setToolTip(texts().tray)
    tray.setContextMenu(trayMenu(actions(), () => openMain()))
    setApplicationMenu(actions())
    for (const each of AppWindow.all) each.draw()
  }
  nativeTheme.on('updated', () => {
    refresh()
    for (const each of AppWindow.all) each.themeChanged()
  })
  app.on('second-instance', () => openMain())
  app.on('activate', () => openMain())
  // Quits only from a menu: the closed window stays in the tray.
  app.on('window-all-closed', () => {})

  openMain()
  refresh()
}

/** The sail alone in one colour: the service's own icon beside it (`service/EvenKeelTray.cs`) is the whole badge with a state's dot. */
function trayIcon(): Electron.NativeImage {
  if (process.platform === 'darwin') return nativeImage.createFromPath(join(ASSETS, 'trayTemplate.png'))
  return nativeImage.createFromPath(join(ASSETS, nativeTheme.shouldUseDarkColorsForSystemIntegratedUI ? 'tray-light.png' : 'tray-dark.png'))
}
