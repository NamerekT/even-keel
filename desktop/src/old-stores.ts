import { existsSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { session, WebContentsView, type Cookie, type Session, type WebContents } from 'electron'
import { broughtCookies, originsOf } from './tab-rules.js'

/** A store with this file in it has given its sign-ins away. */
const BROUGHT = 'brought'
/** Pages at once that read or write the storage of a site. */
const AT_ONCE = 6
const PAGE_MS = 3_000

/** Before BTN-2473 the tabs of the sessions had a store for each machine of the project, beside the person's own. */
export const isOldStore = (name: string, store: string): boolean => name.toLowerCase().startsWith(`${store}--`.toLowerCase())

/** The stores given away in an earlier run: in that one their files were held. */
export function dropBrought(partitions: string): void {
  try {
    for (const name of readdirSync(partitions)) if (existsSync(join(partitions, name, BROUGHT))) rmSync(join(partitions, name), { recursive: true, force: true, maxRetries: 3 })
  } catch {
    // It goes at another start.
  }
}

/** Brings the sign-ins of the old stores into the project's one: of the sites that have none there. */
export async function bringOld(to: Session, stores: readonly string[], partitions: string): Promise<void> {
  for (const store of stores) {
    if (existsSync(join(partitions, store, BROUGHT))) continue
    const from = session.fromPartition(`persist:${store}`)
    const cookies = broughtCookies(await to.cookies.get({}), await from.cookies.get({}))
    for (const cookie of cookies) await to.cookies.set({ ...cookie, url: urlOf(cookie), ...(cookie.hostOnly === true && { domain: undefined }) }).catch(() => {})
    const origins = originsOf(cookies)
    await Promise.all(Array.from({ length: Math.min(AT_ONCE, origins.length) }, async () => {
      for (let origin = origins.pop(); origin !== undefined; origin = origins.pop()) await bringStorage(from, to, origin).catch(() => {})
    }))
    await to.cookies.flushStore()
    to.flushStorageData()
    writeFileSync(join(partitions, store, BROUGHT), '')
  }
}

const urlOf = ({ domain = '', path = '/', secure }: Cookie): string => `http${secure === true ? 's' : ''}://${domain.replace(/^\./, '')}${path}`

async function bringStorage(from: Session, to: Session, origin: string): Promise<void> {
  const kept = await onSite(from, origin, (site) => site.executeJavaScript('JSON.stringify({ ...localStorage })') as Promise<string>)
  if (kept === '{}') return
  await onSite(to, origin, (site) => site.executeJavaScript(`if (localStorage.length === 0) for (const [name, value] of Object.entries(${kept})) localStorage.setItem(name, value)`))
}

/** A blank page at the site's address: nothing is asked of the site itself. */
async function onSite<T>(of: Session, origin: string, work: (site: WebContents) => Promise<T>): Promise<T> {
  const { webContents: site } = new WebContentsView({ webPreferences: { session: of, sandbox: true, contextIsolation: true, nodeIntegration: false } })
  let timer: NodeJS.Timeout | undefined
  try {
    // A page that has loaded nothing has no process for the debugger.
    await site.loadURL('about:blank')
    const { debugger: way } = site
    way.attach('1.3')
    way.on('message', (_event, method: string, { requestId }: { requestId: string }) => {
      if (method === 'Fetch.requestPaused') void way.sendCommand('Fetch.fulfillRequest', { requestId, responseCode: 200, responseHeaders: [{ name: 'content-type', value: 'text/html' }], body: '' }).catch(() => {})
    })
    await way.sendCommand('Network.enable')
    await way.sendCommand('Network.setBypassServiceWorker', { bypass: true })
    await way.sendCommand('Fetch.enable', { patterns: [{ urlPattern: '*' }] })
    const late = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error('the page did not come')), PAGE_MS)))
    return await Promise.race([site.loadURL(`${origin}/`).then(() => work(site)), late])
  } finally {
    clearTimeout(timer)
    if (!site.isDestroyed()) site.close()
  }
}
