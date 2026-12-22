/** A press this recent counts as under way: its request may not have reached the service yet. */
export const FRESH_MS = 3_000
/** The service does not say whether a file is under way: the browser's connections may all be taken by downloads. */
const ASK_MS = 5_000

interface Started {
  id: string
  at: number
}

export interface DownloadDeps {
  now(): number
  id(): string
  store: Pick<Storage, 'getItem' | 'setItem'>
  /** Whether the service still sends the download of this id. */
  running(id: string): Promise<boolean>
}

const keyOf = (url: string) => `download:${url}`

/**
 * The page's native downloads, one of a file at a time (EKR-237): over HTTP/1.1 ten presses on one link took all six of
 * the browser's connections, and no chat opened. A browser never tells the page how a native download ends, so each has
 * an id in its address and the service is asked. The ids outlive a reload of the page, as the downloads do.
 */
export function downloads({ now, id, store, running }: DownloadDeps) {
  const begin = (url: string): string => {
    const started: Started = { id: id(), at: now() }
    try {
      store.setItem(keyOf(url), JSON.stringify(started))
    } catch {
      // A full or forbidden store: the next press downloads again.
    }
    return `${url}?${new URLSearchParams({ download: started.id })}`
  }
  const last = (url: string): Started | null => {
    try {
      return JSON.parse(store.getItem(keyOf(url)) ?? 'null') as Started | null
    } catch {
      return null
    }
  }
  return {
    /** The address of the file's first download, or `null` — it was pressed before: `again` tells what to do. */
    first: (url: string): string | null => (last(url) === null ? begin(url) : null),
    /** The address to download the file by once more, or `null` — it is under way. */
    async again(url: string): Promise<string | null> {
      const before = last(url)
      if (before !== null && (now() - before.at < FRESH_MS || (await running(before.id)))) return null
      return begin(url)
    },
  }
}

async function askRunning(id: string): Promise<boolean> {
  try {
    const response = await fetch(`/api/downloads/${id}`, { cache: 'no-store', signal: AbortSignal.timeout(ASK_MS) })
    return response.ok && ((await response.json()) as { running: boolean }).running
  } catch (error) {
    return error instanceof DOMException
  }
}

export const pageDownloads = downloads({
  now: () => Date.now(),
  id: () => Math.random().toString(36).slice(2) + Date.now().toString(36),
  store: { getItem: (key) => sessionStorage.getItem(key), setItem: (key, value) => sessionStorage.setItem(key, value) },
  running: askRunning,
})
