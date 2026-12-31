// The app `agent-seen.test.ts` runs in the real Electron: a tab of a session that a person watches elsewhere, out of
// sight and on view in a window. Its arguments are the test site's address and the file for what was seen.
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { duplexPair } from 'node:stream'
import { app, BaseWindow, dialog, Menu, nativeTheme, webContents, WebContentsView, type WebContents } from 'electron'
import type { AppUp, Message } from '../../src/browser/app-call.js'
import type { FilesState, PageState, TabChannel, TabFrame, TabInput, TabSink } from '../../src/browser/live.js'
import { serveLocal } from '../../src/browser/local-door.js'
import { AgentTabs } from './agent-tabs.js'
import { SiteTabs } from './site-tabs.js'
import { Stage } from './stage.js'
import { stillView } from './still-view.js'
import { textsOf } from './texts.js'

const [site, said] = process.argv.slice(-2) as [string, string]
const SCOPE = { project: 'project', task: 'ABC-1' }
const TAB = 'agent:project/ABC-1/main'
const RULES = { rules: { own: [], allowed: [] }, risky: [], unattended: false, closed: [] }
app.setPath('userData', join(dirname(said), 'profile'))
// As in `main.ts`: a window another one covers draws nothing otherwise.
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion')

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))

async function until<T>(what: string, find: () => T | undefined | false | Promise<T | undefined | false>): Promise<T> {
  for (const end = Date.now() + 8_000; Date.now() < end; await wait(20)) {
    const found = await find()
    if (found !== undefined && found !== false) return found
  }
  throw new Error(`never: ${what}`)
}

async function look(results: Record<string, unknown>): Promise<void> {
  const window = new BaseWindow({ width: 1_100, height: 800, useContentSize: true })
  const page = new WebContentsView()
  await page.webContents.loadURL('data:text/html,<p>the page of the hub</p>')
  const stage = new Stage(window, () => 0, () => {}, stillView)
  stage.setHub(page)
  const answers: Extract<AppUp, { kind: 'answer' }>[] = []
  const frames: TabFrame['info'][] = []
  const state: { page?: PageState; files?: FilesState; mirrored: number } = { mirrored: 0 }
  let shown: TabChannel | undefined
  let placed = 0
  const siteTabs = new SiteTabs({
    hub: () => null,
    texts: () => textsOf('en'),
    agent: () => app.userAgentFallback,
    stageOf: () => stage,
    permissions: join(app.getPath('userData'), 'permissions.json'),
    holdPasskeys: () => false,
    // The machine of the session is this one too.
    tunnel: async () => {
      const [here, there] = duplexPair()
      serveLocal(there, { placeOf: async () => 'free' })
      return here
    },
    listed: () => {},
  })
  const sink: TabSink = {
    frame: async ({ info }) => void frames.push(info),
    mirror: async () => void state.mirrored++,
    files: (files) => void (state.files = files),
    page: (next) => void (state.page = next),
    place: () => void placed++,
    ended: () => {},
  }
  const agents = new AgentTabs({
    dir: join(app.getPath('userData'), 'session-tabs'),
    downloadsDir: join(app.getPath('userData'), 'downloads'),
    version: '1',
    hub: () => null,
    context: (place, downloads) => siteTabs.context(place, downloads),
    say: (up) => up.kind === 'answer' && answers.push(up),
    came: (tab) => void siteTabs.came(tab),
    carry: async (_channel, watch) => void (shown = await watch(sink)),
    resize: (tab, size) => siteTabs.resize(tab, size),
    sizeOf: (tab) => siteTabs.sizeOf(tab),
    paints: (tab) => siteTabs.paints(tab),
    log: () => {},
  })
  const answered = (id: string) => until(id, () => answers.find((each) => each.id === id))
  const call = async (name: string, args: object) => {
    const id = `${name} ${answers.length}`
    const message: Message = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }
    agents.take({ kind: 'call', id, machine: 'machine', scope: SCOPE, files: [], message, here: { hosts: ['127.0.0.1'], ports: [] }, ...RULES })
    const { content } = (await answered(id)).reply.result as { content: { text?: string }[] }
    return content.map(({ text }) => text ?? '').join('\n')
  }
  let dialogs = 0
  dialog.showOpenDialog = () => {
    dialogs++
    return Promise.resolve({ canceled: true, filePaths: [] }) as never
  }

  const opened = await call('tab_open', { url: `${site}/` })
  const contents: WebContents = await until('the page of the tab', () => webContents.getAllWebContents().find((each) => each.getURL() === `${site}/`))
  const inPage = (code: string) => contents.executeJavaScript(code) as Promise<unknown>
  const size = () => inPage('`${innerWidth}x${innerHeight}`')
  const give = (...input: TabInput[]) => shown!.input(input)
  const framed = async (width: number, height: number) => {
    await until(`a frame of ${width}x${height}`, () => frames.some((each) => Math.round(each.width) === width && Math.round(each.height) === height))
    return size()
  }
  const at = async (id: string) => JSON.parse((await inPage(`(({ x, y }) => JSON.stringify({ x: x + 5, y: y + 5 }))(document.getElementById('${id}').getBoundingClientRect())`)) as string) as { x: number; y: number }
  const layer = () => contents.executeJavaScriptInIsolatedWorld(77, [{ code: `(() => { const host = document.querySelector('[popover=manual]'); return host ? getComputedStyle(host).visibility : 'none' })()` }])
  const tap = async (id: string) => give({ kind: 'touch', type: 'start', points: [{ id: 1, ...(await at(id)) }] }, { kind: 'touch', type: 'end', points: [] })
  const dark = () => inPage("matchMedia('(prefers-color-scheme: dark)').matches") as Promise<boolean>

  nativeTheme.themeSource = 'light'
  results.opened = opened
  agents.take({ kind: 'watch', id: 'watch', machine: 'machine', scope: SCOPE, name: 'main', channel: 'c', cast: { picture: true, mirror: true }, ...RULES })
  await answered('watch')
  results.first = await framed(1_280, 800)
  await until('the mirror', () => state.mirrored > 0)
  shown!.cast!({ picture: true, mirror: true, dark: true })
  await until('the theme of who watches', dark)

  frames.length = 0
  give({ kind: 'size', width: 400, height: 700 })
  results.phone = await framed(400, 700)

  await tap('press')
  await until('the tap', async () => (await inPage('document.title')) === 'Pressed')
  results.driver = state.page?.driver
  await until('the agent has it back', () => state.page?.driver !== 'person')
  // The agent's pointer is drawn while it works, and the picture of who watches is without it.
  results.pointed = await call('tab_act', { steps: [{ do: 'click', on: '#other' }] })
  results.layer = await layer()

  frames.length = 0
  for (const id of ['p1', 'p2', 'p3']) give({ kind: 'point', id, ...(await at('other')) })
  await until('the places', () => placed === 3)
  await wait(500)
  results.whole = [...new Set(frames.map(({ width, height }) => `${Math.round(width)}x${Math.round(height)}`))]

  frames.length = 0
  siteTabs.handle(page.webContents, { do: 'place', id: TAB, box: { x: 100, y: 50, width: 900, height: 600 } })
  results.inSight = await framed(900, 600)
  give({ kind: 'size', width: 400, height: 700 })
  await wait(500)
  results.kept = await size()
  await until("the app's theme in sight", async () => !(await dark()))
  nativeTheme.themeSource = 'dark'
  results.themed = await until('the theme the app switched to', dark)
  nativeTheme.themeSource = 'light'

  await tap('file')
  await until('the file is asked for elsewhere', () => state.files?.ask != null)
  await wait(300)
  results.elsewhere = dialogs
  await shown!.choose(state.files!.ask!.id, [])
  const { x, y } = await at('file')
  await until('the agent has it back', () => state.page?.driver !== 'person')
  for (const type of ['mouseDown', 'mouseUp'] as const) contents.sendInputEvent({ type, x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1 })
  await until('the dialog of the computer', () => dialogs > 0)
  results.here = dialogs

  frames.length = 0
  siteTabs.handle(page.webContents, { do: 'place', id: TAB, box: null })
  give({ kind: 'size', width: 410, height: 710 })
  results.again = await framed(410, 710)
  siteTabs.handle(page.webContents, { do: 'place', id: TAB, box: { x: 100, y: 50, width: 900, height: 600 } })
  results.back = await framed(900, 600)

  // The keyboard leaves the site with Alt and a mouse button held (BTN-2648).
  await inPage(`window.heard = []; for (const type of ['keydown', 'keyup', 'mousedown', 'mouseup']) addEventListener(type, (event) => heard.push(type + ' ' + (event.key === undefined ? event.button : [event.key, event.code, event.keyCode].join(' '))), true)`)
  const heard = async (count: number) => {
    await until(`${count} events in the site`, async () => ((await inPage('heard.length')) as number) >= count)
    return inPage('heard')
  }
  // A menu bar that Alt shows, as the app's window has.
  window.setMenu(Menu.buildFromTemplate([{ label: 'File', submenu: [{ role: 'close' }] }]))
  window.setAutoHideMenuBar(true)
  window.setMenuBarVisibility(false)
  let natives = 0
  contents.on('before-input-event', () => natives++)
  contents.focus()
  const other = await at('other')
  contents.sendInputEvent({ type: 'keyDown', keyCode: 'Alt' })
  contents.sendInputEvent({ type: 'mouseDown', x: Math.round(other.x), y: Math.round(other.y), button: 'left', clickCount: 1 })
  await heard(2)
  const before = natives
  page.webContents.focus()
  results.letGo = await heard(4)
  await wait(200)
  results.asThePerson = natives - before
  results.menu = window.isMenuBarVisible()

  await call('tab_act', { steps: [{ do: 'click', on: '#other' }] })
  shown!.close()
  await until('the pointer is back', async () => (await layer()) !== 'hidden')
  results.after = await layer()
}

void app.whenReady().then(async () => {
  const results: Record<string, unknown> = {}
  await look(results).catch((error: unknown) => (results.failed = `${error instanceof Error ? error.stack : String(error)} after ${JSON.stringify(results)}`))
  writeFileSync(said, JSON.stringify(results))
  app.exit(0)
})
