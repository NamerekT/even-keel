import { BrowserWindow, Menu, type MenuItemConstructorOptions } from 'electron'
import type { Texts } from './texts.js'
import { AppWindow } from './window.js'

export interface MenuActions {
  texts: Texts
  version: string
  /** The hub's address as the menu names it; `null` — none yet. */
  hub: string | null
  update: string | null
  installUpdate(): void
  checkUpdates(): void
  quit(): void
}

const inFront = (): AppWindow | null => {
  const focused = BrowserWindow.getFocusedWindow()
  return [...AppWindow.all].find((each) => each.window === focused) ?? null
}

const zoom = (window: AppWindow | null, change: number | null): void => {
  const page = window?.page ?? null
  if (page !== null) page.setZoomLevel(change === null ? 0 : Math.max(-4, Math.min(5, page.getZoomLevel() + change)))
}

function viewItems(texts: Texts, window: () => AppWindow | null): MenuItemConstructorOptions[] {
  return [
    { label: texts.reload, accelerator: 'CmdOrCtrl+R', click: () => window()?.reload() },
    { label: texts.back, accelerator: process.platform === 'darwin' ? 'Cmd+[' : 'Alt+Left', click: () => window()?.back() },
    { label: texts.forward, accelerator: process.platform === 'darwin' ? 'Cmd+]' : 'Alt+Right', click: () => window()?.forward() },
    { type: 'separator' },
    { label: texts.zoomIn, accelerator: 'CmdOrCtrl+Plus', click: () => zoom(window(), 0.5) },
    { label: texts.zoomOut, accelerator: 'CmdOrCtrl+-', click: () => zoom(window(), -0.5) },
    { label: texts.zoomReset, accelerator: 'CmdOrCtrl+0', click: () => zoom(window(), null) },
  ]
}

function appItems(actions: MenuActions, window: () => AppWindow | null): MenuItemConstructorOptions[] {
  const { texts, update } = actions
  return [
    ...(actions.hub === null ? [] : [{ label: actions.hub, enabled: false }]),
    { label: texts.changeAddress, click: () => window()?.askAddress() },
    { type: 'separator' },
    { label: texts.version(actions.version), enabled: false },
    update === null ? { label: texts.checkUpdates, click: () => actions.checkUpdates() } : { label: texts.updateReady(update), click: () => actions.installUpdate() },
    { type: 'separator' },
    { label: texts.quit, accelerator: 'CmdOrCtrl+Q', click: () => actions.quit() },
  ]
}

/** The menu of the strip's button. */
export function showAppMenu(actions: MenuActions, window: AppWindow, at: { x: number; y: number }): void {
  Menu.buildFromTemplate([...viewItems(actions.texts, () => window), { type: 'separator' }, ...appItems(actions, () => window)]).popup({ window: window.window, ...at })
}

/**
 * The application's menu: on a Mac the bar at the top, elsewhere unseen and only its keys work, after the page's own.
 * Not Electron's default one: its Ctrl+M minimizes the window, and the page has that key.
 */
export function setApplicationMenu(actions: MenuActions): void {
  const { texts } = actions
  const extra: MenuItemConstructorOptions[] = [
    { label: texts.reload, accelerator: 'F5', visible: false, click: () => inFront()?.reload() },
    { label: texts.zoomIn, accelerator: 'CmdOrCtrl+=', visible: false, click: () => zoom(inFront(), 0.5) },
    { label: texts.tools, accelerator: 'CmdOrCtrl+Shift+I', click: () => inFront()?.page?.toggleDevTools() },
    { label: texts.close, accelerator: 'CmdOrCtrl+W', click: () => BrowserWindow.getFocusedWindow()?.close() },
  ]
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      { label: 'Even Keel', submenu: appItems(actions, inFront) },
      { label: texts.edit, submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
      { label: texts.view, submenu: [...viewItems(texts, inFront), { type: 'separator' }, ...extra] },
    ]),
  )
}

export const trayMenu = (actions: MenuActions, open: () => void): Menu =>
  Menu.buildFromTemplate([
    { label: actions.texts.open, click: open },
    ...(actions.update === null ? [] : [{ label: actions.texts.updateReady(actions.update), click: () => actions.installUpdate() }]),
    { type: 'separator' },
    { label: actions.texts.quit, click: () => actions.quit() },
  ])
