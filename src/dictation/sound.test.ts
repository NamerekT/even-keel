import { describe, expect, it } from 'vitest'
import { sound } from './own-server.fixture.js'
import { PauseFinder, Upsampler } from './sound.js'

const samples = (values: number[]): Buffer => {
  const chunk = Buffer.alloc(values.length * 2)
  values.forEach((value, index) => chunk.writeInt16LE(value, index * 2))
  return chunk
}
const valuesOf = (chunk: Buffer): number[] => Array.from({ length: chunk.length / 2 }, (_, index) => chunk.readInt16LE(index * 2))

describe('Upsampler: 16 kHz to 24 kHz', () => {
  it('makes three samples of two, on the same line', () => {
    expect(new Upsampler().take(sound(500))).toHaveLength(4800)
    expect(valuesOf(new Upsampler().take(samples([300, 600, 900, 1200])))).toEqual([0, 200, 400, 600, 800, 1000])
  })

  it('gives the same sound however it is cut, an odd sample too', () => {
    const values = Array.from({ length: 48 }, (_, index) => Math.round(20_000 * Math.sin(index / 3)))
    const whole = valuesOf(new Upsampler().take(samples(values)))
    for (const cut of [1, 7, 16, 31]) {
      const upsampler = new Upsampler()
      expect([...valuesOf(upsampler.take(samples(values.slice(0, cut)))), ...valuesOf(upsampler.take(samples(values.slice(cut))))]).toEqual(whole)
    }
  })

  it('stays within the samples\' range at the loudest', () => {
    expect(() => new Upsampler().take(samples([32767, -32768, 32767, 32767, -32768, -32768]))).not.toThrow()
  })
})

/** The chunks, by number, on which a phrase ended. */
function endsOf(levels: number[], pauses = new PauseFinder()): number[] {
  return levels.flatMap((level, index) => (pauses.hear(sound(level)) ? [index] : []))
}
const times = (count: number, level: number): number[] => Array<number>(count).fill(level)

describe('PauseFinder', () => {
  it('ends a phrase 0.7 s after the speech, once', () => {
    expect(endsOf([...times(5, 0), ...times(10, 2000), ...times(30, 0)])).toEqual([21])
    expect(endsOf([...times(10, 2000), ...times(6, 0), ...times(10, 2000), ...times(7, 0)])).toEqual([32])
  })

  it('finds none in silence, nor in the even noise of a room', () => {
    expect(endsOf(times(600, 0))).toEqual([])
    expect(endsOf(times(600, 100))).toEqual([])
  })

  it('hears speech over a noisy room and its pause in it', () => {
    const pauses = new PauseFinder()
    endsOf(times(300, 400), pauses)
    expect(endsOf([...times(10, 4000), ...times(10, 400)], pauses)).toEqual([16])
  })

  it('ends a speech without a pause at 45 s', () => {
    // A voice rises and falls: an even loudness would become the room's noise.
    expect(endsOf(Array.from({ length: 460 }, (_, index) => (index % 3 === 0 ? 300 : 3000)))[0]).toBeGreaterThan(440)
  })
})
