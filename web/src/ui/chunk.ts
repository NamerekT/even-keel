/** A part of the page in a file of its own, fetched ahead or on its first use. */
export interface Chunk<T> {
  /** Fetches it once; a failed fetch is forgotten, so the next call tries again. */
  load: () => Promise<T>
  /** What was fetched, readable in a render: `React.lazy` waits for its promise even when the module is in (BTN-2226). */
  ready: () => T | null
}

export function chunkOf<T>(fetch: () => Promise<T>): Chunk<T> {
  let loading: Promise<T> | null = null
  let loaded: T | null = null
  return {
    load: () =>
      (loading ??= fetch().then(
        (part) => (loaded = part),
        (reason: unknown) => {
          loading = null
          throw reason
        },
      )),
    ready: () => loaded,
  }
}
