import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { settleOsPassword } from './local-state.js'
import { BrowserBridge, type BridgedPage } from './bridge.js'

type Params = Record<string, unknown>
type Listener = (method: string, params: Params, session: string | undefined) => void

export interface BridgedBrowser {
  bridge: BrowserBridge
  /** A page of the same browser that the bridge was not given; its target. */
  stranger(url: string): Promise<string>
  /** What the browser itself says of its pages. */
  targets(): Promise<{ targetId: string; url: string }[]>
  /** Takes a page the bridge has off it with its debugger, as a tab left to the person: the page itself stays. */
  release(target: string): Promise<void>
  /** Gives such a page back, or a `stranger`: the library sees a new page of it. */
  regain(target: string): Promise<void>
  closeTarget(target: string): Promise<void>
  close(): Promise<void>
}

/** Chromium behind the bridge, a page at a time, as the desktop app's debugger gives them; `downloads` — where the files of the pages go, none — nowhere. */
export async function bridgedBrowser(engine: string, downloads?: string): Promise<BridgedBrowser> {
  const dir = mkdtempSync(join(tmpdir(), 'even-keel-bridge-'))
  settleOsPassword(dir)
  const child = spawn(engine, ['--headless', '--remote-debugging-port=0', `--user-data-dir=${dir}`, '--no-sandbox', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] })
  const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()))
  const address = await new Promise<string>((resolve, reject) => {
    let said = ''
    child.stderr.on('data', (chunk: Buffer) => {
      said += chunk.toString()
      const found = /listening on (ws:\S+)/.exec(said)?.[1]
      if (found !== undefined) resolve(found)
    })
    child.once('exit', () => reject(new Error(said)))
  })
  const socket = new WebSocket(address)
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve)
    socket.addEventListener('error', reject)
  })
  const waiting = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>()
  /** The session of each page, and which page a session under it is of. */
  const roots = new Map<string, { target: string; heard: Listener; early: Parameters<Listener>[] }>()
  const under = new Map<string, string>()
  const strangers = new Set<string>()
  let bridging = false
  let last = 0
  const send = (method: string, params: Params = {}, sessionId?: string): Promise<unknown> =>
    new Promise((resolve, reject) => {
      const id = ++last
      waiting.set(id, { resolve, reject })
      socket.send(JSON.stringify({ id, method, params, ...(sessionId !== undefined && { sessionId }) }))
    })
  const pageOf = (session: string, target: string): BridgedPage => ({
    send: (method, params, child) => send(method, params, child ?? session),
    listen: (on) => {
      const root = roots.get(session)!
      root.heard = on
      for (const each of root.early.splice(0)) on(...each)
    },
    close: () => void send('Target.closeTarget', { targetId: target }).catch(() => {}),
  })
  let making: Promise<string> = Promise.resolve('')
  let scratch = false
  const bridge = new BrowserBridge({
    product: 'Chrome/140.0.0.0',
    userAgent: 'Mozilla/5.0 Chrome/140.0.0.0',
    create: async (asked) => {
      scratch = asked
      // A window each, as the app has a view each: of the tabs of one window only the one in front is drawn.
      const { targetId } = (await send('Target.createTarget', { url: 'about:blank', newWindow: true })) as { targetId: string }
      await making
      return targetId
    },
    cancelDownload: () => {},
  })
  socket.addEventListener('message', ({ data }) => {
    const { id, result, error, method, params, sessionId } = JSON.parse(String(data)) as { id?: number; result?: unknown; error?: { message: string }; method: string; params: Params; sessionId?: string }
    if (id !== undefined) {
      const { resolve, reject } = waiting.get(id)!
      waiting.delete(id)
      return error === undefined ? resolve(result) : reject(new Error(error.message))
    }
    if (method === 'Browser.downloadWillBegin' || method === 'Browser.downloadProgress') return bridge.download(method.slice('Browser.'.length) as 'downloadProgress', params)
    if (sessionId === undefined) {
      const { targetInfo, sessionId: session, targetId } = params as { targetInfo?: { targetId: string; type: string }; sessionId: string; targetId?: string }
      if (method === 'Target.attachedToTarget' && targetInfo?.type === 'page' && bridging && !strangers.has(targetInfo.targetId)) {
        roots.set(session, { target: targetInfo.targetId, heard: () => {}, early: [] })
        making = bridge.add(pageOf(session, targetInfo.targetId), { scratch })
        scratch = false
      } else if (method === 'Target.attachedToTarget') void send('Runtime.runIfWaitingForDebugger', {}, session)
      if (method === 'Target.detachedFromTarget' && targetId !== undefined) bridge.gone(targetId)
      return
    }
    const root = roots.has(sessionId) ? sessionId : under.get(sessionId)
    if (root === undefined) return
    if (method === 'Target.attachedToTarget') under.set(String(params.sessionId), root)
    roots.get(root)?.heard(method, params, sessionId === root ? undefined : sessionId)
  })
  if (downloads !== undefined) await send('Browser.setDownloadBehavior', { behavior: 'allowAndName', downloadPath: downloads, eventsEnabled: true })
  await send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true })
  bridging = true
  return {
    bridge,
    stranger: async (url) => {
      bridging = false
      const { targetId } = (await send('Target.createTarget', { url })) as { targetId: string }
      strangers.add(targetId)
      bridging = true
      return targetId
    },
    targets: async () => ((await send('Target.getTargets')) as { targetInfos: { targetId: string; url: string }[] }).targetInfos,
    release: async (target) => {
      const [session] = [...roots].find(([, each]) => each.target === target)!
      bridge.gone(target)
      roots.delete(session)
      await send('Target.detachFromTarget', { sessionId: session })
    },
    regain: async (target) => {
      bridging = false
      const { sessionId } = (await send('Target.attachToTarget', { targetId: target, flatten: true })) as { sessionId: string }
      bridging = true
      strangers.delete(target)
      roots.set(sessionId, { target, heard: () => {}, early: [] })
      await bridge.add(pageOf(sessionId, target), { apart: true })
    },
    closeTarget: async (target) => void (await send('Target.closeTarget', { targetId: target })),
    close: async () => {
      bridge.close()
      socket.close()
      child.kill()
      await exited
      rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
    },
  }
}
