/** The page files of a session's folder, for its tabs and for the person (`docs/browser/files.md`). */
import { realpath } from 'node:fs/promises'
import { relative, sep } from 'node:path'
import { fail } from '../notice/notice.js'
import { BrowserRefused } from './engine.js'
import { fileInside, NO_FOLDER } from './folder.js'
import { nameFor, ownerOf, shutKey, tabShowing, tabsOf } from './host-helpers.js'
import { SHOWN } from './host-open.js'
import { TABS_EACH, type BrowsersDeps, type Caller, type Engine, type Running } from './host-types.js'
import type { KeptTabs } from './kept-tabs.js'
import type { TabTarget } from './live.js'
import { isPageFile, type SessionFiles } from './session-files.js'
import type { Tab } from './tab.js'
import type { UnshownPage } from './unshown.js'

/** What of `Browsers` the page files need. */
export interface PagesHost {
  deps: BrowsersDeps
  engine: Engine
  kept: KeptTabs
  pages: SessionFiles
  /** No browser starts again. */
  stopped(): boolean
  /** Throws a notice where the machine has no browser to run. */
  installed(): void
  known(project: string): Promise<Running | undefined>
  browserOf(project: string): Promise<Running>
  inTurn<T>(caller: Caller, name: string, work: (owner: string) => Promise<T>): Promise<T>
  full(project: string, owner: string, tabs: ReadonlyMap<string, Tab>): boolean
  taken(project: string, owner: string, tabs: ReadonlyMap<string, Tab>): { has(name: string): boolean }
  openAt(caller: Caller, name: string, addressFor: (owner: string) => Promise<string>, by: string): Promise<string>
}

/** The address this machine serves a page file of the session's folder at. */
export async function fileAddress(host: PagesHost, caller: Caller, file: string): Promise<string> {
  const folder = host.deps.folder(caller)
  if (folder === undefined) throw new BrowserRefused(NO_FOLDER)
  const found = await fileInside(folder, file)
  if (found === 'outside') throw new BrowserRefused(`${file} is outside this session's folder, and only its files are opened`)
  if (found === 'gone') throw new BrowserRefused(`there is no file ${file}`)
  if (!isPageFile(found.path)) throw new BrowserRefused(`${file} is no page: the browser opens .html, .htm, .xhtml and .svg files`)
  return host.pages.addressOf(`${caller.project}/${ownerOf(caller)}`, found.path)
}

/** The name of the tab that waits to be opened again and showed `address`. */
function keptShowing(host: PagesHost, caller: Caller, address: string): string | undefined {
  return host.kept.of(caller.project, ownerOf(caller)).find(({ url }) => url === address)?.name
}

/** `Browsers.unshown`. */
export async function unshownPages(host: PagesHost, caller: Caller, files: readonly string[]): Promise<Array<UnshownPage & { address: string }>> {
  const folder = host.deps.folder(caller)
  if (host.stopped() || folder === undefined || host.engine.installed() === undefined) return []
  const root = await realpath(folder).catch(() => folder)
  const owner = ownerOf(caller)
  const tabs = (await host.known(caller.project))?.tabs.get(owner)
  const pages = new Map<string, UnshownPage & { address: string }>()
  for (const named of files) {
    const found = await fileInside(folder, named)
    if (typeof found === 'string' || !isPageFile(found.path)) continue
    const address = await host.pages.addressOf(`${caller.project}/${owner}`, found.path)
    if ((tabs !== undefined && tabShowing(tabs, address) !== undefined) || keptShowing(host, caller, address) !== undefined) continue
    pages.set(found.path, { path: found.path, file: relative(root, found.path).split(sep).join('/'), address })
  }
  return [...pages.values()]
}

/** `Browsers.show`. */
export async function showFile(host: PagesHost, { name: _, ...caller }: TabTarget, file: string): Promise<string> {
  host.installed()
  const path = await personPage(host, caller, file)
  try {
    return await host.inTurn(caller, SHOWN, async (owner) => {
      const address = await host.pages.addressOf(`${caller.project}/${owner}`, path)
      const tabs = tabsOf(await host.browserOf(caller.project), owner)
      const shown = tabShowing(tabs, address) ?? keptShowing(host, caller, address)
      if (shown === undefined && host.full(caller.project, owner, tabs)) throw fail('browser.tabsFull', { limit: TABS_EACH })
      const name = shown ?? nameFor(path, host.taken(caller.project, owner, tabs))
      await host.openAt(caller, name, async () => address, 'the person')
      return name
    })
  } catch (error) {
    throw error instanceof BrowserRefused ? fail('browser.notOpened', { file }, { detail: error.message }) : error
  }
}

/** `Browsers.personAddress`. */
export async function personAddress(host: PagesHost, caller: Caller, file: string): Promise<string> {
  const path = await personPage(host, caller, file)
  return host.pages.addressOf(`${caller.project}/${ownerOf(caller)}`, path)
}

/** The real path of a page file of the session's folder a person asks for; throws a notice. */
async function personPage(host: PagesHost, caller: Caller, file: string): Promise<string> {
  const folder = host.deps.folder(caller)
  if (folder === undefined) throw fail('browser.noFolder', {})
  const found = await fileInside(folder, file)
  if (found === 'outside') throw fail('browser.fileOutside', { file })
  if (found === 'gone') throw fail('browser.noFile', { file })
  if (!isPageFile(found.path)) throw fail('browser.notPage', { file })
  return found.path
}
