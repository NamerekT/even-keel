import type { IncomingMessage, ServerResponse } from 'node:http'
import { MACHINE_HEADER } from '../taskmcp/carried.js'

type Message = Record<string, unknown>

const EVENTS = /\btext\/event-stream\b/i

/**
 * The one answer to a request, whatever it takes to come (BTN-2455). A client's `fetch` may cut a call that brings no
 * byte for minutes (OpenCode 1.x at about 6), so a `tools/call` still waiting after `pingMs` turns into an event stream:
 * a comment every `pingMs`, then an event for each reply. An answer that comes sooner is the plain one, and so is every
 * answer to a client that takes no event stream and to the hub's relay, which reads it whole.
 */
export class HeldAnswer {
  private readonly calls: unknown[]
  private timer: NodeJS.Timeout | undefined
  private streaming = false

  /** `asked` — the request's body, one message or a batch: parsed, or its text. */
  constructor(req: IncomingMessage, private readonly res: ServerResponse, asked: unknown, pingMs: number) {
    const messages = (typeof asked === 'string' ? messagesIn(asked) : listOf(asked)).filter((each) => each.id !== undefined && each.id !== null)
    this.calls = messages.map((each) => each.id)
    if (!messages.some((each) => each.method === 'tools/call')) return
    if (!EVENTS.test(req.headers.accept ?? '') || req.headers[MACHINE_HEADER] !== undefined) return
    this.timer = setInterval(() => this.ping(), pingMs).unref()
    res.on('close', () => clearInterval(this.timer))
  }

  /** Once the stream has begun its status is 200 for good, so an answer that brings no reply becomes an error to each call. */
  end(status: number, headers: Record<string, string> = {}, body = ''): void {
    clearInterval(this.timer)
    if (!this.streaming) return void this.res.writeHead(status, headers).end(body)
    if (this.res.destroyed) return
    const type = Object.entries(headers).find(([name]) => name.toLowerCase() === 'content-type')?.[1] ?? ''
    if (status === 200 && EVENTS.test(type)) return void this.res.end(body)
    const replies = status === 200 ? messagesIn(body) : []
    const messages = replies.length > 0 ? replies : this.calls.map((id) => failed(id, status === 200 ? 502 : status))
    this.res.end(messages.map((each) => `event: message\ndata: ${JSON.stringify(each)}\n\n`).join(''))
  }

  private ping(): void {
    if (this.res.destroyed) return
    if (!this.streaming) this.res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' })
    this.streaming = true
    this.res.write(': keep-alive\n\n')
  }
}

function failed(id: unknown, status: number): Message {
  return { jsonrpc: '2.0', id, error: { code: -32000, message: `The server did not answer the call (${status})` } }
}

function messagesIn(body: string): Message[] {
  try {
    return listOf(JSON.parse(body))
  } catch {
    return []
  }
}

function listOf(value: unknown): Message[] {
  return (Array.isArray(value) ? (value as unknown[]) : [value]).filter((each): each is Message => typeof each === 'object' && each !== null)
}
