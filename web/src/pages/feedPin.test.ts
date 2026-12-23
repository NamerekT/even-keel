import { describe, expect, it } from 'vitest'
import { afterScroll, feedRaised } from './feedPin.js'

describe('afterScroll', () => {
  it('puts a pinned feed at its end again when content grew before the scroll event came', () => {
    // The feed was put at 1863; by the event the content is 385 px taller.
    expect(afterScroll(true, null, 1863, 1863, 385)).toBe('end')
  })

  it('puts a pinned feed at its end again when the browser moved it up with no input of the reader', () => {
    // The box was taller for a moment, the position was clamped to 1183, then the box shrank back (BTN-1372).
    expect(afterScroll(true, null, 1183, 1212, 25)).toBe('end')
  })

  it('puts a pinned feed at its end again when the browser moved it up while the reader scrolls down', () => {
    expect(afterScroll(true, 'down', 1183, 1212, 25)).toBe('end')
  })

  it('stays pinned at its end', () => {
    expect(afterScroll(true, null, 2305, 2305, 0)).toBe('pinned')
  })

  it('lets the reader go up from a pinned feed', () => {
    expect(afterScroll(true, 'up', 1500, 1863, 400)).toBe('free')
    expect(afterScroll(true, 'any', 1500, 1863, 400)).toBe('free')
  })

  it('keeps a pinned feed at its end when the reader scrolls while content grows under them', () => {
    expect(afterScroll(true, 'any', 1863, 1863, 385)).toBe('end')
    expect(afterScroll(true, 'down', 1863, 1863, 385)).toBe('end')
  })

  it('lets the reader go up by the smallest step (EKR-253)', () => {
    expect(afterScroll(true, 'up', 1862, 1863, 1)).toBe('free')
    expect(afterScroll(true, 'up', 1862.66, 1863, 0.34)).toBe('free')
    expect(afterScroll(true, 'any', 1862, 1863, 1)).toBe('free')
  })

  it('leaves a feed the reader takes up free inside the slack (EKR-253)', () => {
    expect(afterScroll(false, 'up', 1855, 1856, 8)).toBe('free')
    expect(afterScroll(false, 'any', 1855, 1856, 8)).toBe('free')
    // Its inertia runs on past the input.
    expect(afterScroll(false, null, 1855, 1856, 8)).toBe('free')
  })

  it('keeps a pinned feed where it is while the browser clamps it to its end under a press', () => {
    expect(afterScroll(true, 'any', 1800, 1863, 0.4)).toBe('pinned')
  })

  it('stays pinned when a finger that turned back lets an overscrolled feed bounce to its end', () => {
    expect(afterScroll(true, 'up', 1870, 1893, -7)).toBe('pinned')
    expect(afterScroll(true, 'up', 1863, 1870, 0)).toBe('pinned')
  })

  it('does not pull a feed the reader leads down the last pixels to its end', () => {
    expect(afterScroll(true, 'down', 1853, 1852, 10)).toBe('pinned')
  })

  it('pins a free feed the reader brought back to its end', () => {
    expect(afterScroll(false, 'down', 2300, 1500, 5)).toBe('pinned')
    // The last pixel down after a move up: no scroll comes after it.
    expect(afterScroll(false, 'up', 2300, 2299.5, 0)).toBe('pinned')
  })

  it('leaves a free feed free far from its end, input or not', () => {
    expect(afterScroll(false, 'down', 2000, 1500, 300)).toBe('free')
    expect(afterScroll(false, null, 2000, 1500, 300)).toBe('free')
  })

  it('keeps a feed let go by an opened fold free when the scroll at its end was not the reader\'s', () => {
    // Loaded output shrank the opened call and the browser clamped the feed to its end (EKR-217).
    expect(afterScroll(false, null, 2300, 2300, 0, true)).toBe('free')
  })

  it('pins a feed let go by an opened fold once the reader brings it back to its end', () => {
    expect(afterScroll(false, 'down', 2300, 2200, 0, true)).toBe('pinned')
  })
})

describe('feedRaised', () => {
  it('stays down while the feed is pinned, however far the gap', () => {
    expect(feedRaised(false, true, 400)).toBe(false)
  })

  it('stays down when the reader left the end by less than the margin', () => {
    // A field that shrank by three lines here would bring the end back into the slack and pin the feed again.
    expect(feedRaised(false, false, 60)).toBe(false)
  })

  it('rises once the reader took the feed up past the margin', () => {
    expect(feedRaised(false, false, 200)).toBe(true)
  })

  it('stays raised while the feed is free, even back inside the margin', () => {
    expect(feedRaised(true, false, 40)).toBe(true)
  })

  it('comes down when the feed is pinned again', () => {
    expect(feedRaised(true, true, 0)).toBe(false)
  })
})
