// The app `person-tabs.test.ts` runs in the real Electron: a tab the person opened with `+`, which its session drives too,
// and the one store of sign-ins behind it. Its arguments are the test site's address and the file for what was seen.
import { copyFileSync, existsSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { duplexPair } from 'node:stream'
import { app, BaseWindow, dialog, session, webContents, WebContentsView, type Session, type WebContents } from 'electron'
import type { AppUp, Message } from '../../src/browser/app-call.js'
import { serveLocal } from '../../src/browser/local-door.js'
import type { TabInput } from '../../src/browser/tab-input.js'
import { AgentTabs } from './agent-tabs.js'
import { SiteTabs } from './site-tabs.js'
import { Stage } from './stage.js'
import { stillView } from './still-view.js'
import { textsOf } from './texts.js'

const [site, said] = process.argv.slice(-2) as [string, string]
const SCOPE = { project: 'project', task: 'ABC-1' }
const TAB = 'agent:project/ABC-1/tab'
const RULES = { rules: { own: [], allowed: ['away.example.com'] }, risky: [], unattended: false, closed: [] }
const STORE = 'site-project'
const OLD = `${STORE}--0123456789abcdef`
app.setPath('userData', join(dirname(said), 'profile'))
app.commandLine.appendSwitch('host-resolver-rules', `MAP away.example.com ${new URL(site).host}`)

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))

async function until<T>(what: string, find: () => T | undefined | false | Promise<T | undefined | false>): Promise<T> {
  for (const end = Date.now() + 8_000; Date.now() < end; await wait(20)) {
    const found = await find()
    if (found !== undefined && found !== false) return found
  }
  throw new Error(`never: ${what}`)
}

/** Runs the code in a page of the address that the app itself serves. */
async function onPage(of: Session, url: string, code: string): Promise<unknown> {
  of.protocol.handle('https', () => new Response('<p>', { headers: { 'content-type': 'text/html' } }))
  const { webContents: page } = new WebContentsView({ webPreferences: { session: of } })
  await page.loadURL(url)
  const answer: unknown = await page.executeJavaScript(code)
  page.close()
  of.protocol.unhandle('https')
  return answer
}

const signIn = (of: Session, host: string, value: string) => of.cookies.set({ url: `https://${host}/`, name: 'user', value, expirationDate: Date.now() / 1_000 + 86_400 })
const signedIn = async (of: Session, host: string) => (await of.cookies.get({ url: `https://${host}/`, name: 'user' })).map(({ value }) => value).join()

async function look(results: Record<string, unknown>): Promise<void> {
  // As the versions before left them: the person's store, and one more for the agents on each machine.
  const [main, old] = [session.fromPartition(`persist:${STORE}`), session.fromPartition(`persist:${OLD}`)]
  await signIn(main, 'both.example.com', 'person')
  await signIn(old, 'both.example.com', 'agent')
  await signIn(old, 'old.example.com', 'agent')
  await onPage(old, 'https://old.example.com/', "localStorage.setItem('token', 'agent')")
  await onPage(old, 'https://both.example.com/', "localStorage.setItem('token', 'agent')")
  await Promise.all([main, old].map((each) => each.cookies.flushStore()))
  old.flushStorageData()

  const window = new BaseWindow({ width: 1_100, height: 800, useContentSize: true })
  const page = new WebContentsView()
  await page.webContents.loadURL('data:text/html,<p>the page of the hub</p>')
  const stage = new Stage(window, () => 0, () => {}, stillView)
  stage.setHub(page)
  const heard: AppUp[] = []
  const siteTabs = new SiteTabs({
    hub: () => null,
    texts: () => textsOf('en'),
    agent: () => app.userAgentFallback,
    stageOf: () => stage,
    permissions: join(app.getPath('userData'), 'permissions.json'),
    holdPasskeys: () => false,
    // The other machine has nothing at the address of the site.
    tunnel: async ({ machine }) => {
      const [here, there] = duplexPair()
      serveLocal(there, { placeOf: async () => (machine === 'machine' ? 'free' : 'closed') })
      return here
    },
    listed: () => {},
  })
  /** The files handed to the person's own folder. */
  const own: string[] = []
  const agents = new AgentTabs({
    dir: join(app.getPath('userData'), 'session-tabs'),
    downloadsDir: join(app.getPath('userData'), 'downloads'),
    own: async (_id, from, name) => {
      const path = join(app.getPath('userData'), name)
      copyFileSync(from, path)
      own.push(name)
      return { name, path, size: statSync(path).size }
    },
    version: '1',
    hub: () => null,
    context: (place, downloads) => siteTabs.context(place, downloads),
    say: (up) => heard.push(up),
    came: (tab) => void siteTabs.came(tab),
    carry: async () => {},
    resize: (tab, size) => siteTabs.resize(tab, size),
    sizeOf: (tab) => siteTabs.sizeOf(tab),
    paints: (tab) => siteTabs.paints(tab),
    leaves: (tab, hooks) => siteTabs.leave(tab, hooks),
    bare: (context, tab, hooks) => siteTabs.bare(context, tab, hooks),
    log: () => {},
  })
  const answered = (id: string) => until(id, () => heard.find((each): each is Extract<AppUp, { kind: 'answer' }> => each.kind === 'answer' && each.id === id))
  let calls = 0
  const call = async (name: string, args: object, machine = 'machine') => {
    const id = `${name} ${++calls}`
    const message: Message = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }
    agents.take({ kind: 'call', id, machine, scope: SCOPE, files: [], message, here: { hosts: ['127.0.0.1'], ports: [] }, ...RULES })
    const { content } = (await answered(id)).reply.result as { content: { text?: string }[] }
    return content.map(({ text }) => text ?? '').join('\n')
  }
  const tabsAt = (url: string) => webContents.getAllWebContents().filter((each) => each.getURL() === url)

  agents.take({ kind: 'move', id: 'open', machine: 'machine', scope: SCOPE, name: 'tab', left: { url: `${site}/`, cookies: [], storage: {} }, lasts: true, here: { hosts: ['127.0.0.1'], ports: [] }, ...RULES })
  results.opened = (await answered('open')).tabs
  const contents: WebContents = await until('the page of the tab', () => tabsAt(`${site}/`)[0])
  siteTabs.handle(page.webContents, { do: 'place', id: TAB, box: { x: 100, y: 50, width: 900, height: 600 } })
  await until('the page in its place', async () => (await contents.executeJavaScript('innerWidth')) === 900)
  const inPage = (code: string) => contents.executeJavaScript(code) as Promise<unknown>
  /** The person presses at this computer. */
  const press = async (id: string) => {
    const { x, y } = JSON.parse((await inPage(`(({ x, y }) => JSON.stringify({ x: x + 5, y: y + 5 }))(document.getElementById('${id}').getBoundingClientRect())`)) as string) as { x: number; y: number }
    for (const type of ['mouseDown', 'mouseUp'] as const) contents.sendInputEvent({ type, x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1 })
  }

  results.kept = await signedIn(main, 'both.example.com')
  results.brought = await signedIn(main, 'old.example.com')
  results.storage = await onPage(main, 'https://old.example.com/', "localStorage.getItem('token')")
  results.keptStorage = await onPage(main, 'https://both.example.com/', "localStorage.getItem('token')")
  results.stores = [contents.session === main, readdirSync(join(app.getPath('userData'), 'Partitions')).includes(OLD), existsSync(join(app.getPath('userData'), 'Partitions', OLD, 'brought'))]

  await inPage("window.mine = 'kept'")
  results.listed = await call('tab_list', {})
  const untouched = contents.debugger.isAttached()
  results.acted = await call('tab_act', { tab: 'tab', steps: [{ do: 'click', on: '#press' }] })
  results.same = await inPage('[window.mine, document.title].join()')
  results.attached = [untouched, contents.debugger.isAttached()]

  // An empty tab, as the `+` gives one: the person writes the address, and its site opens a window.
  agents.take({ kind: 'move', id: 'empty', machine: 'machine', scope: SCOPE, name: 'tab-2', left: { url: '', cookies: [], storage: {} }, lasts: true, here: { hosts: ['127.0.0.1'], ports: [] }, ...RULES })
  await answered('empty')
  siteTabs.handle(page.webContents, { do: 'input', id: `${TAB}-2`, input: { kind: 'url', url: `${site}/blank` } })
  const blank = await until('the typed address', () => tabsAt(`${site}/blank`)[0])
  await until('the page of it', () => !blank.isLoading())
  await blank.executeJavaScript("void window.open('/window')")
  const opened = await until('the window of the site', () => tabsAt(`${site}/window`)[0])
  const alone = [blank.debugger.isAttached(), opened.debugger.isAttached()]
  results.blankLook = await call('tab_look', { tab: 'tab-2' })
  results.blank = [...alone, blank.debugger.isAttached(), opened.debugger.isAttached()]
  for (const id of [`${TAB}-2`, 'agent:project/ABC-1/popup-1']) siteTabs.handle(page.webContents, { do: 'close', id })
  await until('both closed', () => blank.isDestroyed() && opened.isDestroyed())

  // The person points at places. The library's picture of a part shrinks the view to it, so none is asked of the site.
  const commands: string[] = []
  const way = contents.debugger
  const sendCommand = way.sendCommand.bind(way)
  way.sendCommand = (method: string, ...rest: unknown[]) => {
    commands.push(method)
    return sendCommand(method, ...(rest as [object?, string?]))
  }
  const pictures: number[] = []
  page.webContents.send = (_channel: string, ...said: unknown[]) => {
    const [, told] = said as [string, { kind: string; jpeg: Uint8Array }]
    if (told.kind === 'place') pictures.push(told.jpeg.length)
  }
  siteTabs.handle(page.webContents, { do: 'open', tab: { id: TAB } as never })
  siteTabs.handle(page.webContents, { do: 'input', id: TAB, input: { kind: 'point', id: 'element', x: 20, y: 15 } })
  siteTabs.handle(page.webContents, { do: 'input', id: TAB, input: { kind: 'point', id: 'area', x: 0, y: 0, area: { width: 200, height: 100 } } })
  await until('the pictures of the places', () => pictures.length === 2)
  results.places = [pictures.every((size) => size > 0), commands.includes('Runtime.evaluate'), commands.includes('Page.captureScreenshot')]
  way.sendCommand = sendCommand

  // The last to press decides whose a dialog and a download are.
  const asked: string[] = []
  dialog.showMessageBox = ((_window: BaseWindow, { message }: { message: string }) => {
    asked.push(message)
    return Promise.resolve({ response: 0 })
  }) as never
  results.agentAsked = await call('tab_act', { tab: 'tab', steps: [{ do: 'click', on: '#ask' }] })
  results.agentAnswer = [await inPage('document.title'), ...asked]
  await wait(100)
  await press('ask')
  results.personAnswer = [await until('the answer of the person', async () => (await inPage('document.title')) === 'Yes' && 'Yes'), ...asked]

  // A download the app has not taken would open the dialog of the system, which waits for a hand.
  main.on('will-download', (_event, item) => void (item.getSavePath() === '' && item.setSavePath(join(app.getPath('userData'), 'asked.txt'))))
  await press('file')
  await until('the download of the person', () => own.length === 1)

  // The site wants to stay, and so does the person: at the reload, at another address, not at the last reload.
  const news: unknown[] = []
  page.webContents.send = (_channel: string, ...said: unknown[]) => void news.push(said)
  const answers = [1, 1, 0]
  let questions = 0
  dialog.showMessageBoxSync = (() => answers[questions++]) as never
  const leave = async (input: TabInput) => {
    const before = questions
    await press('press')
    siteTabs.handle(page.webContents, { do: 'input', id: TAB, input })
    await until('the question before leaving', () => questions > before)
    await wait(200)
  }
  await inPage('void (window.onbeforeunload = (event) => event.preventDefault())')
  await leave({ kind: 'go', to: 'reload' })
  await leave({ kind: 'url', url: `${site}/report.txt?other` })
  results.stayed = [await inPage('window.mine'), JSON.stringify(news).includes('addressFailed')]
  await leave({ kind: 'go', to: 'reload' })
  await until('the reload', async () => (await inPage('String(window.mine)')) === 'undefined')
  results.questions = questions

  await until('the agent has the tab back', async () => (await call('tab_act', { tab: 'tab', steps: [{ do: 'click', on: '#file' }] })).includes('downloaded'))
  results.own = own
  results.by = heard.findLast((each) => each.kind === 'downloads')?.files.map(({ by }) => by)

  // The same address on another machine, with the same sign-ins.
  results.elsewhere = await call('tab_open', { url: `${site}/` }, 'other')
  results.here = await call('tab_open', { url: `${site}/` })
  results.oneStore = tabsAt(`${site}/`).map((each) => each.session === main)

  // What the app puts on a request to `localhost` does not follow it to another site.
  siteTabs.handle(page.webContents, { do: 'input', id: TAB, input: { kind: 'url', url: `${site}/away` } })
  results.away = await until('the other site', async () => contents.getURL().startsWith('http://away.example.com') && !contents.isLoading() && ((await inPage('document.body.innerText')) as string))

  const before = heard.length
  agents.take({ kind: 'hello', fresh: true, keeps: true })
  results.told = heard.slice(before).find((each) => each.kind === 'tabs')
  await until("the agents' tabs are gone", () => tabsAt(`${site}/`).length === 0)
  results.alive = !contents.isDestroyed()
}

void app.whenReady().then(async () => {
  const results: Record<string, unknown> = {}
  await look(results).catch((error: unknown) => (results.failed = `${error instanceof Error ? error.stack : String(error)} after ${JSON.stringify(results)}`))
  writeFileSync(said, JSON.stringify(results))
  app.exit(0)
})
