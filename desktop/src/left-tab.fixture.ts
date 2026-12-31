// The app `left-tab.test.ts` runs in the real Electron: a session's tab left to the person with no debugger (BTN-2714)
// and taken back. Its arguments are the test site's address and the file for what was seen.
import { copyFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { duplexPair } from 'node:stream'
import { app, BaseWindow, dialog, webContents, WebContentsView, type WebContents } from 'electron'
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
const TAB = 'agent:project/ABC-1/main'
const CLOSED = `http://closed.example.com:${new URL(site).port}`
const RULES = { rules: { own: [], allowed: [] }, risky: [], unattended: false, closed: [CLOSED] }
app.setPath('userData', join(dirname(said), 'profile'))
app.commandLine.appendSwitch('host-resolver-rules', `MAP closed.example.com ${new URL(site).hostname}`)

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))

async function until<T>(what: string, find: () => T | undefined | false | Promise<T | undefined | false>): Promise<T> {
  for (const end = Date.now() + 8_000; Date.now() < end; await wait(20)) {
    const found = await find()
    if (found !== undefined && found !== false) return found
  }
  throw new Error(`never: ${what}`)
}

interface News {
  kind: string
  jpeg?: Uint8Array
  page?: { url: string; back: boolean; label: string | null; driver: string | null; failed: { code: string } | null; tabs: { name: string }[] }
}

async function look(results: Record<string, unknown>): Promise<void> {
  const window = new BaseWindow({ width: 1_100, height: 800, useContentSize: true })
  const page = new WebContentsView()
  await page.webContents.loadURL('data:text/html,<p>the page of the hub</p>')
  const stage = new Stage(window, () => 0, () => {}, stillView)
  stage.setHub(page)
  /** What the hub's page is told, by the id of the tab. */
  const news: [string, News][] = []
  page.webContents.send = (_channel: string, ...told: unknown[]) => void news.push(told as [string, News])
  const newest = (id: string) => news.findLast(([of, each]) => of === id && each.kind === 'page')?.[1].page
  const heard: AppUp[] = []
  const siteTabs = new SiteTabs({
    hub: () => null,
    texts: () => textsOf('en'),
    agent: () => app.userAgentFallback,
    stageOf: () => stage,
    permissions: join(app.getPath('userData'), 'permissions.json'),
    holdPasskeys: () => false,
    tunnel: async () => {
      const [here, there] = duplexPair()
      serveLocal(there, { placeOf: async () => 'free' })
      return here
    },
    listed: () => {},
  })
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
    log: () => {},
  })
  const answered = (id: string) => until(id, () => heard.find((each): each is Extract<AppUp, { kind: 'answer' }> => each.kind === 'answer' && each.id === id))
  let calls = 0
  let names: string[] = []
  const call = async (name: string, args: object) => {
    const id = `${name} ${++calls}`
    const message: Message = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }
    agents.take({ kind: 'call', id, machine: 'machine', scope: SCOPE, files: [], message, here: { hosts: ['127.0.0.1'], ports: [] }, ...RULES })
    const answer = await answered(id)
    names = answer.tabs
    const { content } = answer.reply.result as { content: { text?: string }[] }
    return content.map(({ text }) => text ?? '').join('\n')
  }
  const at = (path: string) => webContents.getAllWebContents().find((each) => each.getURL() === `${site}${path}`)
  const give = (input: TabInput, id = TAB) => siteTabs.handle(page.webContents, { do: 'input', id, input })

  await call('tab_open', { url: `${site}/` })
  const contents: WebContents = await until('the page of the tab', () => at('/'))
  siteTabs.handle(page.webContents, { do: 'place', id: TAB, box: { x: 100, y: 50, width: 900, height: 600 } })
  siteTabs.handle(page.webContents, { do: 'open', tab: { id: TAB } as never })
  const inPage = <T>(code: string, of: WebContents = contents) => of.executeJavaScript(code, true) as Promise<T>
  await until('the page in its place', async () => (await inPage('innerWidth')) === 900)
  // A press as the person's: without the debugger's focus emulation an input event needs the system's focus, which a
  // test's window may not get.
  const press = (id: string) => inPage<void>(`document.getElementById('${id}').click()`)

  let questions = 0
  dialog.showMessageBoxSync = (() => (questions++, 0)) as never
  await inPage("window.mine = 'before'; void (window.onbeforeunload = (event) => event.preventDefault())")
  results.withDebugger = contents.debugger.isAttached()
  results.left = await call('tab_leave', {})
  await until('the page anew', async () => !contents.isLoading() && (await inPage('String(window.mine)')) === 'undefined')
  results.alone = [contents.debugger.isAttached(), await inPage('loads'), questions]
  results.names = names
  results.shown = siteTabs.agents()
  results.listed = await call('tab_list', {})

  // A window the site opens: no debugger, and it knows who opened it.
  await press('pop')
  const popup = await until('the window', () => at('/popup'))
  await until('the window loaded', () => !popup.isLoading())
  results.popup = [popup.debugger.isAttached(), await inPage('window.opener !== null', popup)]
  await until('the hub hears of the window', () => newest(TAB)?.tabs.length === 1)
  results.windows = [newest(TAB)!.tabs.map(({ name }) => name), siteTabs.agents()]

  // What the person has without the debugger.
  const asked: string[] = []
  dialog.showMessageBox = ((_window: BaseWindow, { message }: { message: string }) => (asked.push(message), Promise.resolve({ response: 0 }))) as never
  await press('ask')
  await until('the answer', async () => (await inPage('document.title')) === 'Yes')
  await press('tell')
  await until('the alert', async () => (await inPage('document.title')) === 'Told')
  results.asked = asked
  await press('file')
  await until('the download', () => own.length === 1)
  results.own = own

  news.length = 0
  give({ kind: 'point', id: 'element', x: 20, y: 15 })
  give({ kind: 'point', id: 'area', x: 0, y: 0, area: { width: 200, height: 100 } })
  await until('the pictures of the places', () => news.filter(([, each]) => each.kind === 'place').length === 2)
  results.places = [news.filter(([, each]) => each.kind === 'place').every(([, each]) => each.jpeg!.length > 0), contents.debugger.isAttached()]

  give({ kind: 'name', name: 'Mine' })
  // The person's leaving of a page that wants them to stay is asked of them.
  await inPage('void (window.onbeforeunload = (event) => event.preventDefault())')
  give({ kind: 'url', url: `${site}/other` })
  await until('the leaving', () => at('/other'))
  results.navigated = await until('the word of it', () => newest(TAB)?.url === `${site}/other` && newest(TAB)!.back && [newest(TAB)!.label, newest(TAB)!.driver])
  results.asksToLeave = questions
  give({ kind: 'go', to: 'back' })
  await until('back', () => contents.getURL() === `${site}/`)
  give({ kind: 'url', url: 'ftp://files.example.com' })
  results.bad = await until('the refusal', () => newest(TAB)?.failed?.code)
  give({ kind: 'url', url: `${CLOSED}/other` })
  results.closed = await until('the closed address', () => (newest(TAB)?.failed?.code === 'browser.addressClosed' ? newest(TAB)!.failed!.code : undefined))
  await until('a page again', async () => !contents.isLoading())
  give({ kind: 'url', url: `${site}/` })
  await until('the page again', async () => contents.getURL() === `${site}/` && !contents.isLoading())
  results.closedFetch = await inPage(`fetch('${CLOSED}/other', { mode: 'no-cors' }).then(() => 'reached', () => 'closed')`)

  // The agent takes it back by its next call, and the page is not loaded anew.
  await inPage("window.mine = 'person'")
  results.back = await call('tab_look', {})
  results.again = [contents.debugger.isAttached(), popup.debugger.isAttached(), await inPage('window.mine'), await inPage('window.opener !== null', popup)]
  results.after = [names, siteTabs.agents()]
  results.popupLook = await call('tab_look', { tab: 'popup-1' })
  await call('tab_act', { steps: [{ do: 'click', on: '#press' }] })
  results.acted = await inPage('document.title')

  await call('tab_leave', {})
  siteTabs.handle(page.webContents, { do: 'close', id: TAB })
  await until('closed', () => !siteTabs.agents().includes(TAB))
  results.gone = [await call('tab_list', {}), contents.isDestroyed()]
}

void app.whenReady().then(async () => {
  const results: Record<string, unknown> = {}
  await look(results).catch((error: unknown) => (results.failed = `${error instanceof Error ? error.stack : String(error)} after ${JSON.stringify(results)}`))
  writeFileSync(said, JSON.stringify(results))
  app.exit(0)
})
