import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { expect, it } from 'vitest'

type Processor = { process(inputs: Float32Array[][]): boolean; port: { onmessage: (event: object) => void } }

/** The worklet of `web/public/` in a browser that runs at this rate. */
function worklet(sampleRate: number) {
  const posted: unknown[] = []
  let Made!: new () => Processor
  runInNewContext(readFileSync(new URL('../../public/pcm-worklet.js', import.meta.url), 'utf8'), {
    sampleRate,
    Int16Array,
    AudioWorkletProcessor: class {
      port = { postMessage: (message: unknown) => posted.push(message) }
    },
    registerProcessor: (_name: string, made: new () => Processor) => (Made = made),
  })
  const processor = new Made()
  return {
    posted,
    chunks: () => posted.filter((each) => each instanceof ArrayBuffer).map((each) => new Int16Array(each)),
    hear: (samples: number, value = 0.5) => {
      for (let at = 0; at < samples; at += 128) processor.process([[new Float32Array(Math.min(128, samples - at)).fill(value)]])
    },
    flush: () => processor.port.onmessage({}),
    process: (input: Float32Array[]) => processor.process([input]),
  }
}

it('says the sound has come, cuts it by 100 ms and gives the rest at the flush', () => {
  const { posted, chunks, hear, flush, process } = worklet(16_000)
  process([])
  expect(posted).toEqual([])
  hear(4_000)
  expect(posted[0]).toBe('heard')
  expect(chunks().map((each) => each.length)).toEqual([1_600, 1_600])
  expect(chunks()[0]![0]).toBe(16_384)
  flush()
  expect(chunks().map((each) => each.length)).toEqual([1_600, 1_600, 800])
  expect(posted.at(-1)).toBe('flushed')
  expect(process([new Float32Array(128)])).toBe(false)
})

it.each([44_100, 48_000])('brings %i Hz down to 16 kHz with no drift and no noise of its own', (rate) => {
  const { chunks, hear } = worklet(rate)
  hear(rate * 2)
  const count = chunks().reduce((sum, each) => sum + each.length, 0)
  expect(count).toBeGreaterThan(30_000)
  expect(count).toBeLessThanOrEqual(32_000)
  expect(new Set(chunks().flatMap((each) => [...each]))).toEqual(new Set([16_384]))
})
