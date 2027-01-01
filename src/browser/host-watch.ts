import { writeFileSync } from 'node:fs'
import { fail } from '../notice/notice.js'
import { ownerOf } from './host-helpers.js'
import type { BrowsersDeps, Caller, Running } from './host-types.js'
import type { PageState, TabChannel, TabFrame, TabInput, TabSink } from './live.js'
import type { Cast, MirrorBatch } from './mirror-shape.js'
import { watchState } from './page-state.js'
import type { Tab } from './tab.js'
import { watchPage } from './watch.js'

/** What of `Browsers` a watched tab needs. */
export interface WatchHost {
  deps: BrowsersDeps
  known(project: string): Promise<Running | undefined>
  now(): number
  say(caller: Caller, name: string, event: string): void
  paint(project: string, browser: Running, tab: Tab, dark: boolean): Promise<void>
}

/** `Browsers.watch`. */
export async function watchTabOf(host: WatchHost, caller: Caller, name: string, sink: TabSink, cast?: Cast): Promise<TabChannel> {
  const browser = await host.known(caller.project)
  const tabs = browser?.tabs.get(ownerOf(caller))
  const tab = tabs?.get(name)
  if (browser === undefined || tabs === undefined || tab === undefined || tab.closed) throw fail('browser.noTab', { name })
  tab.watchers++
  tab.channels++
  const viewer = Symbol()
  let left = false
  const ends: Array<() => void> = []
  const leave = () => {
    if (left) return
    left = true
    for (const end of ends) end()
    tab.watchers--
    tab.channels--
    // With another at the tab still: a button this one held would keep it from the agent for good.
    tab.drive.left()
    tab.places.left(viewer)
    tab.usedAt = host.now()
  }
  const shown = (event: string) => host.say(caller, name, event)
  const frame = (next: TabFrame) => {
    tab.places.moved()
    return sink.frame(next)
  }
  const mirror = (batch: MirrorBatch | null) => {
    tab.places.moved()
    return sink.mirror?.(batch) ?? Promise.resolve()
  }
  const { resize, sizeOf } = host.deps
  /** Told with what the tab is: it makes sound (BTN-2481). */
  let audible = false
  let state: PageState | undefined
  const page = (next: PageState) => {
    state = next
    sink.page(audible ? { ...next, audible } : next)
  }
  const before = async (input: TabInput) => {
    tab.places.take(input, viewer)
    if (input.kind === 'size' && resize?.(tab, input) === false) return true
    return tab.person.does(input)
  }
  try {
    const paint = (dark: boolean) => host.paint(caller.project, browser, tab, dark)
    const verify = { log: (line: string) => shown(browser.hidden.scrub(line)), exact: (address: string, exact: boolean) => tab.person.mirrored(address, exact) }
    const sound = sink.sound && ((packets: Uint8Array) => sink.sound!(packets))
    const channel = await watchPage(tab.page, name, { frame, mirror, video: (piece) => sink.video?.(piece) ?? Promise.resolve(), ...(sound && { sound }), ended: (why) => sink.ended(why) }, leave, before, { verify, hidden: browser.hidden, shown, sized: resize !== undefined, sizeOf: () => sizeOf?.(tab), paint, ...(browser.capture !== undefined && { capture: browser.capture }), ...(cast !== undefined && { cast }) })
    if (!left) {
      ends.push(tab.files.onChange(() => sink.files(tab.files.state())))
      ends.push(tab.onResized(() => channel.resized()))
      ends.push(
        tab.places.onPicked((picked, jpeg, why) => {
          if (why !== undefined) shown(`a place was not picked: ${why}`)
          sink.place(picked, jpeg)
        }),
      )
      sink.files(tab.files.state())
      const end = await watchState(tab.page, tab, tabs, page)
      if (left) end()
      else ends.push(end)
      // A tab of the desktop app is not heard from here: its view has no such tell.
      if (!left && sink.sound !== undefined && browser.capture !== undefined && host.deps.context === undefined) {
        ends.push(
          browser.capture.listen(tab.page, (now) => {
            if (now === audible) return
            audible = now
            if (state !== undefined) page(state)
          }),
        )
      }
    }
    return {
      input: (batch) => {
        tab.person.came(batch)
        channel.input(batch)
      },
      upload: ({ ask, name: file, size }, body) => tab.files.upload(ask, file, size, body),
      choose: async (ask, ids, at) => {
        tab.drive.took()
        if (at === undefined) return tab.files.choose(ask, ids)
        const paths = tab.files.dropped(ask, ids)
        tab.person.dropped(paths.length)
        await channel.drop(at, paths)
      },
      cast: (next) => channel.cast(next),
      key: () => channel.key(),
      asset: (url) => channel.asset(url),
      close: () => channel.close(),
    }
  } catch (error) {
    leave()
    throw tab.closed ? fail('browser.noTab', { name }) : error
  }
}

/** A person watches `tab` in this theme: the tabs of the project nobody watches take it too, and the ones to come. */
export async function paintTabs(deps: BrowsersDeps, themes: Map<string, boolean>, themeFile: string, project: string, browser: Running, tab: Tab, dark: boolean): Promise<void> {
  // The app's own pages follow the app's theme: only a tab drawn aside takes another's.
  if (deps.context !== undefined) {
    if (deps.paints?.(tab) === true) await tab.paint(dark)
    return
  }
  if (themes.get(project) !== dark) {
    themes.set(project, dark)
    try {
      writeFileSync(themeFile, dark ? 'dark' : 'light', { mode: 0o600 })
    } catch {
      // The profile is gone: the theme stays for this run only.
    }
  }
  const others = [...browser.tabs.values()].flatMap((tabs) => [...tabs.values()]).filter((each) => each !== tab && each.watchers === 0)
  await Promise.all([tab, ...others].map((each) => each.paint(dark)))
}
