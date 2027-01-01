/** A made-up desktop app that can `downloads`, drag their files and `passkeys`, for the tests and `dev:fake`. */
import type { AppAbility, AppDownloadNews, AppDownloads, AppDownloadsState } from './bridge.js'

export function fakeAppDownloads(given: Partial<AppDownloadsState> = {}, can: readonly AppAbility[] = ['downloads', 'fileDrag', 'passkeys']) {
  let state: AppDownloadsState = { folder: 'C:\\Users\\JohnDoe\\Downloads', system: true, missing: false, ask: false, here: [], ...given }
  const calls: string[] = []
  const hearers: ((state: AppDownloadsState) => void)[] = []
  const newsHearers: ((news: AppDownloadNews) => void)[] = []
  /** The files that are not there to be shown. */
  const lost = new Set<string>()
  const change = (next: Partial<AppDownloadsState>) => {
    state = { ...state, ...next }
    for (const each of hearers) each(state)
  }
  const downloads: AppDownloads = {
    onState: (listener) => {
      hearers.push(listener)
      listener(state)
    },
    onNews: (listener) => void newsHearers.push(listener),
    choose: () => void calls.push('choose'),
    stay: () => void calls.push('stay'),
    show: async (id) => {
      calls.push(`show ${id}`)
      return !lost.has(id)
    },
    drag: (id) => void calls.push(`drag ${id}`),
  }
  let held = false
  const passkeys = { held: async () => held, hold: async (on: boolean) => (held = on) }
  window.evenKeelApp = { version: 'fake', can, device: { endpoint: '', id: '' }, notify() {}, clear() {}, onAnswer() {}, downloads, passkeys }
  return { calls, lost, change, say: (news: AppDownloadNews) => newsHearers.forEach((each) => each(news)) }
}
