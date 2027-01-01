/** The person's downloads of the desktop app, as the page hears of them (`docs/desktop/tabs.md`). */
import { useEffect, useRef, useSyncExternalStore } from 'react'
import { t } from '../i18n/index.js'
import { appThat } from './app.js'
import type { AppDownloadNews, AppDownloads, AppDownloadsState } from './bridge.js'

/** `null` — a browser, or an app older than that. */
export const appDownloads = (): AppDownloads | null => appThat('downloads', window.evenKeelApp)?.downloads ?? null

/** Starts the system's drag of a file of this computer; `null` — a browser, or an app that cannot. */
export function appFileDrag(): ((id: string) => void) | null {
  const downloads = appThat('fileDrag', window.evenKeelApp)?.downloads
  return downloads?.drag === undefined ? null : (id) => downloads.drag!(id)
}

let heard: AppDownloads | null = null
let state: AppDownloadsState | null = null
const hearers = new Set<() => void>()
const newsHearers = new Set<(news: AppDownloadNews) => void>()

function listen(): void {
  const downloads = appDownloads()
  // The app has no way to stop listening: once for the page.
  if (downloads === null || heard === downloads) return
  heard = downloads
  state = null
  downloads.onState((now) => {
    state = now
    for (const each of [...hearers]) each()
  })
  downloads.onNews((news) => {
    for (const each of [...newsHearers]) each(news)
  })
}

function hear(changed: () => void): () => void {
  listen()
  hearers.add(changed)
  return () => void hearers.delete(changed)
}

/** `null` — no app, or it has not told yet. */
export const useAppDownloads = (): AppDownloadsState | null => useSyncExternalStore(hear, () => (appDownloads() === null ? null : state))

export function useDownloadNews(listener: (news: AppDownloadNews) => void): void {
  const last = useRef(listener)
  last.current = listener
  useEffect(() => {
    listen()
    const own = (news: AppDownloadNews) => last.current(news)
    newsHearers.add(own)
    return () => void newsHearers.delete(own)
  }, [])
}

/** What the page calls the folder: the system's own by its name, another by the last of its path. */
export const folderName = ({ folder, system }: Pick<AppDownloadsState, 'folder' | 'system'>): string =>
  system ? t.session.chat.live.downloads.systemFolder : (folder.split(/[\\/]/).filter(Boolean).at(-1) ?? folder)
