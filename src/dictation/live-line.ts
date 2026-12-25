import { WebSocket } from 'undici'
import type { Notice } from '../notice/notice.js'

/**
 * Why a line of live dictation did not work or broke off: `model` — the server answers, but this model or this dialect
 * does not go there; `address` — nothing of the kind at the address; `silent` — nobody answers.
 */
export type LineTrouble = 'key' | 'quota' | 'silent' | 'failed' | 'model' | 'address'

export interface LineEnd {
  why: LineTrouble
  /** For the log: codes and the server's own words, never the dictated text. */
  detail: string
}

export interface LineHandlers {
  /** It takes sound from now on. */
  ready(): void
  /** All the words that are not ready yet, whole each time. */
  interim(text: string): void
  /** The oldest open phrase is ready; `covers` — how many chunks this line had heard up to its end, when it knows. */
  final(text: string, covers?: number): void
  usage(input: number, output: number): void
  /** The server is about to end the session. */
  leaving(): void
  /** Once, unless `close` came before. */
  end(end: LineEnd): void
}

/** One connection to a speech model, whatever its protocol. */
export interface Line {
  /** 100 ms of the page's sound. */
  hear(chunk: Buffer): void
  /** No more sound comes: what is open is to become ready. */
  finish(): void
  /** Sound it was given has no ready phrase yet, though no word of it may have shown. */
  owes(): boolean
  close(): void
}

/** After the stop: how long an open phrase has to become ready, and how long to wait with none open. */
export interface Patience {
  finalMs: number
  quietMs: number
}

/** A model that can be asked, and what is remembered of it. */
export interface Voice {
  /** The model's name in the log. */
  name: string
  /** The model's name in Tally. */
  account: string
  patience: Patience
  open(on: LineHandlers): Line
  /** The first words came: it is the right one. */
  heard?(): void
  refused(end: LineEnd): void
}

/** The voices of one dictation, in turn: the next one to ask, or why nobody is left. */
export interface Voices {
  /** Whose the spend is in Tally. */
  spender: string
  next(): Voice | { none: Notice }
}

export interface SocketHandlers<M> {
  open(): void
  message(message: M): void
  /** Once, however it ended. */
  close(code: number, reason: string): void
}

export interface Socket {
  send(message: object): void
  close(): void
}

/** What a socket that never got through closes with. */
export const LOST = 1006

/** `undici`'s own `WebSocket`: the browser's shape of it takes no headers, and the key must not stand in the address. */
export function connectSocket<M>(address: string, headers: Record<string, string>, on: SocketHandlers<M>): Socket {
  const socket = new WebSocket(address, { headers })
  socket.binaryType = 'arraybuffer'
  let failure = ''
  socket.addEventListener('open', () => on.open())
  socket.addEventListener('message', ({ data }) => {
    let message: M
    try {
      message = JSON.parse(typeof data === 'string' ? data : Buffer.from(data as ArrayBuffer).toString('utf8')) as M
    } catch {
      return
    }
    on.message(message)
  })
  socket.addEventListener('error', (event) => {
    failure = event.message
  })
  socket.addEventListener('close', ({ code, reason }) => on.close(code, reason || failure))
  return {
    send: (message) => {
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message))
    },
    close: () => socket.close(),
  }
}

const MAX_WORDS = 20
const MAX_WORD = 60
/** What a developer says and a speech model hears as something else ("work tree"); the page adds its project's name. */
const WORDS = [
  'Even Keel', 'Tally', 'Claude', 'Claude Code', 'Codex', 'OpenCode', 'Copilot', 'Gemini', 'worktree', 'pull request', 'merge', 'commit',
  'branch', 'rebase', 'push', 'dev', 'main', 'release', 'npm', 'typecheck', 'TypeScript', 'JavaScript', 'Python', 'React', 'Node.js', 'Vite',
  'WebSocket', 'API', 'JSON', 'backend', 'frontend', 'backlog', 'milestone', 'handoff', 'subagent', 'prompt', 'MCP', 'Docker', 'GitHub', 'GitLab', 'Linear', 'Jira',
]

/** The words to expect: the common ones and the page's own. */
export function vocabularyOf(words: readonly string[]): string[] {
  const own = words.map((word) => word.trim()).filter((word) => word !== '' && word.length <= MAX_WORD).slice(0, MAX_WORDS)
  return [...new Set([...WORDS, ...own])]
}
