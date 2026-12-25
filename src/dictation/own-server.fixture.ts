import type { Socket, SocketHandlers } from './live-line.js'
import type { ConnectServer, LiveWay, ServerEvent } from './own-line.js'

/** 100 ms of the page's sound, told from its neighbours by its loudness; 0 is silence. */
export function sound(level: number): Buffer {
  const chunk = Buffer.alloc(3200)
  for (let at = 0; at < chunk.length; at += 2) chunk.writeInt16LE(level, at)
  return chunk
}

/** The loudness of each chunk of a sound, `bytes` a chunk. */
export function levelsOf(audio: Buffer, bytes = 3200): number[] {
  return Array.from({ length: audio.length / bytes }, (_, index) => audio.readInt16LE(index * bytes + bytes / 2))
}

export abstract class FakeConnection implements Socket {
  sent: any[] = []
  closed = false
  /** The phrases it was told to write, each as the loudness of its chunks. */
  phrases: number[][] = []

  constructor(readonly address: URL, readonly headers: Record<string, string>, protected readonly on: SocketHandlers<ServerEvent>) {}

  send(message: object): void {
    if (this.closed) return
    this.sent.push(message)
    this.take(message)
  }
  close(): void {
    this.closed = true
  }
  say(event: ServerEvent): void {
    if (!this.closed) this.on.message(event)
  }
  abstract open(): this
  protected abstract take(message: any): void

  /** The connection ends by the server's will; before `open` it is a refused handshake. */
  breakOff(code = 1006, reason = ''): void {
    this.closed = true
    this.on.close(code, reason)
  }
}

/** OpenAI's transcription session as its documentation has it; LiteLLM's takes the model from the address instead. */
export class FakeRealtime extends FakeConnection {
  /** The model without hints of its own refuses a session that names them, and only that one. */
  knowsHints = true
  private buffer: number[] = []

  open(): this {
    this.on.open()
    this.say({ type: 'session.created', session: { type: 'transcription' } })
    return this
  }
  protected take(message: any): void {
    if (message.type === 'session.update') {
      if (message.session.audio.input.transcription.keywords !== undefined && !this.knowsHints) {
        return this.say({ type: 'error', error: { type: 'invalid_request_error', message: 'Unsupported parameter', event_id: message.event_id } })
      }
      return this.say({ type: 'session.updated', session: message.session })
    }
    if (message.type === 'input_audio_buffer.append') return void this.buffer.push(...levelsOf(Buffer.from(message.audio, 'base64'), 4800))
    if (this.buffer.length === 0) return this.say({ type: 'error', error: { type: 'invalid_request_error', code: 'input_audio_buffer_commit_empty', message: 'buffer too small' } })
    this.phrases.push(this.buffer)
    this.buffer = []
    this.say({ type: 'input_audio_buffer.committed', item_id: `item-${this.phrases.length}` })
  }
  words(delta: string, phrase = this.phrases.length): void {
    this.say({ type: 'conversation.item.input_audio_transcription.delta', item_id: `item-${phrase}`, delta })
  }
  written(transcript: string, phrase = this.phrases.length): void {
    this.say({ type: 'conversation.item.input_audio_transcription.completed', item_id: `item-${phrase}`, transcript, usage: { input_tokens: 10, output_tokens: 2 } })
  }
}

/** vLLM's session as v0.35.0 runs it: one generation at a time, and its sound is cleared a moment after the ready text. */
export class FakeVllm extends FakeConnection {
  model: string | undefined
  /** Sound that came when nobody listened: in the real server it is gone. */
  lost: number[] = []
  private state: 'idle' | 'hearing' | 'writing' = 'idle'
  private queue: number[] = []

  open(): this {
    this.on.open()
    this.say({ type: 'session.created' })
    return this
  }
  protected take(message: any): void {
    if (message.type === 'session.update') return void (this.model = message.model)
    if (message.type === 'input_audio_buffer.append') return void (this.state === 'hearing' ? this.queue : this.lost).push(...levelsOf(Buffer.from(message.audio, 'base64')))
    if (message.final !== true) {
      if (this.state === 'idle') this.state = 'hearing'
      return
    }
    if (this.state !== 'hearing') return
    this.phrases.push(this.queue)
    this.queue = []
    this.state = 'writing'
  }
  words(delta: string): void {
    this.say({ type: 'transcription.delta', delta })
  }
  written(text: string): void {
    this.say({ type: 'transcription.done', text, usage: { prompt_tokens: 10, completion_tokens: 2 } })
    setTimeout(() => (this.state = 'idle'), 10)
  }
}

/** A server that speaks one dialect; another's is refused as the real one does it. */
export function fakeServer(way: LiveWay) {
  const lines: (FakeRealtime | FakeVllm)[] = []
  const connect: ConnectServer = (address, headers, on) => {
    const line = way === 'vllm' ? new FakeVllm(new URL(address), headers, on) : new FakeRealtime(new URL(address), headers, on)
    lines.push(line)
    return line
  }
  return { lines, connect }
}
