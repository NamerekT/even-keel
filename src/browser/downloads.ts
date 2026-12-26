import { constants } from 'node:fs'
import { copyFile, mkdir, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { BrowserContext } from 'playwright-core'
import { freeName, inboxName } from '../sessions/inbox.js'
import { isInside } from './folder.js'

/** Where a session finds what its pages gave, from its folder. */
export const DOWNLOADS = ['.temp', 'downloads'] as const

/** The names Windows keeps for devices, whatever the extension. */
const DEVICE = /^(?:con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³])(?=\.|$)/i
/** Characters that turn the text around or are not seen: `gpj.exe` read as `exe.jpg`. */
const UNSEEN = /[\u007f-\u009f\u00ad\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g

/** A name a page gave, safe to save under on every system. */
export function savedName(name: string): string {
  const clean = inboxName(name.replace(UNSEEN, ''))
  return DEVICE.test(clean) ? `_${clean}` : clean
}

/** Copies a downloaded file into the session's folder under a free name, over nothing; its name there. */
export async function saveDownload(folder: string, from: string, wanted: string): Promise<{ name: string; path: string; size: number }> {
  const root = await realpath(folder)
  let dir = root
  for (const part of DOWNLOADS) {
    dir = join(dir, part)
    await mkdir(dir).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'EEXIST') throw error
    })
    // A link out of the folder is found before anything is made behind it.
    if (!isInside(root, await realpath(dir))) throw new Error(`${dir} leads out of the session's folder`)
  }
  await writeFile(join(dir, '.gitignore'), '*\n', { flag: 'wx' }).catch(() => {})
  const taken = new Set<string>()
  for (;;) {
    const name = freeName(savedName(wanted), (each) => taken.has(each))
    const path = join(dir, name)
    try {
      await copyFile(from, path, constants.COPYFILE_EXCL)
      return { name, path, size: (await stat(path)).size }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
        await rm(path, { force: true }).catch(() => {})
        throw error
      }
      taken.add(name)
    }
  }
}

export interface DownloadWatch {
  /** Whether the download of this address was stopped for its size. */
  tooLarge(url: string): boolean
  /** How much of the download of this address has come; `undefined` — none is on its way. */
  progress(url: string): { got: number; size: number } | undefined
}

/**
 * Stops a download that grows over `limit` and keeps how much of each has come: the library tells neither and has no ceiling. The folder is
 * the library's own, since the last word on it wins.
 */
export async function watchDownloads(context: BrowserContext, dir: string, limit: number): Promise<DownloadWatch> {
  const stopped = new Set<string>()
  const urls = new Map<string, string>()
  const coming = new Map<string, { got: number; size: number }>()
  const cdp = await context.browser()!.newBrowserCDPSession()
  cdp.on('Browser.downloadWillBegin', ({ guid, url }) => urls.set(guid, url))
  cdp.on('Browser.downloadProgress', ({ guid, receivedBytes, totalBytes, state }) => {
    const url = urls.get(guid)
    if (url !== undefined) {
      if (state === 'inProgress') coming.set(url, { got: receivedBytes, size: totalBytes })
      else coming.delete(url)
    }
    if (state === 'inProgress' && Math.max(receivedBytes, totalBytes) > limit) {
      if (url !== undefined) stopped.add(url)
      void cdp.send('Browser.cancelDownload', { guid }).catch(() => {})
    } else if (state === 'completed' && url !== undefined) stopped.delete(url)
    if (state !== 'inProgress') urls.delete(guid)
  })
  await cdp.send('Browser.setDownloadBehavior', { behavior: 'allowAndName', downloadPath: dir, eventsEnabled: true })
  return { tooLarge: (url) => stopped.has(url), progress: (url) => coming.get(url) }
}
