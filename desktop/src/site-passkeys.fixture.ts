// The app `site-passkeys.test.ts` runs in the real Electron: the tabs of sites with no hub around them. Its arguments are
// the test site's port and the file for what the pages said.
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { duplexPair } from 'node:stream'
import { app, webContents, type WebContents, type WebFrameMain } from 'electron'
import { serveLocal } from '../../src/browser/local-door.js'
import { SiteTabs } from './site-tabs.js'
import { textsOf } from './texts.js'

const [port, said] = process.argv.slice(-2) as [string, string]
const PROJECT = 'project'
app.setPath('userData', join(dirname(said), 'profile'))
app.commandLine.appendSwitch('host-resolver-rules', 'MAP plain.test 127.0.0.1')

/** Asks nothing of a frame that says it can: that would open the system's window on the computer of who runs the test. */
const QUIET = `(async () => {
  const can = { available: await PublicKeyCredential.isConditionalMediationAvailable(), capability: (await PublicKeyCredential.getClientCapabilities()).conditionalGet }
  if (can.available) return can
  const stop = new AbortController()
  const asked = navigator.credentials.get({ mediation: 'conditional', publicKey: { challenge: new Uint8Array(16) }, signal: stop.signal }).then(() => 'given', (error) => error.name)
  const first = await Promise.race([asked, new Promise((done) => setTimeout(done, 300, 'waits'))])
  stop.abort()
  return { ...can, first, aborted: await asked }
})()`

/** The answers alone: with the setting off a quiet request would open the system's window. */
const SAYS = `(async () => ({ available: await PublicKeyCredential.isConditionalMediationAvailable(), capability: (await PublicKeyCredential.getClientCapabilities()).conditionalGet }))()`

/** A page's usual way: the quiet request at load, stopped by the press of the button. */
const BUTTON = `(async () => {
  const user = { id: new Uint8Array([1]), name: 'john', displayName: 'John Doe' }
  const made = await navigator.credentials.create({ publicKey: { challenge: new Uint8Array(16), rp: { name: 'Test' }, user, pubKeyCredParams: [{ type: 'public-key', alg: -7 }], authenticatorSelection: { residentKey: 'required' } } })
  const stop = new AbortController()
  const quiet = navigator.credentials.get({ mediation: 'conditional', publicKey: { challenge: new Uint8Array(16) }, signal: stop.signal }).catch((error) => error)
  const first = await Promise.race([quiet.then(() => 'given'), new Promise((done) => setTimeout(done, 300, 'waits'))])
  stop.abort('the button')
  // The passkey is named: Electron has no choice among those of such an authenticator.
  const given = await navigator.credentials.get({ publicKey: { challenge: new Uint8Array(16), allowCredentials: [{ type: 'public-key', id: made.rawId }] } })
  return { first, reason: await quiet, same: given.id === made.id, password: await navigator.credentials.get({ password: true }).catch((error) => error.name) }
})()`

const run = (frame: WebFrameMain, code: string): Promise<unknown> => frame.executeJavaScript(code, true).catch((error: unknown) => String(error))

async function until<T>(find: () => T | undefined): Promise<T> {
  for (;;) {
    const found = find()
    if (found !== undefined) return found
    await new Promise((done) => setTimeout(done, 20))
  }
}

const loaded = async (contents: WebContents) => {
  await until(() => (contents.getURL() === '' || contents.isLoading() ? undefined : true))
  return contents
}

async function look(): Promise<Record<string, unknown>> {
  let held = false
  const tabs = new SiteTabs({
    holdPasskeys: () => held,
    hub: () => null,
    texts: () => textsOf('en'),
    agent: () => app.userAgentFallback,
    stageOf: () => null,
    permissions: join(app.getPath('userData'), 'permissions.json'),
    // This computer is the machine too.
    tunnel: async () => {
      const [here, there] = duplexPair()
      serveLocal(there, { placeOf: async () => 'free' })
      return here
    },
    listed: () => {},
  })
  const context = await tabs.context({ machine: 'machine', project: PROJECT }, app.getPath('userData'))
  const known = new Set<WebContents>()
  const next = async () => {
    const contents = await until(() => webContents.getAllWebContents().find((each) => !known.has(each)))
    known.add(contents)
    return contents
  }
  const open = async (url: string) => {
    const made = context.newPage()
    const contents = await next()
    await (await made).goto(url)
    return contents
  }

  const plain = await open(`http://plain.test:${port}/`)
  const insecure = await run(plain.mainFrame, `[location.host.split(':')[0], isSecureContext, typeof PublicKeyCredential, typeof navigator.credentials].join()`)

  const top = await open(`http://localhost:${port}/`)
  const framesOf = () => new Map(top.mainFrame.framesInSubtree.map((frame) => [frame.name, frame]))
  const says = async () => [await run(top.mainFrame, SAYS), await run(framesOf().get('other')!, SAYS)]
  /** The setting changed under an open page, and the page loaded anew. */
  const hold = async (on: boolean) => {
    held = on
    tabs.passkeys()
    await new Promise<void>((done) => {
      top.once('did-finish-load', () => done())
      top.reload()
    })
  }
  const before = await says()
  await hold(true)
  const frames = framesOf()
  const quiet: Record<string, unknown> = { top: await run(top.mainFrame, QUIET) }
  for (const name of ['same', 'other', 'inner']) quiet[name] = await run(frames.get(name)!, QUIET)

  void run(top.mainFrame, `void window.open('/', 'popup', 'width=400,height=400')`)
  const popup = await loaded(await next())
  quiet.popup = await run(popup.mainFrame, QUIET)
  quiet.popupFrame = await run(popup.mainFrame.framesInSubtree.find(({ name }) => name === 'other')!, QUIET)

  // An authenticator of the browser's own: the system's window is not opened.
  // A page without the focus is refused.
  await top.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true })
  await top.debugger.sendCommand('WebAuthn.enable')
  await top.debugger.sendCommand('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } })
  const button = await run(top.mainFrame, BUTTON)

  const made = context.newPage()
  const agent = await next()
  agent.session.protocol.handle('https', () => new Response('<p>site</p>', { headers: { 'content-type': 'text/html' } }))
  const driven = await made
  await driven.goto('https://site.test/')
  quiet.agent = await driven.evaluate(QUIET)
  await hold(false)
  const after = await says()
  return { insecure, quiet, button, before, after }
}

void app.whenReady().then(async () => {
  const result = await look().catch((error: unknown) => ({ failed: error instanceof Error ? error.stack : String(error) }))
  writeFileSync(said, JSON.stringify(result))
  app.exit(0)
})
