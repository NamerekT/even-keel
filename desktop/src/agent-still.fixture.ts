// The app `agent-still.test.ts` runs in the real Electron: a dark tab of a session on view while its agent takes
// pictures of it, the window captured frame by frame. Its arguments are the test site's address and the file for what
// was seen.
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { duplexPair } from 'node:stream'
import { app, BaseWindow, BrowserWindow, Menu, WebContentsView, type NativeImage } from 'electron'
import type { AppUp, Message } from '../../src/browser/app-call.js'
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

/** Runs in a page of its own: every frame of the window that is not the one it began with. */
const WATCH = `async (id) => {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { mandatory: { chromeMediaSource: 'desktop', chromeMediaSourceId: id, maxWidth: 4000, maxHeight: 4000, maxFrameRate: 120 } } })
  const reader = new MediaStreamTrackProcessor({ track: stream.getVideoTracks()[0] }).readable.getReader()
  let base = null
  let last = null
  let off = []
  const pixels = async (frame) => {
    const canvas = new OffscreenCanvas(frame.displayWidth, frame.displayHeight)
    const context = canvas.getContext('2d', { willReadFrequently: true })
    context.drawImage(frame, 0, 0)
    frame.close()
    return { canvas, data: context.getImageData(0, 0, canvas.width, canvas.height).data }
  }
  const compare = async ({ canvas, data }) => {
    let count = 0, most = 0, left = canvas.width, top = canvas.height, right = 0, bottom = 0
    for (let at = 0; at < data.length; at += 4) {
      const by = Math.max(Math.abs(data[at] - base.data[at]), Math.abs(data[at + 1] - base.data[at + 1]), Math.abs(data[at + 2] - base.data[at + 2]))
      if (by <= 2) continue
      const x = (at / 4) % canvas.width, y = Math.floor(at / 4 / canvas.width)
      count++
      most = Math.max(most, by)
      left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y)
    }
    if (count === 0) return
    off.push({ count, most, box: [left, top, right - left + 1, bottom - top + 1], png: off.length < 3 ? await png(canvas) : undefined })
  }
  const png = async (canvas) => {
    const blob = await canvas.convertToBlob()
    return new Promise((done) => { const file = new FileReader(); file.onload = () => done(file.result); file.readAsDataURL(blob) })
  }
  void (async () => {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) return
      last = await pixels(value)
      if (base !== null) await compare(last)
    }
  })()
  window.begin = async () => { base = last; off = []; return base === null ? null : png(base.canvas) }
  window.cut = () => { const seen = off; off = []; return seen }
}`

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))

async function until<T>(what: string, find: () => T | undefined | false | Promise<T | undefined | false>): Promise<T> {
  for (const end = Date.now() + 8_000; Date.now() < end; await wait(20)) {
    const found = await find()
    if (found !== undefined && found !== false) return found
  }
  throw new Error(`never: ${what}`)
}

async function look(results: Record<string, unknown>): Promise<void> {
  Menu.setApplicationMenu(null)
  // Off every screen: no pointer and no other window gets into the capture.
  const window = new BaseWindow({ width: 1_100, height: 800, x: -3_000, y: 0, useContentSize: true, backgroundColor: '#000000' })
  const page = new WebContentsView()
  await page.webContents.loadURL('data:text/html,<body style="background:%23000">')
  page.setBounds({ x: 0, y: 0, width: 1_100, height: 800 })
  const stage = new Stage(window, () => 0, () => {}, stillView)
  stage.setHub(page)
  const answers: Extract<AppUp, { kind: 'answer' }>[] = []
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
  const agents = new AgentTabs({
    dir: join(app.getPath('userData'), 'session-tabs'),
    downloadsDir: join(app.getPath('userData'), 'downloads'),
    version: '1',
    hub: () => null,
    context: (place, downloads) => siteTabs.context(place, downloads),
    say: (up) => up.kind === 'answer' && answers.push(up),
    came: (tab) => void siteTabs.came(tab),
    carry: async () => {},
    resize: (tab, size) => siteTabs.resize(tab, size),
    sizeOf: (tab) => siteTabs.sizeOf(tab),
    paints: (tab) => siteTabs.paints(tab),
    log: () => {},
  })
  const call = async (name: string, args: object) => {
    const id = `${name} ${answers.length}`
    const message: Message = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }
    agents.take({ kind: 'call', id, machine: 'machine', scope: SCOPE, files: [], message, here: { hosts: ['127.0.0.1'], ports: [] }, ...RULES })
    const { content, isError } = (await until(id, () => answers.find((each) => each.id === id))).reply.result as { content: { type: string }[]; isError?: boolean }
    if (isError === true) throw new Error(`${name}: ${JSON.stringify(content)}`)
    return content.map(({ type }) => type)
  }

  await call('tab_open', { url: `${site}/` })
  siteTabs.handle(page.webContents, { do: 'place', id: TAB, box: { x: 100, y: 50, width: 900, height: 600 } })

  const watch = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false } })
  const blank = join(app.getPath('userData'), 'watch.html')
  writeFileSync(blank, '<!doctype html>')
  await watch.loadFile(blank)
  const inWatch = <T>(code: string) => watch.webContents.executeJavaScript(code) as Promise<T>
  await wait(500)
  await inWatch(`(${WATCH})(${JSON.stringify(window.getMediaSourceId())})`)
  await wait(500)
  results.base = await inWatch<string | null>('begin()')
  if (results.base === null) throw new Error('the capture gave no frame')

  const shots: { shot: string; got: string[]; off: unknown[] }[] = []
  const takes: [string, object][] = [
    ['first', { on: '#mark' }],
    ['element', { on: '#mark' }],
    ['page', { full: true }],
    ['view', {}],
    ['element again', { on: '#mark' }],
  ]
  for (const [shot, args] of takes) {
    const got = await call('tab_shot', args)
    await wait(700)
    shots.push({ shot, got, off: await inWatch<unknown[]>('cut()') })
  }
  results.shots = shots

  // A still left over its tab with a picture that does not decode, and with none at all.
  const still = stillView()
  window.contentView.addChildView(still.view)
  still.view.setBounds({ x: 100, y: 50, width: 900, height: 600 })
  await still.draw({ toPNG: () => Buffer.from('no picture') } as NativeImage).catch(() => {})
  await wait(500)
  results.broken = await inWatch<unknown[]>('cut()')
  await still.draw(await (window.contentView.children[1] as WebContentsView).webContents.capturePage())
  await still.draw(null)
  await wait(500)
  results.cleared = await inWatch<unknown[]>('cut()')
  window.contentView.removeChildView(still.view)
  still.end()

  // The capture does see the window change.
  await call('tab_act', { steps: [{ do: 'click', on: '#turn' }] })
  await wait(700)
  results.turned = (await inWatch<unknown[]>('cut()')).length > 0
}

void app.whenReady().then(async () => {
  const results: Record<string, unknown> = {}
  await look(results).catch((error: unknown) => (results.failed = `${error instanceof Error ? error.stack : String(error)} after ${JSON.stringify(results)}`))
  writeFileSync(said, JSON.stringify(results))
  app.exit(0)
})
