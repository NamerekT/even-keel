/**
 * `?app=` of `dev:fake` — the desktop app that saves the person's downloads: `here` (files of this computer), `ask` (the
 * folder not asked of yet), `missing` (the chosen folder is gone); `toast`, `toastAsk`, `failed` and `missing` also say
 * a news of a file of the page.
 */
import { fakeAppDownloads } from '../desktop/downloads.fixture.js'

const NEWS = new Set(['toast', 'toastAsk', 'failed', 'missing'])

export function fakeDesktopDownloads(search: string): void {
  const mode = new URLSearchParams(search).get('app')
  if (mode === null) return
  const app = fakeAppDownloads({
    here: ['d-1', 'd-6'],
    ask: mode === 'ask' || mode === 'toastAsk',
    ...(mode === 'missing' && { folder: 'D:\\work\\inbox', system: false, missing: true }),
  })
  if (!NEWS.has(mode)) return
  // Once the page listens.
  setTimeout(() => app.say({ id: 'page:1', name: 'shift-report.csv', from: 'page', what: mode === 'failed' ? 'failed' : 'saved', missing: mode === 'missing' }), 1_000)
}
