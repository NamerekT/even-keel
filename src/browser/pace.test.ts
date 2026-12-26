import { expect, it } from 'vitest'
import { Pace } from './pace.js'

/** A way that takes `ms(n)` for each frame and `gap` between two at its end; 30 frames a second are wanted for `seconds`. */
function drive(seconds: number, delay: number, gap: number) {
  let time = 0
  const pace = new Pace(() => time)
  const coming: Array<{ n: number; at: number }> = []
  let [n, last, worst] = [0, 0, 0]
  const sent: number[] = []
  for (; time < seconds * 1000; time++) {
    while (coming.length > 0 && coming[0]!.at <= time) pace.arrived(coming.shift()!.n)
    if (time % 33 !== 0 || pace.free === 0) continue
    last = Math.max(last + gap, time + delay)
    pace.sent(++n)
    coming.push({ n, at: last })
    sent.push(time)
    if (time > 1_000) worst = Math.max(worst, last - time)
  }
  return { pace, fps: sent.filter((at) => at > 1_000).length / (seconds - 1), worst }
}

it('fills a long way: 30 frames a second at 200 ms there and back', () => {
  expect(drive(5, 200, 5).fps).toBeGreaterThan(28)
})

it('sends fewer frames over a narrow way instead of a longer delay', () => {
  // Ten frames a second is all that fits.
  const { fps, worst, pace } = drive(10, 100, 100)
  expect(fps).toBeGreaterThan(7)
  expect(fps).toBeLessThan(11)
  expect(worst).toBeLessThan(500)
  expect(pace.slow).toBe(true)
})

it('sends one at a time at least, however slow the way', () => {
  const { fps } = drive(20, 1_000, 1_000)
  expect(fps).toBeGreaterThan(0.4)
})

it('takes a confirmation for all the frames before it, and none twice', () => {
  const pace = new Pace(() => 0)
  for (const n of [1, 2, 3]) pace.sent(n)
  expect(pace.free).toBe(0)
  pace.arrived(3)
  expect(pace.onWay).toBe(0)
  const { free } = pace
  pace.arrived(2)
  expect(pace.free).toBe(free)
})
