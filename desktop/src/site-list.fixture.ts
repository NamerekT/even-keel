// The app `site-list.test.ts` runs in the real Electron: one tab standing away from its window's corner, where the person
// types into fields with a `<datalist>`. Its arguments are the test site's address and the file for what was seen.
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { duplexPair } from 'node:stream'
import { app, BaseWindow, type WebFrameMain } from 'electron'
import { serveLocal } from '../../src/browser/local-door.js'
import { SiteSessions } from './site-sessions.js'
import { SiteTab } from './site-tab.js'
import { textsOf } from './texts.js'

const [site, said] = process.argv.slice(-2) as [string, string]
app.setPath('userData', join(dirname(said), 'profile'))

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))

async function until<T>(what: string, find: () => Promise<T | undefined | false | null>): Promise<T> {
  for (const end = Date.now() + 8_000; Date.now() < end; await wait(20)) {
    const found = await find()
    if (found !== undefined && found !== false && found !== null) return found
  }
  throw new Error(`never: ${what}`)
}

interface Rect {
  left: number
  top: number
  bottom: number
  width: number
  height: number
}

async function look(results: Record<string, unknown>): Promise<void> {
  const window = new BaseWindow({ width: 1_000, height: 800, useContentSize: true })
  const sessions = new SiteSessions({
    hub: () => null,
    texts: () => textsOf('en'),
    agent: () => app.userAgentFallback,
    permissions: join(app.getPath('userData'), 'permissions.json'),
    holdPasskeys: () => false,
    tabOf: () => undefined,
    machineOf: () => 'machine',
    barred: async () => false,
    // The `localhost` of a session's machine is this computer's here.
    tunnel: async () => {
      const [here, there] = duplexPair()
      serveLocal(there, { placeOf: async () => 'free' })
      return here
    },
    download: () => {},
  })
  await sessions.ready('project')
  let fullScreen = false
  const tab = new SiteTab(
    { id: 'tab', texts: () => textsOf('en'), tell: () => {}, opens: () => ({ action: 'deny' }), leave: () => {}, pick: () => {}, focused: () => {}, fullScreen: (on) => (fullScreen = on), menu: () => {}, hold: async () => () => {}, close: () => {}, gone: () => {}, seen: () => {}, log: () => {}, windows: () => [], barred: async () => false },
    { webPreferences: { session: sessions.of('project'), sandbox: true, contextIsolation: true, nodeIntegrationInSubFrames: true } },
  )
  // Whose turn it is: the agent's own way to take it goes through its browser, which is not here.
  let last: 'person' | 'other' = 'person'
  Object.defineProperty(tab.agent, 'last', { get: () => last })
  tab.show(window)
  window.contentView.addChildView(tab.view)
  tab.bounds({ x: 300, y: 100, width: 600, height: 600 })
  const { contents } = tab
  await contents.loadURL(site)
  // Input as a hand's, whatever window of this computer has the focus meanwhile.
  if (!contents.debugger.isAttached()) contents.debugger.attach()
  await contents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true })

  const inMain = <T>(code: string) => contents.executeJavaScript(code, true) as Promise<T>
  const frame = (): WebFrameMain => contents.mainFrame.frames[0]!
  const rect = (code: string, of: (code: string) => Promise<unknown> = inMain) => of(`(() => { const found = ${code}; if (!found) return null; const { left, top, bottom, width, height } = found.getBoundingClientRect(); return { left, top, bottom, width, height } })()`) as Promise<Rect | null>
  const element = (id: string) => `document.getElementById('${id}')`
  const LIST = `document.querySelector('div[popover=manual]')`
  const shown = () => rect(LIST)
  const listed = () => until('the list', shown)
  const gone = () => until('no list', async () => (await shown()) === null)
  const at = async (x: number, y: number) => {
    for (const type of ['mousePressed', 'mouseReleased']) await contents.debugger.sendCommand('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 })
    await wait(60)
  }
  const press = async (id: string) => {
    const box = (await rect(element(id)))!
    await at(box.left + 10, box.top + box.height / 2)
  }
  const KEYS: Record<string, number> = { ArrowDown: 40, Enter: 13, Escape: 27 }
  /** A letter, or a key by its name. */
  const key = async (name: string) => {
    const code = KEYS[name]
    const text = code === undefined ? name : name === 'Enter' ? '\r' : undefined
    const what = { key: name, windowsVirtualKeyCode: code ?? name.toUpperCase().charCodeAt(0) }
    await contents.debugger.sendCommand('Input.dispatchKeyEvent', { type: text === undefined ? 'rawKeyDown' : 'keyDown', ...what, ...(text !== undefined && { text }) })
    await contents.debugger.sendCommand('Input.dispatchKeyEvent', { type: 'keyUp', ...what })
    await wait(60)
  }
  /** The row of the list by its number, among rows of one height. */
  const row = async (index: number, rows: number) => {
    const box = await listed()
    await at(box.left + 30, box.top + 5 + ((box.height - 10) / rows) * (index + 0.5))
  }
  const value = (id: string) => inMain<string>(`${element(id)}.value`)
  const empty = (id: string) => inMain(`${element(id)}.value = ''; window.log.length = 0`)
  const log = () => inMain<string>('window.log.join()')

  // A page not painted yet takes no input.
  await inMain('new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn)))')
  await wait(500)

  await press('drink')
  await key('f')
  const [list, field] = [await listed(), (await rect(element('drink')))!]
  results.under = [Math.round(list.left - field.left), Math.round(list.top - field.bottom), list.width >= field.width]
  await empty('drink')
  await key('f')
  await listed()
  await key('ArrowDown')
  await key('Enter')
  await gone()
  results.byKeys = [await value('drink'), await inMain('window.sent'), await log()]

  await press('away')
  await empty('drink')
  await press('drink')
  await row(1, 3)
  await gone()
  results.byMouse = [await value('drink'), await inMain('document.activeElement.id'), await log()]

  await empty('drink')
  await key('r')
  await listed()
  await key('Escape')
  await gone()
  results.escaped = [await value('drink'), await log()]

  await empty('drink')
  await key('f')
  await listed()
  await press('away')
  await gone()
  // Had the site's window stayed away, the request would be dropped.
  await until('full screen', async () => fullScreen)
  results.fullScreen = true
  await inMain('document.exitFullscreen()')
  await until('the page back', async () => !fullScreen)

  last = 'other'
  await empty('drink')
  await press('drink')
  await key('f')
  await wait(300)
  results.agent = [await value('drink'), await shown()]

  last = 'person'
  await key('i')
  await listed()
  ;(tab as unknown as { closeLists(): void }).closeLists()
  await gone()
  results.handedOver = true

  await press('order')
  await press('inside')
  await key('f')
  await listed()
  results.inDialog = [await inMain(`${LIST}.parentElement.id`)]
  await key('Escape')
  await gone()
  await key('ArrowDown')
  await row(1, 3)
  await gone()
  ;(results.inDialog as unknown[]).push(await value('inside'), await inMain(`${element('dialog')}.open`))
  await inMain(`${element('dialog')}.close()`)

  const inFrame = <T>(code: string) => frame().executeJavaScript(code) as Promise<T>
  const [outer, inner] = [(await rect(element('frame')))!, (await rect(element('f'), inFrame))!]
  await at(outer.left + inner.left + 10, outer.top + inner.top + inner.height / 2)
  await key('m')
  const framed = await until('the list in the frame', () => rect(LIST, inFrame))
  results.framed = [Math.round(framed.left - inner.left), Math.round(framed.top - inner.bottom)]
  await key('ArrowDown')
  await key('Enter')
  results.framed = [...(results.framed as unknown[]), await inFrame(`document.getElementById('f').value`)]

  // A page scrolled: the list goes by where the field is now.
  await inMain('scrollTo(0, 150)')
  await press('low')
  await key('f')
  const [moved, low] = [await listed(), (await rect(element('low')))!]
  results.scrolled = [Math.round(moved.left - low.left), Math.round(moved.top - low.bottom)]
}

void app.whenReady().then(async () => {
  const results: Record<string, unknown> = {}
  await look(results).catch((error: unknown) => (results.failed = `${error instanceof Error ? error.stack : String(error)} after ${JSON.stringify(results)}`))
  writeFileSync(said, JSON.stringify(results))
  app.exit(0)
})
