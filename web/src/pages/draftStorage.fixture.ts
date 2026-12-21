/** The draft stores of the browser's IndexedDB in memory, as far as `chatDraft.ts` uses them. */
export class FakeDraftDatabase {
  readonly stores: Record<string, Map<string, Record<string, unknown>>> = { taskDrafts: new Map(), chatDrafts: new Map() }
  /** What fails: opening the database, a read, or a write at its commit, as a full disk does. */
  failing: 'open' | 'read' | 'write' | null = null
  /** The key of the one record that cannot be written, as one too big for what is left of the disk. */
  refused: string | null = null
  /** Writes never end, as those a reload cuts off. */
  cutOff = false

  get drafts() {
    return this.stores.taskDrafts!
  }

  /** What `indexedDB` is stubbed with. */
  factory = {
    open: () => {
      const request: Handlers = {}
      queueMicrotask(() => {
        if (this.failing === 'open') {
          request.error = new Error('no database')
          request.onerror?.()
        } else {
          request.result = { transaction: (store: string, mode: string) => this.transaction(store, mode), close() {} }
          request.onsuccess?.()
        }
      })
      return request
    },
  }

  private transaction(name: string, mode: string) {
    const rows = this.stores[name]!
    const keyPath = name === 'taskDrafts' ? 'key' : 'sessionId'
    const transaction: Handlers = {}
    const run = (work: () => unknown, key?: string) => {
      const request: Handlers = {}
      const failed = this.failing === (mode === 'readonly' ? 'read' : 'write') || (key !== undefined && key === this.refused)
      const cut = mode === 'readwrite' && this.cutOff
      queueMicrotask(() => {
        if (cut) return
        if (failed && mode === 'readonly') {
          request.error = new Error('cannot read')
          request.onerror?.()
        } else {
          if (!failed) request.result = work()
          request.onsuccess?.()
        }
        if (failed) {
          transaction.error = new Error('aborted')
          transaction.onabort?.()
        } else transaction.oncomplete?.()
      })
      return request
    }
    return Object.assign(transaction, {
      commit() {},
      objectStore: () => ({
        get: (key: string) => run(() => rows.get(key)),
        getAll: () => run(() => [...rows.values()]),
        put: (row: Record<string, unknown>) => run(() => void rows.set(String(row[keyPath]), row), String(row[keyPath])),
        delete: (key: string) => run(() => void rows.delete(key)),
      }),
    })
  }
}

interface Handlers {
  result?: unknown
  error?: Error
  onsuccess?: () => void
  onerror?: () => void
  oncomplete?: () => void
  onabort?: () => void
}
