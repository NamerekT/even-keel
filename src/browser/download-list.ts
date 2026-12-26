/** The downloads of a chat as the page lists them (BTN-2479, `docs/browser/files.md`); no `node:*`, the page takes it too. */

/** How many files the list under the button shows. */
export const RECENT = 5
/** The most one request of the window's page takes. */
export const MAX_ROWS = 100

export interface TabDownload {
  id: string
  project: string
  /** The task or the chat whose tab took it. */
  chat: string
  name: string
  /** The host it came from. */
  site: string
  by: 'agent' | 'person'
  at: number
  /** Bytes; 0 while the site has not told them. */
  size: number
  /** Bytes come so far, while it is coming. */
  got?: number
  state: 'coming' | 'ready' | 'broken' | 'tooLarge' | 'gone'
  /** Only of one that did not come: where to take it from again. */
  url?: string
}

export type DownloadAct = 'cancel' | 'retry'

export interface DownloadRow extends TabDownload {
  /** Why it cannot be taken now: its computer is not connected. */
  away?: 'machine' | 'app'
}

export interface DownloadsAsk {
  /** A part of the name or of the site. */
  q: string
  from: number
  count: number
}

export interface DownloadsView {
  recent: DownloadRow[]
  /** The rows from `from` on, newest first. */
  rows: DownloadRow[]
  from: number
  /** How many the search finds. */
  found: number
  total: number
  /** The share of the files on their way that has come, 0 to 100; `null` — none is coming. */
  coming: number | null
  /** The newest finished file: what the button marks as not seen yet. */
  news: { at: number; failed: boolean; by: 'agent' | 'person' } | null
}

const percentOf = (coming: readonly TabDownload[]): number | null => {
  if (coming.length === 0) return null
  const share = (each: TabDownload) => (each.size > 0 ? Math.min(1, (each.got ?? 0) / each.size) : 0)
  return Math.round((coming.reduce((sum, each) => sum + share(each), 0) / coming.length) * 100)
}

export function viewOf(all: readonly DownloadRow[], { q, from, count }: DownloadsAsk): DownloadsView {
  const list = all.toSorted((a, b) => b.at - a.at || b.id.localeCompare(a.id))
  const word = q.trim().toLowerCase()
  const found = word === '' ? list : list.filter((each) => `${each.name}\n${each.site}`.toLowerCase().includes(word))
  const start = Math.max(0, Math.min(from, found.length - 1))
  const done = list.find((each) => each.state !== 'coming' && each.state !== 'gone')
  return {
    recent: list.slice(0, RECENT),
    rows: found.slice(start, start + Math.max(0, Math.min(count, MAX_ROWS))),
    from: start,
    found: found.length,
    total: list.length,
    coming: percentOf(list.filter((each) => each.state === 'coming' && each.away === undefined)),
    news: done === undefined ? null : { at: done.at, failed: done.state !== 'ready', by: done.by },
  }
}
