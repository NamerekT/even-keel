import type { Frame } from './protocol.js'

export const parsed = (text: string): unknown => {
  try {
    return JSON.parse(text) as unknown
  } catch {
    return undefined
  }
}

/**
 * The frames of a server-sent stream as they come: text is fed in pieces, an event ends at an empty line. Each piece is
 * looked through once and joined to the ones before it only at the frame's end, so a large frame costs its size and not
 * the square of it (EKR-240).
 */
export function frameReader<F extends { kind: string } = Frame>(frame: (frame: F) => void): (chunk: string) => void {
  let pieces: string[] = []
  /** The last piece ends with a line break: one more at the start of the next piece ends the frame. */
  let broken = false
  /** The last piece ended with `\r`, kept back until it is known whether `\n` follows. */
  let carriage = false
  const ended = () => {
    const data = pieces.join('').split('\n').filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trimStart()).join('\n')
    pieces = []
    broken = false
    const value = data === '' ? undefined : parsed(data)
    if (typeof value === 'object' && value !== null && typeof (value as { kind?: unknown }).kind === 'string') frame(value as F)
  }
  return (chunk) => {
    let text = carriage ? `\r${chunk}` : chunk
    carriage = text.endsWith('\r')
    if (carriage) text = text.slice(0, -1)
    text = text.replace(/\r\n/g, '\n')
    let from = 0
    if (broken && text.startsWith('\n')) {
      ended()
      from = 1
    }
    for (let end = text.indexOf('\n\n', from); end !== -1; end = text.indexOf('\n\n', from)) {
      pieces.push(text.slice(from, end))
      ended()
      from = end + 2
    }
    if (from === text.length) return
    pieces.push(text.slice(from))
    broken = text.endsWith('\n')
  }
}
