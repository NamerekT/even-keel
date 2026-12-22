import { describe, expect, it } from 'vitest'
import { factsOf, momentsOf, onOneClock, wordsOf } from './motion-facts.js'
import type { Seen, SeenAnimation } from './motion-page.js'

const PACE = 1000 / 60
const slide: SeenAnimation = { name: 'slide', target: 'div', start: 1_000, end: 1_400, endless: false, state: 'finished', progress: null, peaks: [], smooth: true, replays: true }
/** Frames from 900 to 2000 at the usual pace, those within `held` missing. */
const seen = (over: Partial<Seen> = {}, held: [number, number][] = []): Seen => ({
  zero: 1_000, now: 2_000, origin: 0, long: [], animations: [slide], scripts: [], shifts: [], area: null,
  frames: Array.from({ length: 67 }, (_, index) => 900 + index * PACE).filter((at) => !held.some(([from, to]) => at > from && at < to)),
  ...over,
})

describe('factsOf', () => {
  it('finds nothing in even frames', () => {
    expect(factsOf(seen())).toMatchObject({ gaps: [], missed: 0, span: 400, wait: 0 })
    expect(wordsOf(seen())).toEqual(['moved: slide on div 0–400 ms', 'no missed frames, no layout shifts, every movement finished'])
  })

  it('counts the frames of the movement only', () => {
    expect(factsOf(seen({}, [[1_600, 1_800]])).missed).toBe(0)
    const { gaps, missed } = factsOf(seen({ long: [{ start: 1_190, end: 1_300, script: '105 ms in hold (app.js)' }] }, [[1_201, 1_299]]))
    expect(gaps).toEqual([{ at: expect.closeTo(200, 0), ms: 110, missed: 5, script: '105 ms in hold (app.js)' }])
    expect(missed).toBe(5)
  })

  it('does not take a rare late frame for a jerk, many of them it does', () => {
    const one = [[1_117, 1_149]] as [number, number][]
    expect(wordsOf(seen({}, one)).at(-1)).toContain('no missed frames')
    const many = Array.from({ length: 6 }, (_, index): [number, number] => [1_018 + index * 50, 1_049 + index * 50])
    expect(wordsOf(seen({}, many)).join()).toContain('none longer than 50 ms: the page draws slowly')
  })

  it('tells a late start and what is left open', () => {
    const late = { ...slide, start: 1_250, end: 1_650 }
    expect(wordsOf(seen({ animations: [late] }))).toContain('the movement began 250 ms after the input')
    const words = wordsOf(seen({ animations: [{ ...slide, state: 'cut', end: 1_120 }, { ...slide, endless: true, state: 'running' }], scripts: [{ target: 'p', what: 'content', start: 1_000, end: 1_990 }] }))
    expect(words.at(-2)).toBe('not finished: slide on div was cut off at 120 ms; slide on div has no end; content of p still changes by script')
    expect(words.at(-1)).toBe('no missed frames, no layout shifts')
  })

  it('names the shifts, at most five of them', () => {
    const shift = { target: 'p', dx: 0, dy: 40, start: 1_100, end: 1_100, times: 1 }
    expect(wordsOf(seen({ shifts: [shift, { ...shift, dy: 0 }, { ...shift, dx: -3, end: 1_300, times: 4 }] }))[1]).toBe('layout shifts: p by 0,+40 px at 100 ms; p there and back at 100 ms; p by -3,+40 px at 100–300 ms')
    expect(wordsOf(seen({ shifts: Array.from({ length: 8 }, () => shift) }))[1]).toMatch(/; and 3 more$/)
  })
})

describe('momentsOf', () => {
  it('has the quarters, the keyframes and the ends, none twice', () => {
    const two = seen({ animations: [{ ...slide, peaks: [1_130] }, { ...slide, start: 1_060, end: 1_300 }] })
    expect(momentsOf(two, 400, 12)).toEqual([0, 60, 100, 130, 150, 200, 250, 300, 400])
    expect(momentsOf(two, 400, 3)).toEqual([0, 200, 400])
  })
})

describe('onOneClock', () => {
  it('needs every movement to be an animation whose element is there', () => {
    expect(onOneClock(seen())).toBe(true)
    expect(onOneClock(seen({ animations: [slide, { ...slide, replays: false }] }))).toBe(false)
    expect(onOneClock(seen({ scripts: [{ target: 'p', what: 'style', start: 1, end: 2 }] }))).toBe(false)
    expect(onOneClock(seen({ animations: [] }))).toBe(false)
  })
})
