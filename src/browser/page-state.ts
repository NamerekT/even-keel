import type { Page } from 'playwright-core'
import type { Drive } from './drive.js'
import type { PageState } from './live.js'
import type { OwnerTabs } from './owner-tabs.js'
import type { Person } from './person.js'
import type { Places } from './pick.js'
import type { WallWatch } from './wall.js'

/** A title changed by a script, or an address changed without a load, is seen this late at most. */
const POLL_MS = 1_000

/** Tells what the tab is and who drives it for as long as it is watched (BTN-2221): at once and at every change. */
export async function watchState(page: Page, { drive, person, places, wall }: { drive: Drive; person: Person; places: Places; wall: WallWatch }, tabs: Pick<OwnerTabs, 'list' | 'onChange'>, tell: (state: PageState) => void): Promise<() => void> {
  const cdp = await page.context().newCDPSession(page)
  let over = false
  let loading = false
  let said = ''
  let at = { url: page.url(), title: '', back: false, forward: false }
  const say = () => {
    if (over) return
    const state: PageState = { ...at, label: person.label, loading, driver: drive.driver, waits: drive.waits, cursor: drive.cursor, selection: person.selection, failed: person.failed, ...(person.inexact !== null && { inexact: person.inexact }), ...(wall.now !== null && { wall: wall.now }), picker: person.picker, under: places.under, spots: places.spots, tabs: tabs.list() }
    const now = JSON.stringify(state)
    if (now === said) return
    said = now
    tell(state)
  }
  /** From the browser and not from the page: a page that stands still answers nothing. */
  const read = async () => {
    const before = at.url
    try {
      const { currentIndex, entries } = await cdp.send('Page.getNavigationHistory')
      const entry = entries[currentIndex]
      // A tab is born on a blank page: there is nothing to go back to.
      const first = currentIndex === 0 || (currentIndex === 1 && entries[0]?.url === 'about:blank')
      if (entry !== undefined) at = { url: entry.url, title: entry.title, back: !first, forward: currentIndex < entries.length - 1 }
    } catch {
      // The page is going: the end of the watch tells it.
    }
    // Another address may take a marked place away, or bring it back.
    if (at.url !== before) places.moved()
    // A captcha may come at any moment, by the page's own script.
    await wall.look()
    say()
  }
  await cdp.send('Page.enable')
  const { frameTree } = await cdp.send('Page.getFrameTree')
  const loads = (now: boolean) => ({ frameId }: { frameId: string }) => {
    if (frameId !== frameTree.frame.id) return
    loading = now
    void read()
  }
  cdp.on('Page.frameStartedLoading', loads(true))
  cdp.on('Page.frameStoppedLoading', loads(false))
  cdp.on('Page.frameNavigated', () => void read())
  cdp.on('Page.navigatedWithinDocument', () => void read())
  const ends = [drive.onChange(say), person.onChange(say), places.onChange(say), tabs.onChange(say)]
  const timer = setInterval(() => void read(), POLL_MS).unref()
  await read()
  return () => {
    over = true
    clearInterval(timer)
    for (const end of ends) end()
    void cdp.detach().catch(() => {})
  }
}
