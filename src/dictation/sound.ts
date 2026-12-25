/** Two samples of 16 kHz become three of 24 kHz, by straight lines between them; what is cut between chunks is carried over. */
export class Upsampler {
  private last = 0
  private odd: number | undefined

  take(chunk: Buffer): Buffer {
    const samples: number[] = this.odd === undefined ? [] : [this.odd]
    for (let at = 0; at + 1 < chunk.length; at += 2) samples.push(chunk.readInt16LE(at))
    this.odd = samples.length % 2 === 1 ? samples.pop() : undefined
    const out = Buffer.alloc((samples.length / 2) * 3 * 2)
    for (let at = 0, to = 0; at < samples.length; at += 2, to += 6) {
      const [first, second] = [samples[at]!, samples[at + 1]!]
      out.writeInt16LE(this.last, to)
      out.writeInt16LE(Math.round((this.last + 2 * first) / 3), to + 2)
      out.writeInt16LE(Math.round((2 * first + second) / 3), to + 4)
      this.last = second
    }
    return out
  }
}

/** So many chunks of 100 ms without speech after some end a phrase. */
const PAUSE_CHUNKS = 7
/** A phrase without a pause is ended all the same: the sound kept for a recording is a minute at the most. */
const PHRASE_CHUNKS = 450
/** Quieter than this is no speech, in a silent room too. */
const QUIET = 180
const OVER_NOISE = 3
/** How fast the floor follows a room that got louder, a chunk. */
const RISE = 1.01

/** Finds the ends of phrases by loudness, for a server that does not look for them itself. */
export class PauseFinder {
  /** Speech was heard since the last end of a phrase. */
  spoke = false
  private noise = QUIET / OVER_NOISE
  private still = 0
  private length = 0

  /** `true` — the phrase ends with this chunk. */
  hear(chunk: Buffer): boolean {
    const loud = loudnessOf(chunk)
    const speech = loud > Math.max(QUIET, this.noise * OVER_NOISE)
    this.noise = Math.max(1, Math.min(loud, this.noise * RISE))
    if (speech) this.spoke = true
    this.still = speech ? 0 : this.still + 1
    if (!this.spoke) return false
    this.length++
    if (this.still < PAUSE_CHUNKS && this.length < PHRASE_CHUNKS) return false
    this.next()
    return true
  }

  next(): void {
    this.spoke = false
    this.still = 0
    this.length = 0
  }
}

function loudnessOf(chunk: Buffer): number {
  let sum = 0
  for (let at = 0; at + 1 < chunk.length; at += 2) sum += chunk.readInt16LE(at) ** 2
  return Math.sqrt(sum / Math.max(1, Math.floor(chunk.length / 2)))
}
