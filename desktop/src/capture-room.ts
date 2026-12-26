import { session, WebContentsView, type Session, type WebContents } from 'electron'
import type { CaptureRoom } from '../../src/browser/capture.js'
import type { CaptureSource } from '../../src/browser/capture-page.js'

/** A session of our own, in memory: no site's and not the hub's page's. */
const PARTITION = 'even-keel-capture'
/**
 * `getUserMedia` wants a secure context; the address is answered here and never asked of a network. The session of the
 * captured tab is asked for `display-capture` with it as the origin, which no site can have.
 */
export const CAPTURE_ADDRESS = 'https://capture.even-keel.invalid/'

let prepared: Session | undefined

function captureSession(): Session {
  if (prepared !== undefined) return prepared
  const made = session.fromPartition(PARTITION)
  made.protocol.handle('https', () => new Response('<!doctype html><title>Even Keel</title>', { headers: { 'content-type': 'text/html' } }))
  return (prepared = made)
}

/**
 * The hidden page of the captures of the app's tabs (`docs/browser/app.md`, "Seen elsewhere"); `sourceOf` — the view of
 * a tab by the target of its page, for the capture by the page `by`.
 */
export async function appCaptureRoom(sourceOf: (page: Parameters<CaptureRoom['sourceOf']>[0], by: WebContents) => Promise<CaptureSource>): Promise<CaptureRoom> {
  const view = new WebContentsView({ webPreferences: { session: captureSession(), sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } })
  const { webContents: contents } = view
  const close = async () => {
    if (!contents.isDestroyed()) contents.close()
  }
  try {
    await contents.loadURL(CAPTURE_ADDRESS)
    contents.debugger.attach('1.3')
  } catch (error) {
    await close()
    throw error
  }
  const way = contents.debugger
  return {
    cdp: {
      send: ((method: string, params?: object) => way.sendCommand(method, params)) as CaptureRoom['cdp']['send'],
      on: ((event: string, heard: (params: unknown) => void) => void way.on('message', (_event, method, params) => method === event && heard(params))) as unknown as CaptureRoom['cdp']['on'],
    },
    sourceOf: (page) => sourceOf(page, contents),
    // The view itself must be held, or it goes with the garbage.
    onClose: (gone) => void view.webContents.once('destroyed', gone).once('render-process-gone', gone),
    close,
  }
}
