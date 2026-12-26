/** The made-up downloads of `dev:fake`: `saved` — a few in every state, `savedMany` — pages of them, `savedAway` — the machine is gone. */
import { viewOf, type DownloadRow } from '../../../src/browser/download-list.js'
import { downloadWays } from './downloadList.js'

const MINUTE = 60_000
const NAMES = ['invoice-2026-12.pdf', 'a-very-long-name-of-an-export-of-all-the-orders-of-the-year-2026.csv', 'screenshot.png', 'price-list.xlsx', 'backup.zip']

function row(index: number, more: Partial<DownloadRow> = {}): DownloadRow {
  return {
    id: `d-${index}`,
    project: 'p',
    chat: 'c',
    name: NAMES[index % NAMES.length]!,
    site: 'shop.example.com',
    by: index % 3 === 0 ? 'person' : 'agent',
    at: Date.now() - index * index * 9 * MINUTE,
    size: 48_000 + index * 310_000,
    state: 'ready',
    ...more,
  }
}

function listed(mode: string): DownloadRow[] {
  if (mode === 'savedMany') return Array.from({ length: 47 }, (_, index) => row(index))
  if (mode === 'savedAway') return Array.from({ length: 4 }, (_, index) => row(index, { away: 'machine' }))
  if (mode !== 'saved') return []
  return [
    row(0, { name: 'all-orders.zip', state: 'coming', got: 31_000_000, size: 74_000_000 }),
    row(1),
    row(2, { state: 'broken', url: 'https://shop.example.com/export.png' }),
    row(3, { state: 'tooLarge', url: 'https://shop.example.com/video.mp4', name: 'video.mp4' }),
    row(4, { state: 'gone' }),
    row(5),
    row(6),
  ]
}

export function fakeDownloads(mode: string): void {
  let all = listed(mode)
  downloadWays.list = async (_session, ask) => viewOf(all, ask)
  downloadWays.act = async (_session, id, act) => {
    all = act === 'cancel' ? all.filter((each) => each.id !== id) : all.map((each) => (each.id === id ? { ...each, state: 'coming', got: each.size / 10 } : each))
  }
  downloadWays.url = () => 'data:text/plain,fake'
}
