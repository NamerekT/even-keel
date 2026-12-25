import type { ChildProcess } from 'node:child_process'
import type { ServerResponse } from 'node:http'

const REQUEST_TIMEOUT_MS = 10 * 60_000
/** Well inside the 15 s a stop signal gives the whole shutdown. */
const STOP_GRACE_MS = 5_000
const KILL_WAIT_MS = 1_000

export interface BridgeTiming {
  pingMs: number
  idleMs: number
  /** Arms the idle close and returns its cancel; a test fires it by hand instead of racing a real timer (BTN-1938). */
  armIdle?: (fire: () => void, ms: number) => () => void
}

function armTimer(fire: () => void, ms: number): () => void {
  const timer = setTimeout(fire, ms).unref()
  return () => clearTimeout(timer)
}

/**
 * Stops a server process and resolves once it has exited: SIGTERM, SIGKILL after the grace, and no longer than a
 * second after that. Under systemd (`KillMode=process`) a child still alive when node exits outlives the unit (BTN-723).
 */
export function stopProcess(child: ChildProcess, graceMs = STOP_GRACE_MS): Promise<void> {
  if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) return Promise.resolve()
  return new Promise((resolve) => {
    let timer: NodeJS.Timeout | undefined
    const done = () => {
      clearTimeout(timer)
      resolve()
    }
    child.once('exit', done)
    child.kill('SIGTERM')
    timer = setTimeout(() => {
      child.kill('SIGKILL')
      timer = setTimeout(done, KILL_WAIT_MS)
    }, graceMs)
  })
}

/** A stdio server for one MCP session: JSON lines to and from its process, its replies matched to requests by id. */
export class Bridge {
  private buffer = ''
  private readonly waiting = new Map<string, (reply: unknown) => void>()
  private readonly streams = new Set<ServerResponse>()
  private disarm: (() => void) | undefined
  private ping: NodeJS.Timeout | undefined
  private exited: Promise<void> | undefined
  /** Why the process failed, such as a spawn ENOENT: the request gets it instead of a bare "the server exited". */
  private failure: Error | undefined

  constructor(
    private readonly child: ChildProcess,
    private readonly gone: () => void,
    private readonly timing: BridgeTiming,
  ) {
    child.stdout?.on('data', (chunk: Buffer) => this.read(chunk.toString('utf8')))
    child.on('exit', () => this.close())
    child.on('error', (error) => {
      this.failure ??= error
      void this.close()
    })
    child.stdin?.on('error', () => this.close())
    this.touch()
  }

  async send(messages: Record<string, unknown>[]): Promise<unknown[]> {
    if (this.exited !== undefined) throw this.failure ?? new Error('the server exited')
    this.touch()
    const replies = messages
      .filter((each) => typeof each?.method === 'string' && each.id !== undefined && each.id !== null)
      .map(
        (each) =>
          new Promise<unknown>((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error(`no reply to ${String(each.method)}`)), REQUEST_TIMEOUT_MS)
            this.waiting.set(JSON.stringify(each.id), (reply) => {
              clearTimeout(timer)
              if (reply === undefined) reject(this.failure ?? new Error('the server exited'))
              else resolve(reply)
            })
          }),
      )
    for (const each of messages) this.child.stdin?.write(`${JSON.stringify(each)}\n`)
    return Promise.all(replies)
  }

  /**
   * Messages of the server that answer no request go to the session's GET stream. An open stream is a live session: the
   * bridge does not close idle while one is open, and each gets a keep-alive comment so the client does not cut it.
   */
  stream(res: ServerResponse): void {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' })
    res.flushHeaders()
    this.streams.add(res)
    this.disarm?.()
    this.ping ??= setInterval(() => {
      for (const each of this.streams) each.write(': keep-alive\n\n')
    }, this.timing.pingMs).unref()
    res.on('close', () => {
      this.streams.delete(res)
      if (this.streams.size > 0) return
      clearInterval(this.ping)
      this.ping = undefined
      if (this.exited === undefined) this.touch()
    })
  }

  close(): Promise<void> {
    if (this.exited !== undefined) return this.exited
    this.exited = stopProcess(this.child)
    this.disarm?.()
    clearInterval(this.ping)
    for (const reply of this.waiting.values()) reply(undefined)
    this.waiting.clear()
    for (const each of this.streams) each.end()
    this.gone()
    return this.exited
  }

  private read(text: string): void {
    this.buffer += text
    let end: number
    while ((end = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, end).trim()
      this.buffer = this.buffer.slice(end + 1)
      if (line === '') continue
      let message: Record<string, unknown>
      try {
        message = JSON.parse(line) as Record<string, unknown>
      } catch {
        continue
      }
      const key = message.method === undefined && message.id !== undefined ? JSON.stringify(message.id) : undefined
      const reply = key === undefined ? undefined : this.waiting.get(key)
      if (reply !== undefined) {
        this.waiting.delete(key!)
        reply(message)
      } else for (const each of this.streams) each.write(`event: message\ndata: ${line}\n\n`)
    }
  }

  private touch(): void {
    this.disarm?.()
    this.disarm = undefined
    if (this.streams.size > 0) return
    this.disarm = (this.timing.armIdle ?? armTimer)(() => void this.close(), this.timing.idleMs)
  }
}
