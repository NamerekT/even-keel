import { MAX_BATCH, MAX_TEXT, queueInput, recordReader, type RecordHead, type TabFrame, type TabInput } from '../../../src/browser/live.js'
import { notice, NoticeError, noticeOf, type Notice } from '../../../src/notice/notice.js'
import { answerFailure, noAnswer } from './answer.js'

const FIRST_RETRY_MS = 500
const MAX_RETRY_MS = 10_000
/** Two pulses of a still page missed (`TAB_PULSE_MS`): the way is dead though nothing said so. */
const SILENCE_MS = 45_000
const POST_MS = 10_000

/** `lost` — it broke off and connects again by itself; `hidden` — nobody looks, the stream is closed; `over` — only `retry` goes on. */
export type TabWatchState = { at: 'opening' | 'live' | 'lost' | 'hidden' } | { at: 'over'; notice: Notice }

export interface TabWatchOptions {
  session: string
  tab: string
  /** Draws the frame; the next one is sent once it has: only the newest, never a queue. */
  onFrame: (frame: TabFrame) => void | Promise<void>
  onState: (state: TabWatchState) => void
  send?: typeof fetch
}

export interface TabWatch {
  /** In the page's CSS pixels (`pagePoint`). Typed into nothing while the tab is not live, but for the size, which waits. */
  input(next: TabInput): void
  retry(): void
  close(): void
}

/** One connection to the tab: what comes of an earlier one is nobody's. */
interface Line {
  stop: AbortController
  id: string | undefined
  queue: TabInput[]
  posting: boolean
}

/** A session's tab live on the page (BTN-2208, `docs/browser/live.md`): its frames, and a person's input into it. */
export function watchTab({ session, tab, onFrame, onState, send = fetch }: TabWatchOptions): TabWatch {
  let line: Line | undefined
  let state: TabWatchState | undefined
  let size: TabInput | undefined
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

  const show = async (from: Line, n: number, frame: TabFrame) => {
    try {
      await onFrame(frame)
    } catch {
      // One frame not drawn is no reason to stop the next ones.
    }
    if (from !== line) return
    await post(from, { ack: n }).catch(() => lose(from))
  }
  const take = (from: Line, head: RecordHead, jpeg: Uint8Array<ArrayBuffer>) => {
    if (from !== line) return
    heard(from)
    if (head.end !== undefined) fail(from, head.end)
    else if (head.watch !== undefined) {
      from.id = head.watch
      retryMs = FIRST_RETRY_MS
      if (size !== undefined) from.queue.push(size)
      tell({ at: 'live' })
      void pump(from)
    } else if (head.n !== undefined && head.info !== undefined) void show(from, head.n, { info: head.info, jpeg })
  }
  const heard = (from: Line) => {
    clearTimeout(silence)
    silence = setTimeout(() => lose(from), SILENCE_MS)
  }

  const run = async (from: Line) => {
    try {
      const response = await send(`/api/tab/watch?${new URLSearchParams({ session, tab })}`, { cache: 'no-store', signal: from.stop.signal })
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
    line = { stop: new AbortController(), id: undefined, queue: [], posting: false }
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
      const to = line
      if (to?.id === undefined) return
      for (const piece of next.kind === 'text' ? piecesOf(next.text) : [next]) queueInput(to.queue, piece)
      void pump(to)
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
