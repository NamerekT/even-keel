import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { session, WebContentsView, type DownloadItem, type WebContents, type WebContentsViewConstructorOptions } from 'electron'
import { chromium, type BrowserContext, type Page } from 'playwright-core'
import { BrowserBridge } from '../../src/browser/bridge.js'
import { VIEWPORT } from '../../src/browser/launch.js'
import type { AgentPlace } from './agent-tabs.js'
import { bridgedPage } from './bridged-page.js'
import { park } from './parked.js'
import type { SiteTab } from './site-tab.js'

/** What of the app a page of nobody's sight has: no sign-ins, no files. */
const SCRATCH = 'even-keel-scratch'

/** The pages of the app as one browser of the session's code: those of one project on one machine. */
export interface AgentBrowser {
  place: AgentPlace
  bridge: BrowserBridge
  /** Where the code looks for a file of a page, by the name of its download. */
  downloads: string
  items: Map<string, DownloadItem>
}

export interface AgentPagesDeps {
  /** The name of a site's browser. */
  agent(): string
  /** The pages of the project may load: `localhost` leads to their machine. */
  ready(project: string): Promise<unknown>
  /** A tab for the session's code, not in sight. */
  make(browser: AgentBrowser): SiteTab
}

/** Makes a browser of `BrowserBridge` out of the app's tabs. */
export async function agentContext(deps: AgentPagesDeps, place: AgentPlace, downloads: string): Promise<{ context: BrowserContext; pages: AgentBrowser }> {
  await deps.ready(place.project)
  const items = new Map<string, DownloadItem>()
  const bridge: BrowserBridge = new BrowserBridge({
    product: `Chrome/${process.versions.chrome}`,
    userAgent: deps.agent(),
    create: async (scratch) => {
      if (scratch) return addScratch(bridge)
      const tab = deps.make(pages)
      await begin(tab.contents)
      return addTab(bridge, tab)
    },
    cancelDownload: (guid) => items.get(guid)?.cancel(),
  })
  const pages: AgentBrowser = { place, bridge, downloads, items }
  const browser = await chromium.connectOverCDP(bridge, { noDefaults: true, isLocal: true, artifactsDir: downloads })
  return { context: browser.contexts()[0]!, pages }
}

/** A page that has loaded nothing has no process, and the debugger waits for one without an end. */
export const begin = (contents: WebContents): Promise<void> => contents.loadURL('about:blank').catch(() => {})

/**
 * Gives the tab to the session's code, before the first request of its page; `opener` — the tab that opened it.
 * `apart` — it is taken back from the person, and is no window of any page to the code (`BrowserBridge.add`).
 */
export async function addTab(bridge: BrowserBridge, { agent, contents }: SiteTab, opener?: SiteTab, apart = false): Promise<string> {
  const by = opener?.agent.target
  const target = await bridge.add(agent.page, { apart, ...(by !== undefined && { opener: by }) })
  agent.target = target
  // It has closed before it was known.
  if (contents.isDestroyed()) bridge.gone(target)
  return target
}

/** A page of a context of its own, where the sheets of a movement are drawn (`src/browser/sheet.ts`). */
async function addScratch(bridge: BrowserBridge): Promise<string> {
  const options: WebContentsViewConstructorOptions = { webPreferences: { session: session.fromPartition(SCRATCH), sandbox: true, contextIsolation: true, nodeIntegration: false, disableDialogs: true } }
  const view = new WebContentsView(options)
  const parked = park(view, VIEWPORT)
  const { webContents } = view
  let target = ''
  webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  webContents.once('destroyed', () => {
    parked.end()
    bridge.gone(target)
  })
  await begin(webContents)
  target = await bridge.add(bridgedPage(webContents, { close: () => webContents.isDestroyed() || webContents.close() }), { scratch: true })
  return target
}

/** The target of a page of the library, as `AgentSide.target`. */
export async function targetOf(page: Page): Promise<string> {
  const cdp = await page.context().newCDPSession(page)
  try {
    return (await cdp.send('Target.getTargetInfo')).targetInfo.targetId
  } finally {
    void cdp.detach().catch(() => {})
  }
}

/** Leads a file of a page to where the session's code looks for it, as a browser of its own would. */
export function carryDownload({ bridge, downloads, items }: AgentBrowser, target: string, item: DownloadItem): void {
  const guid = randomUUID()
  item.setSavePath(join(downloads, guid))
  items.set(guid, item)
  bridge.download('downloadWillBegin', { frameId: target, guid, url: item.getURL(), suggestedFilename: item.getFilename() })
  const tell = (state: 'inProgress' | 'completed' | 'canceled') => bridge.download('downloadProgress', { guid, totalBytes: item.getTotalBytes(), receivedBytes: item.getReceivedBytes(), state })
  item.on('updated', (_event, state) => {
    // Nobody is there to resume it.
    if (state === 'interrupted') return item.cancel()
    tell('inProgress')
  })
  item.once('done', (_event, state) => {
    items.delete(guid)
    tell(state === 'completed' ? 'completed' : 'canceled')
  })
}
