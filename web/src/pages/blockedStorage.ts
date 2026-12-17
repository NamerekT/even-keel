import { NoticeError, type Notice } from '../../../src/notice/notice.js'
import type { BlockedStateDb, BlockedStateDbChange } from '../../../src/storage/move-model.js'

/**
 * `/api/storage` of a page blocked on its state database's Postgres (BTN-2163): the form's fields, and a fix that wakes
 * the start's retry. `null` — the reason is no Postgres the form can fix.
 */
export interface BlockedStorageApi {
  view(): Promise<BlockedStateDb | null>
  change(body: BlockedStateDbChange): Promise<void>
}

const realApi: BlockedStorageApi = {
  view: async () => {
    const response = await fetch('/api/storage', { cache: 'no-store' })
    return response.ok ? ((await response.json()) as BlockedStateDb) : null
  },
  change: async (body) => {
    const response = await fetch('/api/storage', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    if (response.ok) return
    const answer = (await response.json().catch(() => null)) as { error?: string; notice?: Notice } | null
    if (answer?.notice !== undefined) throw new NoticeError(answer.notice)
    throw new Error(answer?.error ?? `/api/storage answered ${response.status}`)
  },
}

/** `dev:fake`'s `?blocked=server` and `?blocked=serverBack`: a refused password, with the way back to the folder or without it. */
const fakeApi: BlockedStorageApi = {
  view: async () => {
    const kind = new URLSearchParams(location.search).get('blocked')
    if (kind !== 'server' && kind !== 'serverBack') return null
    return { fields: { host: 'db.example.com', port: 5432, name: 'even_keel', user: 'even_keel', passwordSet: true }, back: kind === 'serverBack' }
  },
  change: () => new Promise((resolve) => setTimeout(resolve, 600)),
}

export const blockedStorage: BlockedStorageApi = import.meta.env.MODE === 'fake' ? fakeApi : realApi
