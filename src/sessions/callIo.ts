import type { FeedLine } from './feed.js'

/** How many characters of an output, and of each argument, a call's answer holds unless all are asked for (~32 KB). */
export const CALL_IO_LIMIT = 32_000

/** One call's arguments and output, for the chat's opened call (BTN-2079); either is absent where the agent keeps none. */
export interface CallIo {
  input?: Record<string, unknown>
  /** The output; over the limit — its end. */
  output?: string
  /** The output's whole length, when `output` is only its end. */
  outputSize?: number
  /** An argument was cut to its start. */
  inputCut?: true
}

export interface CallIoQuery {
  /** The file of a call that changed several (Codex's file change, Copilot's patch): its line's subject. */
  subject?: string
  /** Nothing is cut. */
  all?: boolean
}

/** The arguments and the output of call `tool` in lines read with `FeedExtras.results`; `undefined` — no such call. */
export function callIoOf(lines: readonly FeedLine[], tool: string, query: CallIoQuery = {}): CallIo | undefined {
  const calls = lines.filter((line) => line.kind === 'tool' && line.tool === tool)
  const line = calls.find((each) => query.subject !== undefined && each.subject === query.subject) ?? calls[0]
  if (line === undefined) return undefined
  const io: CallIo = {}
  if (line.input !== undefined) {
    let cut = false
    io.input = query.all === true ? line.input : (cutStrings(line.input, () => (cut = true)) as Record<string, unknown>)
    if (cut) io.inputCut = true
  }
  if (line.result !== undefined) {
    io.output = query.all === true || line.result.length <= CALL_IO_LIMIT ? line.result : line.result.slice(-CALL_IO_LIMIT)
    if (io.output !== line.result) io.outputSize = line.result.length
  }
  return io
}

function cutStrings(value: unknown, onCut: () => void): unknown {
  if (typeof value === 'string') {
    if (value.length <= CALL_IO_LIMIT) return value
    onCut()
    return value.slice(0, CALL_IO_LIMIT)
  }
  if (Array.isArray(value)) return value.map((each) => cutStrings(each, onCut))
  if (value !== null && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, each]) => [key, cutStrings(each, onCut)]))
  return value
}
