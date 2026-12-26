/** The opening of a session's HTML file in its browser, kept by the page and not by the tab, which goes and comes back as the person looks at another (BTN-2476). */
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { noticeOf, type Notice } from '../../../src/notice/notice.js'
import type { ChatTab } from './chatTabs.js'
import { tabWays } from './liveTabs.js'

/** How long the loader may stand before the file is shown without the browser. */
export const LATE_MS = 3_000
/** The browser closes a tab nobody came to a while after this (`IDLE_MS` of `src/browser/host.ts`). */
const FRESH_MS = 10 * 60_000

type FileOfTab = NonNullable<ChatTab['file']>

export type OpeningState =
  | { is: 'starting' }
  /** The browser has the file in its tab `page`. */
  | { is: 'ready'; page: string }
  | { is: 'refused'; why: Notice }

export interface Opening {
  state: OpeningState
  /** The person has the file before them without the browser: it is not changed under their hands. */
  seen: boolean
  /** They closed the line that offers the browser. */
  quiet: boolean
}

interface Entry extends Opening {
  file: FileOfTab
  since: number
  readyAt: number
  asking: boolean
  /** Its tab was closed while the browser was at it. */
  closed: boolean
}

const entries = new Map<string, Entry>()
const listeners = new Set<() => void>()
/** The live tabs that took the place of a loader. */
const afterLoader = new Set<string>()

const keyOf = (session: string, ref: string) => `${session} ${ref}`

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function change(key: string, next: Partial<Entry>): void {
  const entry = entries.get(key)
  if (entry === undefined) return
  entries.set(key, { ...entry, ...next })
  for (const listener of listeners) listener()
}

/** `shows` — the live tab takes the place of the file once it is there, whatever the person has before them: they asked for it. */
async function ask(session: string, key: string, shows: boolean): Promise<void> {
  const entry = entries.get(key)
  if (entry === undefined || entry.asking) return
  change(key, { asking: true })
  try {
    const page = await tabWays.open(session, { file: entry.file.path })
    if (entries.get(key)?.closed === true) {
      entries.delete(key)
      void tabWays.close(session, page).catch(() => {})
      return
    }
    change(key, { asking: false, state: { is: 'ready', page }, readyAt: Date.now(), ...(shows && { seen: false }) })
  } catch (error) {
    if (entries.get(key)?.closed === true) return void entries.delete(key)
    const why = noticeOf(error)
    const { state } = entries.get(key)!
    // The service restarts or the machine is away for a moment: what was known of the browser still holds.
    const away = !why.code.startsWith('browser.') || why.code === 'browser.machineOffline'
    change(key, { asking: false, ...(!(away && state.is === 'refused') && { state: { is: 'refused', why } }) })
  }
}

function begin(session: string, file: FileOfTab, seen: boolean): void {
  const key = keyOf(session, file.ref)
  const there = entries.get(key)
  if (there === undefined || there.closed) {
    entries.set(key, { file, state: { is: 'starting' }, seen, quiet: false, since: Date.now(), readyAt: 0, asking: there?.asking ?? false, closed: false })
    for (const listener of listeners) listener()
  }
  if (there === undefined) void ask(session, key, false)
  // The machine may have got its browser since.
  else if (there.state.is === 'refused' && there.state.why.code === 'browser.noEngine') void ask(session, key, true)
}

/** The tab of the file was closed: it does not come back once the browser is there, and the browser's own goes too. */
export function dropOpening(session: string, ref: string): void {
  const key = keyOf(session, ref)
  const entry = entries.get(key)
  if (entry === undefined) return
  if (entry.asking) return void entries.set(key, { ...entry, closed: true })
  entries.delete(key)
  if (entry.state.is === 'ready') void tabWays.close(session, entry.state.page).catch(() => {})
}

/** Whether the live tab `page` goes on from the loader of its file; true once. */
export const takesLoader = (session: string, page: string): boolean => afterLoader.delete(keyOf(session, page))

export interface FileOpening extends Opening {
  session: string
  /** The loader stands: the browser is awaited, and not for too long yet. */
  waits: boolean
  /** Asks again; what the page knows stays on view until the answer. */
  again(): Promise<void>
  /** Tries anew after a failure, or goes to the live tab. */
  retry(): void
  show(): void
  hush(): void
  /** The file is on view without the browser. */
  see(): void
  /** The live tab takes the place of the file. */
  moved(): void
}

/** Opens `file` in the browser of `session` from the first look at its tab; `null` — no browser is asked for it. `seen` — `Opening.seen` from the start. */
export function useFileOpening(session: string | null, file: FileOfTab | undefined, seen: boolean): FileOpening | null {
  const key = session === null || file === undefined ? null : keyOf(session, file.ref)
  const entry = useSyncExternalStore(subscribe, () => (key === null ? undefined : entries.get(key)))
  const looked = useRef(seen)
  /** The live tab has taken the place of this one, which is on its way out. */
  const left = useRef(false)
  // Before the tab acts on an opening that is over already.
  useLayoutEffect(() => {
    if (key !== null && !left.current) begin(session!, file!, looked.current)
  }, [key])

  const since = entry?.since
  const [late, setLate] = useState(() => since !== undefined && Date.now() - since >= LATE_MS)
  useEffect(() => {
    if (since === undefined) return
    const left = since + LATE_MS - Date.now()
    setLate(left <= 0)
    if (left <= 0) return
    const timer = setTimeout(() => setLate(true), left)
    return () => clearTimeout(timer)
  }, [since])

  if (key === null) return null
  const { state, quiet } = entry ?? { state: { is: 'starting' } as const, quiet: false }
  const isSeen = entry?.seen ?? looked.current
  return {
    session: session!,
    state,
    seen: isSeen,
    quiet,
    waits: left.current || (!isSeen && (state.is === 'ready' || (state.is === 'starting' && !late))),
    again: () => ask(session!, key, true),
    retry: () => {
      change(key, { state: { is: 'starting' } })
      void ask(session!, key, false)
    },
    show: () => {
      if (entry !== undefined && Date.now() - entry.readyAt < FRESH_MS) return change(key, { seen: false })
      change(key, { state: { is: 'starting' } })
      void ask(session!, key, true)
    },
    hush: () => change(key, { quiet: true }),
    see: () => {
      looked.current = true
      if (entry?.seen === false) change(key, { seen: true })
    },
    moved: () => {
      if (state.is === 'ready' && !looked.current) afterLoader.add(keyOf(session!, state.page))
      left.current = true
      entries.delete(key)
    },
  }
}
