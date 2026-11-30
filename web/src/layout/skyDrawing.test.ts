import { describe, expect, it } from 'vitest'
import { MOON_ROOM, moonGlide, moonSpot, seeded, skyStars, starPlace } from './skyDrawing.js'

describe('seeded', () => {
  it('gives the same numbers in [0, 1) for the same seed', () => {
    const one = seeded(7)
    const two = seeded(7)
    const numbers = Array.from({ length: 50 }, () => one())
    expect(numbers).toEqual(Array.from({ length: 50 }, () => two()))
    expect(numbers.every((value) => value >= 0 && value < 1)).toBe(true)
    expect(new Set(numbers).size).toBe(50)
  })
})

describe('skyStars', () => {
  it('fills three layers of depth inside the strip, the near ones few and the brightest with rays', () => {
    const stars = skyStars(1600, 52, seeded(1))
    const far = stars.filter((star) => star.z < 0.42)
    const near = stars.filter((star) => star.z >= 0.85)
    expect(far).toHaveLength(Math.ceil((1600 * 52) / 420))
    expect(near).toHaveLength(Math.ceil(Math.max(6, (1600 * 52) / 11000)))
    expect(stars.every((star) => star.x >= 0 && star.x < 1600 && star.y >= 0 && star.y < 52)).toBe(true)
    expect(stars.every((star) => star.spikes === star.z > 0.93)).toBe(true)
    expect(near.every((star) => star.r > far[0]!.r)).toBe(true)
  })

  it('keeps at least a few near stars on a phone', () => {
    expect(skyStars(390, 52, seeded(1)).filter((star) => star.z >= 0.85)).toHaveLength(6)
  })
})

describe('moonSpot', () => {
  it('stands in the free room between the navigation and the right blocks, a little to the right of its middle', () => {
    expect(moonSpot({ navRight: 600, asideLeft: 1400, height: 52 })).toEqual({ x: 1000 + 800 * 0.18, y: 52 * 0.48 })
  })

  it('is gone when the room is too narrow, so it never sits on the project name', () => {
    expect(moonSpot({ navRight: 200, asideLeft: 200 + MOON_ROOM, height: 52 })).toBeNull()
    expect(moonSpot({ navRight: 200, asideLeft: 150, height: 52 })).toBeNull()
  })
})

describe('moonGlide', () => {
  it('moves the shown moon part of the way to its new spot, more the longer the frame', () => {
    const short = moonGlide({ x: 0, y: 10 }, { x: 100, y: 20 }, 16)
    const long = moonGlide({ x: 0, y: 10 }, { x: 100, y: 20 }, 100)
    expect(short.x).toBeGreaterThan(0)
    expect(short.x).toBeLessThan(long.x)
    expect(long.x).toBeLessThan(100)
    expect((short.y - 10) / 10).toBeCloseTo(short.x / 100)
  })

  it('arrives within a second and stays put once there', () => {
    let shown = { x: 0, y: 0 }
    for (let elapsed = 0; elapsed < 1000; elapsed += 16) shown = moonGlide(shown, { x: 300, y: 0 }, 16)
    expect(shown).toEqual({ x: 300, y: 0 })
  })

  it('does not move on a frame from the past', () => {
    expect(moonGlide({ x: 0, y: 0 }, { x: 100, y: 0 }, -5)).toEqual({ x: 0, y: 0 })
  })
})

describe('starPlace', () => {
  const star = { x: 10, y: 20, z: 1, r: 1, a: 1, tint: '', twinkle: false, speed: 1, phase: 0, spikes: false }

  it('drifts left with time, the near layer faster, and wraps around the strip', () => {
    expect(starPlace(star, 0, { x: 0, y: 0 }, 100)).toEqual({ x: 10, y: 20 })
    expect(starPlace(star, 1, { x: 0, y: 0 }, 100).x).toBeCloseTo(10 - 5.6)
    expect(starPlace(star, 4, { x: 0, y: 0 }, 100).x).toBeCloseTo(100 + 10 - 4 * 5.6)
    expect(starPlace({ ...star, z: 0.2 }, 1, { x: 0, y: 0 }, 100).x).toBeGreaterThan(starPlace(star, 1, { x: 0, y: 0 }, 100).x)
  })

  it('moves against the pointer by its depth', () => {
    expect(starPlace(star, 0, { x: 0.5, y: 0.4 }, 100)).toEqual({ x: 5, y: 19 })
    expect(starPlace({ ...star, z: 0.5 }, 0, { x: 0.5, y: 0.4 }, 100)).toEqual({ x: 7.5, y: 19.5 })
  })
})
