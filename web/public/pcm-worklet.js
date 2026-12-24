// The microphone's sound for live dictation (BTN-1532): 16 bit PCM, mono, 16 kHz, 100 ms a chunk, posted as an
// `ArrayBuffer`. A file of its own: the page's policy lets no script in from a `blob:`. `src/live/microphone.ts` drives it.

const RATE = 16000
const CHUNK = RATE / 10

class Pcm extends AudioWorkletProcessor {
  constructor() {
    super()
    this.chunk = new Int16Array(CHUNK)
    this.filled = 0
    // A browser that opens the microphone only at its own rate (Firefox): each sample is the mean of those it covers.
    this.step = RATE / sampleRate
    this.position = 0
    this.sum = 0
    this.count = 0
    this.heard = false
    this.over = false
    this.port.onmessage = () => {
      this.over = true
      if (this.filled > 0) this.post(this.chunk.slice(0, this.filled))
      this.port.postMessage('flushed')
    }
  }

  process([input]) {
    if (this.over) return false
    if (input.length === 0) return true
    if (!this.heard) {
      this.heard = true
      this.port.postMessage('heard')
    }
    for (const sample of input[0]) {
      this.sum += sample
      this.count += 1
      this.position += this.step
      if (this.position < 1) continue
      this.position -= 1
      const mean = Math.max(-1, Math.min(1, this.sum / this.count))
      this.chunk[this.filled++] = Math.round(mean * 32767)
      this.sum = 0
      this.count = 0
      if (this.filled < CHUNK) continue
      this.post(this.chunk)
      this.chunk = new Int16Array(CHUNK)
      this.filled = 0
    }
    return true
  }

  post(chunk) {
    this.port.postMessage(chunk.buffer, [chunk.buffer])
  }
}

registerProcessor('pcm', Pcm)
