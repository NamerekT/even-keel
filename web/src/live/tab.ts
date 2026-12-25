import { MAX_BATCH, MAX_TEXT, queueInput, recordReader, type FilesState, type PageState, type RecordHead, type TabFrame, type TabInput } from '../../../src/browser/live.js'
import type { MirrorHead } from '../../../src/browser/mirror-shape.js'
import type { PickedPlace } from '../../../src/browser/place.js'
import { notice, NoticeError, noticeOf, type Notice } from '../../../src/notice/notice.js'
import { answerFailure, noAnswer, reach } from './answer.js'

const FIRST_RETRY_MS = 500
const MAX_RETRY_MS = 10_000
/** Two pulses of a still page missed (`TAB_PULSE_MS`): the way is dead though nothing said so. */
const SILENCE_MS = 45_000
const POST_MS = 10_000
/** How long the files a person chose wait for the tab to be live again. */
const LIVE_MS = 20_000
const LIVE_POLL_MS = 100

/**
 * `lost` — it broke off and connects again by itself; `hidden` — nobody looks, the stream is closed; `over` — only
 * `retry` goes on. `app` — the tab stands in the person's desktop app elsewhere (BTN-2435).
 */
export type TabWatchState = { at: 'opening' | 'lost' | 'hidden' } | { at: 'live'; app?: true } | { at: 'over'; notice: Notice }

/** The next part of the page's mirror (BTN-2369, `docs/browser/mirror.md`). */
export interface TabMirror {
  head: MirrorHead
  body: Uint8Array<ArrayBuffer>
  /** The key the page's pictures, styles and fonts are asked for by; another one with every connection. */
  assets: string
}

export interface TabWatchOptions {
  session: string
  tab: string
  /** Draws the frame; the next one is sent once it has: only the newest, never a queue. */
  onFrame: (frame: TabFrame) => void | Promise<void>
  /**
   * Asks for the page's mirror in the stead of its pictures; `onFrame` then gets only those with a part of the page that
   * its markup does not hold. The next one is sent once this is drawn. `null` — the page cannot be mirrored.
   */
  onMirror?: (mirror: TabMirror | null) => void | Promise<void>
  /** The choice of files the page waits for and the files it gave: whole, once the tab is live and at every change. */
  onFiles: (files: FilesState) => void
  /** The address, the title, who drives the tab: whole, as `onFiles`. */
  onPage: (page: PageState) => void
  /** The answer to a `point`: anybody's who looks at the tab, known by its id. The picture is empty when there is none. */
  onPlace: (picked: PickedPlace, jpeg: Uint8Array<ArrayBuffer>) => void
  onState: (state: TabWatchState) => void
  /** The page's theme, which the tab's site is shown in (BTN-2441); `TabWatch.theme` tells of a switch. */
  dark?: boolean
  send?: typeof fetch
}

export interface TabWatch {
  /** In the page's CSS pixels (`pagePoint`). Typed into nothing while the tab is not live, but for the size and the marks, which wait. */
  input(next: TabInput): void
  /** Gives the person's files to the page's choice `ask` of `onFiles`; none — cancels it. Throws the notice to show. */
  give(ask: string, files: readonly File[]): Promise<void>
  /** The page switched its theme. Not of a tab of this desktop app, which takes the theme from the app. */
  theme?(dark: boolean): void
  /** Only of a tab of the desktop app, whose files have no address: the app saves one of `onFiles` where the person says. */
  save?(file: string): void
  retry(): void
  close(): void
}

/** One connection to the tab: what comes of an earlier one is nobody's. */
interface Line {
  stop: AbortController
  id: string | undefined
  assets: string
  queue: TabInput[]
  posting: boolean
  /** The theme the hub was last told. */
  dark: boolean | undefined
}

const themeOf = (dark: boolean): string => (dark ? 'dark' : 'light')

/** A session's tab live on the page (BTN-2208, `docs/browser/live.md`): its frames, and a person's input into it. */
export function watchTab({ session, tab, onFrame, onMirror, onFiles, onPage, onPlace, onState, dark, send = fetch }: TabWatchOptions): TabWatch {
  let line: Line | undefined
  let themed = dark
  let state: TabWatchState | undefined
  let size: TabInput | undefined
  let marks: TabInput | undefined
  let retryMs = FIRST_RETRY_MS
  let timer: ReturnType<typeof setTimeout> | undefined
  let silence: ReturnType<typeof setTimeout> | undefined
  let closed = false

  const tell = (next: TabWatchState) => {
    if (closed || (state?.at === next.at && next.at !== 'over')) return
    state = next
    onState(next)
  }
  const drop = () => {
    clearTimeout(timer)
    clearTimeout(silence)
    const dropped = line
    line = undefined
    dropped?.stop.abort()
  }
  const lose = (from: Line) => {
    if (from !== line) return
    drop()
    tell({ at: 'lost' })
    timer = setTimeout(open, retryMs)
    retryMs = Math.min(retryMs * 2, MAX_RETRY_MS)
  }
  const fail = (from: Line, why: Notice) => {
    if (from !== line) return
    if (why.code === 'browser.channelLost' || why.code === 'request.noAnswer') return lose(from)
    drop()
    tell({ at: 'over', notice: why })
  }

  const post = async (from: Line, body: object) => {
    const response = await send('/api/tab/input', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ watch: from.id, ...body }),
      signal: AbortSignal.any([from.stop.signal, AbortSignal.timeout(POST_MS)]),
    })
    const answer = (await response.json()) as { gone?: boolean }
    if (!response.ok || answer.gone === true) throw new Error(`/api/tab/input answered ${response.status}`)
  }
  /** One post at a time keeps the order; what comes meanwhile is merged in the queue. */
  const pump = async (from: Line) => {
    if (from.posting || from.id === undefined) return
    from.posting = true
    try {
      while (from.queue.length > 0 && from === line) {
        // A long text fills a post alone.
        const text = from.queue.findIndex(({ kind }) => kind === 'text')
        await post(from, { input: from.queue.splice(0, text === -1 ? MAX_BATCH : Math.min(text + 1, MAX_BATCH)) })
      }
    } catch {
      // Not sent again: the click may have been taken. The hub lets go of what is held when the stream closes.
      lose(from)
    } finally {
      from.posting = false
    }
  }

  /** The watch to name now: the phone's own picker of files hides the page, and it connects anew once a file is chosen. */
  const live = async (): Promise<string> => {
    for (const until = Date.now() + LIVE_MS; ; await new Promise((resolve) => setTimeout(resolve, LIVE_POLL_MS))) {
      if (state?.at === 'over') throw new NoticeError(state.notice)
      if (line?.id !== undefined) return line.id
      if (closed || Date.now() >= until) throw noAnswer()
    }
  }
  const posted = async <T>(path: string, type: string, body: BodyInit): Promise<T> => {
    const response = await reach(path, { method: 'POST', headers: { 'content-type': type }, body }, send)
    const answer = (await response.json().catch(() => null)) as (T & { notice?: unknown }) | null
    if (!response.ok || answer === null) throw answerFailure(path.split('?')[0]!, response.status, answer)
    return answer
  }

  /** Tells the hub the theme it does not know yet. */
  const paint = (to: Line) => {
    if (to.id === undefined || themed === undefined || themed === to.dark) return
    to.dark = themed
    void post(to, { theme: themeOf(themed) }).catch(() => lose(to))
  }

  /** `confirm` — tells the hub that it is drawn, and the next one may come. */
  const show = async (from: Line, draw: () => void | Promise<void>, confirm: { ack: number } | { drawn: number }) => {
    try {
      await draw()
    } catch {
      // One frame not drawn is no reason to stop the next ones.
    }
    if (from !== line) return
    await post(from, confirm).catch(() => lose(from))
  }
  const take = (from: Line, head: RecordHead, jpeg: Uint8Array<ArrayBuffer>) => {
    if (from !== line) return
    heard(from)
    if (head.end !== undefined) fail(from, head.end)
    else if (head.watch !== undefined) {
      from.id = head.watch
      from.assets = head.assets ?? ''
      retryMs = FIRST_RETRY_MS
      if (size !== undefined) from.queue.push(size)
      if (marks !== undefined) from.queue.push(marks)
      tell({ at: 'live', ...(head.app === true && { app: true as const }) })
      paint(from)
      void pump(from)
    } else if (head.n !== undefined && head.info !== undefined) {
      const { n, info } = head
      void show(from, () => onFrame({ info, jpeg }), { ack: n })
    } else if (head.mirror === null) void onMirror?.(null)
    else if (head.n !== undefined && head.mirror !== undefined) {
      const { n, mirror } = head
      void show(from, () => onMirror?.({ head: mirror, body: jpeg, assets: from.assets }), { drawn: n })
    }
    else if (head.files !== undefined) onFiles(head.files)
    else if (head.page !== undefined) onPage(head.page)
    else if (head.place !== undefined) onPlace(head.place, jpeg)
  }
  const heard = (from: Line) => {
    clearTimeout(silence)
    silence = setTimeout(() => lose(from), SILENCE_MS)
  }

  const run = async (from: Line) => {
    try {
      const response = await send(`/api/tab/watch?${new URLSearchParams({ session, tab, ...(onMirror !== undefined && { as: 'mirror' }), ...(from.dark !== undefined && { theme: themeOf(from.dark) }) })}`, { cache: 'no-store', signal: from.stop.signal })
      if (!response.ok) {
        throw answerFailure('/api/tab/watch', response.status, (await response.json().catch(() => null)) as { notice?: unknown } | null)
      }
      const reader = response.body!.getReader()
      const read = recordReader((head, jpeg) => take(from, head, jpeg))
      for (;;) {
        const { done, value } = await reader.read()
        if (done || from !== line) break
        read(value)
      }
      lose(from)
    } catch (error) {
      fail(from, error instanceof NoticeError ? noticeOf(error) : noAnswer(error).notice)
    }
  }
  function open(): void {
    drop()
    if (closed) return
    if (document.visibilityState === 'hidden') return tell({ at: 'hidden' })
    line = { stop: new AbortController(), id: undefined, assets: '', queue: [], posting: false, dark: themed }
    if (state?.at !== 'lost') tell({ at: 'opening' })
    heard(line)
    void run(line)
  }
  const looked = () => {
    if (state?.at === 'over') return
    if (document.visibilityState !== 'hidden') {
      if (line === undefined) open()
      return
    }
    drop()
    tell({ at: 'hidden' })
  }

  document.addEventListener('visibilitychange', looked)
  open()
  return {
    input: (next) => {
      if (next.kind === 'size') size = next
      else if (next.kind === 'marks') marks = next.marks.length === 0 ? undefined : next
      const to = line
      if (to?.id === undefined) return
      for (const piece of next.kind === 'text' ? piecesOf(next.text) : [next]) queueInput(to.queue, piece)
      void pump(to)
    },
    theme: (next) => {
      themed = next
      if (line !== undefined) paint(line)
    },
    give: async (ask, files) => {
      const ids: string[] = []
      for (const file of files) {
        const search = new URLSearchParams({ watch: await live(), ask, name: file.name })
        const { file: id } = await posted<{ file: string }>(`/api/tab/file?${search}`, 'application/octet-stream', file)
        ids.push(id)
      }
      await posted('/api/tab/files', 'application/json', JSON.stringify({ watch: await live(), ask, files: ids }))
    },
    retry: () => {
      if (closed || state?.at === 'live') return
      retryMs = FIRST_RETRY_MS
      open()
    },
    close: () => {
      closed = true
      document.removeEventListener('visibilitychange', looked)
      drop()
    },
  }
}

/** A text longer than one input takes, in pieces that split no character. */
function piecesOf(text: string): TabInput[] {
  const pieces: TabInput[] = []
  for (let at = 0; at < text.length; ) {
    let end = Math.min(at + MAX_TEXT, text.length)
    if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1]!)) end--
    pieces.push({ kind: 'text', text: text.slice(at, end) })
    at = end
  }
  return pieces
}
