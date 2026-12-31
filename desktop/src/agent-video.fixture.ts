// The app `agent-video.test.ts` runs in the real Electron: a session's tab watched from elsewhere as video, with no hub
// around it. Its arguments are the test site's port and the file for what was seen.
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { duplexPair } from 'node:stream'
import { app, BrowserWindow } from 'electron'
import { serveLocal } from '../../src/browser/local-door.js'
import type { TabChannel, TabVideo } from '../../src/browser/live.js'
import { AgentTabs, type AgentTab } from './agent-tabs.js'
import { SiteTabs } from './site-tabs.js'
import { textsOf } from './texts.js'

const [port, said] = process.argv.slice(-2) as [string, string]
const PROJECT = 'project'
const SCOPE = { project: PROJECT, task: 'ABC-1' }
app.setPath('userData', join(dirname(said), 'profile'))

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms))
async function until<T>(what: string, find: () => T | undefined, ms = 15_000): Promise<T> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(20)) {
    const found = find()
    if (found !== undefined) return found
  }
  throw new Error(`no ${what} in ${ms} ms`)
}

/** Decodes the pieces from the last key one and says the size of the last frame and the colours near its corners. */
const DECODE = (pieces: { key: boolean; codec: string; data: string }[]) => `(async () => {
  const pieces = ${JSON.stringify(pieces)}
  let last
  const decoder = new VideoDecoder({ output: (frame) => { last?.close(); last = frame }, error: (error) => { throw error } })
  decoder.configure({ codec: pieces[0].codec, optimizeForLatency: true })
  for (const [at, piece] of pieces.entries()) decoder.decode(new EncodedVideoChunk({ type: piece.key ? 'key' : 'delta', timestamp: at, data: Uint8Array.fromBase64(piece.data) }))
  await decoder.flush()
  const [width, height] = [last.displayWidth, last.displayHeight]
  const canvas = new OffscreenCanvas(width, height).getContext('2d')
  canvas.drawImage(last, 0, 0)
  const at = (x, y) => [...canvas.getImageData(x, y, 1, 1).data].slice(0, 3).map((value) => value > 160 ? 1 : 0).join('')
  return { width, height, corners: [at(4, 4), at(width - 5, 4), at(4, height - 5), at(width - 5, height - 5)], middle: at(width >> 1, height >> 1) }
})()`

let context = (): object => ({})

async function look(): Promise<object> {
  const site = `http://localhost:${port}/`
  const siteTabs = new SiteTabs({
    hub: () => null,
    texts: () => textsOf('en'),
    agent: () => app.userAgentFallback,
    stageOf: () => null,
    permissions: join(app.getPath('userData'), 'permissions.json'),
    holdPasskeys: () => false,
    tunnel: async () => {
      const [here, there] = duplexPair()
      serveLocal(there, { placeOf: async () => 'free' })
      return here
    },
    listed: () => {},
  })
  const pieces: TabVideo[] = []
  const failed: unknown[] = []
  const logged: string[] = []
  let channel: TabChannel | undefined
  let answers = 0
  context = () => ({ logged, failed, pieces: pieces.length })
  const tabs = new AgentTabs({
    dir: join(app.getPath('userData'), 'session-tabs'),
    downloadsDir: join(app.getPath('userData'), 'downloads'),
    version: '1',
    hub: () => null,
    context: (place, downloads) => siteTabs.context(place, downloads),
    say: (up) => void (up.kind === 'answer' && answers++),
    came: (tab: AgentTab) => void siteTabs.came(tab),
    resize: (tab, size) => siteTabs.resize(tab, size),
    sizeOf: (tab) => siteTabs.sizeOf(tab),
    paints: (tab) => siteTabs.paints(tab),
    captures: () => siteTabs.captures(),
    carry: async (_channel, watch) => {
      channel = await watch({
        frame: async () => {},
        video: async (piece) => void (piece === null ? failed.push('no video') : pieces.push(piece)),
        files: () => {},
        page: () => {},
        place: () => {},
        ended: (why) => void failed.push(why),
      })
    },
    log: (line) => void logged.push(line),
  })
  const down = { machine: 'machine', scope: SCOPE, rules: { own: [], allowed: [] }, risky: [], unattended: false, closed: [] }
  tabs.take({ ...down, kind: 'call', id: '1', files: [], message: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'tab_open', arguments: { url: site } } } })
  await until('answer', () => (answers > 0 ? true : undefined))
  tabs.take({ ...down, kind: 'watch', id: '2', name: 'main', channel: 'c', cast: { picture: true, mirror: false, video: { density: 1, alone: true } } })
  await until('channel', () => channel)

  const decoder = new BrowserWindow({ show: false })
  await decoder.loadURL(site)
  /** What the video shows once it has been quiet for a while. */
  const shown = async () => {
    for (let count = -1; count !== pieces.length; await sleep(1_500)) count = pieces.length
    const from = pieces.findLastIndex((piece) => piece.key)
    const seen = await decoder.webContents.executeJavaScript(DECODE(pieces.slice(from).map(({ key, codec, body }) => ({ key, codec, data: Buffer.from(body).toString('base64') }))))
    return { ...(seen as object), info: pieces.at(-1)!.info, pieces: pieces.length }
  }
  await until('video', () => (pieces.length > 0 ? true : undefined))
  const first = await shown()

  // The page has stood still and the video sleeps: a press changes it, and the capture is begun anew by it.
  channel!.input([{ kind: 'mouse', type: 'down', x: 100, y: 100 }, { kind: 'mouse', type: 'up', x: 100, y: 100 }])
  await sleep(500)
  const pressed = await shown()

  channel!.input([{ kind: 'size', width: 600, height: 700 }])
  await sleep(500)
  const resized = await shown()

  channel!.cast!({ picture: true, mirror: false, video: { density: 2, alone: true } })
  await sleep(500)
  const dense = await shown()

  channel!.close()
  return { first, pressed, resized, dense, failed, logged }
}

void app.whenReady().then(async () => {
  const result = await look().catch((error: unknown) => ({ failed: error instanceof Error ? error.stack : String(error), ...context() }))
  writeFileSync(said, JSON.stringify(result))
  app.exit(0)
})
