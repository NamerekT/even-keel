import type { BrowserContext } from 'playwright-core'

const MB = 1024 * 1024
/** `kept` — how much of one request's body goes on; `message` — the longest message of the browser that is read. */
export const LIMITS = { kept: MB, message: 128 * MB }

/** The events that carry the whole body of a page's request. */
const WITH_BODY = ['{"method":"Fetch.requestPaused"', '{"method":"Network.requestWillBeSent"']
const HEAD = Math.max(...WITH_BODY.map((each) => each.length))
/** The keys the body is under: as text, and as its parts in base64. */
const BODY_KEYS = new Set(['postData', 'bytes'])
const LONGEST_KEY = 'postData'.length

const QUOTE = 0x22
const BACKSLASH = 0x5c
const COLON = 0x3a
const EMPTY = Buffer.alloc(0)

/**
 * The browser's messages on their way to Playwright (BTN-2313). Playwright makes one string of each, and one longer than
 * Node.js allows throws where nobody catches it: the whole process ends. A page decides how long they are. So a long
 * body is taken out of a request's event, its string left empty, and the request itself goes on whole from the browser;
 * any other message over the limit ends the browser.
 */
export class MessageFilter {
  private ended = false
  /** The first bytes of a message, until they tell what it is. */
  private head: Buffer = EMPTY
  private kind: 'unknown' | 'plain' | 'body' = 'unknown'
  /** What of the message has gone on. */
  private passed = 0
  private room: number

  private inString = false
  private escaped = false
  /** The string at work is a part of the body: its pieces wait for its end, `undefined` once it is too long. */
  private isBody = false
  private pieces: Buffer[] | undefined = []
  private length = 0
  /** The last string that may be a key, and whether a colon came after it. */
  private word = ''
  private colon = false

  constructor(
    private readonly forward: (chunk: Buffer) => void,
    private readonly tooLong: () => void,
    private readonly limits: { kept: number; message: number } = LIMITS,
  ) {
    this.room = limits.kept
  }

  write(chunk: Buffer): void {
    for (let from = 0; from < chunk.length && !this.ended; ) {
      const zero = chunk.indexOf(0, from)
      const end = zero < 0 ? chunk.length : zero
      this.take(chunk.subarray(from, end))
      if (zero >= 0) this.finish(chunk.subarray(zero, zero + 1))
      from = end + 1
    }
  }

  private take(piece: Buffer): void {
    if (this.kind === 'unknown') {
      this.head = this.head.length === 0 ? piece : Buffer.concat([this.head, piece])
      if (this.head.length < HEAD) return
      const start = this.head.toString('latin1', 0, HEAD)
      this.kind = WITH_BODY.some((each) => start.startsWith(each)) ? 'body' : 'plain'
      piece = this.head
      this.head = EMPTY
    }
    if (this.kind === 'plain') this.pass(piece)
    else this.scan(piece)
  }

  private finish(zero: Buffer): void {
    if (this.head.length > 0) this.pass(this.head)
    if (this.ended) return
    this.forward(zero)
    this.head = EMPTY
    this.kind = 'unknown'
    this.passed = 0
    this.room = this.limits.kept
    this.inString = this.escaped = this.isBody = this.colon = false
    this.word = ''
  }

  private pass(piece: Buffer): void {
    if (this.ended || piece.length === 0) return
    this.passed += piece.length
    if (this.passed > this.limits.message) {
      this.ended = true
      this.tooLong()
    } else this.forward(piece)
  }

  /** Goes over the strings of an event; all but the long parts of the body passes on in its order. */
  private scan(piece: Buffer): void {
    let from = 0
    for (let at = 0; at < piece.length; at++) {
      const byte = piece[at]!
      if (!this.inString) {
        if (byte === COLON) this.colon = true
        else if (byte === QUOTE) {
          this.isBody = this.colon && BODY_KEYS.has(this.word)
          this.inString = true
          this.word = ''
          if (this.isBody) {
            this.pass(piece.subarray(from, at + 1))
            from = at + 1
            this.pieces = []
            this.length = 0
          }
        }
      } else if (this.escaped) this.escaped = false
      else if (byte === BACKSLASH) this.escaped = true
      else if (byte === QUOTE) {
        if (this.isBody) {
          this.hold(piece.subarray(from, at))
          this.pieces?.forEach((each) => this.pass(each))
          if (this.pieces !== undefined) this.room -= this.length
          from = at
        }
        this.inString = this.isBody = this.colon = false
      } else if (!this.isBody && this.word.length <= LONGEST_KEY) this.word += String.fromCharCode(byte)
    }
    if (this.isBody) this.hold(piece.subarray(from))
    else this.pass(piece.subarray(from))
  }

  private hold(piece: Buffer): void {
    this.length += piece.length
    if (this.length > this.room) this.pieces = undefined
    else this.pieces?.push(piece)
  }
}

interface BrowserProcess {
  process: { stdio: Array<NodeJS.ReadableStream | null | undefined>; stderr: NodeJS.ReadableStream }
  kill: () => Promise<void>
}

/** Puts the filter between the browser that has started and Playwright; `tooLong` is told when a message has ended the browser. */
export function guardPipe(context: BrowserContext, tooLong: () => void, message = LIMITS.message): void {
  // Playwright has no way in of its own; a version that moved these fails the tests, and starts no browser.
  const browser = context.browser() as unknown as { _connection?: { toImpl?: (of: unknown) => { options?: { browserProcess?: BrowserProcess } } | undefined } } | null
  const owner = browser?._connection?.toImpl?.(browser)?.options?.browserProcess
  const pipe = owner?.process.stdio[4]
  const readers = pipe?.listeners('data') as Array<(chunk: Buffer) => void> | undefined
  if (owner === undefined || pipe == null || readers?.length !== 1) throw new Error("the browser's pipe is not where Playwright kept it")
  const [read] = readers
  const filter = new MessageFilter(read!, () => {
    tooLong()
    void owner.kill().catch(() => {})
  }, { ...LIMITS, message })
  pipe.removeListener('data', read!)
  pipe.on('data', (chunk: Buffer) => filter.write(chunk))
  // The shell prints a page's console there at any log level, and Playwright keeps the last lines whole: it needs them only for a failed start.
  owner.process.stderr.removeAllListeners('data')
  owner.process.stderr.on('data', () => {})
}
