import { describe, expect, it } from 'vitest'
import { fitted, limits, panBy, transformOf, zoomTo, type Frame } from './pictureZoom.js'

const bare = { top: 0, right: 0, bottom: 0, left: 0 }
const frame = (width: number, height: number, source: { width: number; height: number }, inset = bare): Frame => ({ area: { width, height }, inset, source })

/** 1000×600 of room, a picture that fits it at 800×600. */
const wide = frame(1000, 600, { width: 3200, height: 2400 })
const middle = { x: 500, y: 300 }

describe('a picture whole', () => {
  it('sits in the middle of its room', () => {
    expect(fitted(wide)).toEqual({ scale: 1, left: 100, top: 0 })
  })

  it('keeps inside the insets and is never blown up', () => {
    const inset = { top: 60, right: 40, bottom: 20, left: 40 }
    expect(fitted(frame(1000, 600, { width: 100, height: 50 }, inset))).toEqual({ scale: 1, left: 450, top: 60 + (520 - 50) / 2 })
    expect(fitted(frame(1000, 600, { width: 5200, height: 5200 }, inset))).toEqual({ scale: 1, left: 240, top: 60 })
  })

  it('needs no transform, and a zoomed one is moved from where it lay', () => {
    expect(transformOf(fitted(wide), wide)).toBe('translate(0px, 0px) scale(1)')
    expect(transformOf({ scale: 2, left: -50, top: -10 }, wide)).toBe('translate(-150px, -10px) scale(2)')
  })
})

describe('zoom around a point', () => {
  it('keeps what is under the cursor there', () => {
    const point = { x: 400, y: 200 }
    const view = zoomTo(fitted(wide), 2, point, wide)
    expect(view.scale).toBe(2)
    // 300 px into the picture and 200 down, twice as far at double size.
    expect([view.left + 600, view.top + 400]).toEqual([point.x, point.y])
  })

  it('leaves no gap at an edge', () => {
    expect(zoomTo(fitted(wide), 2, { x: 0, y: 0 }, wide)).toEqual({ scale: 2, left: 0, top: 0 })
  })

  it('keeps a side that still fits in the middle', () => {
    const tall = frame(1000, 600, { width: 800, height: 2400 })
    expect(zoomTo(fitted(tall), 2, { x: 420, y: 600 }, tall)).toEqual({ scale: 2, left: 300, top: -600 })
  })

  it('takes the insets too, with no jump on the way', () => {
    const inset = { top: 60, right: 40, bottom: 20, left: 40 }
    const held = frame(1000, 600, { width: 5200, height: 5200 }, inset)
    const top = (scale: number) => zoomTo(fitted(held), scale, middle, held).top
    expect(top(1)).toBe(60)
    expect(top(1.0001)).toBeCloseTo(60, 1)
    expect(top(560 / 520)).toBeCloseTo(30)
    expect(top(600 / 520)).toBeCloseTo(0)
    expect(zoomTo(fitted(held), 3, { x: 500, y: 0 }, held).top).toBe(0)
  })

  it('ends at the whole picture and at the limit', () => {
    const near = zoomTo(fitted(wide), 2, { x: 10, y: 10 }, wide)
    expect(zoomTo(near, 0.2, middle, wide)).toEqual(fitted(wide))
    expect(zoomTo(near, 99, middle, wide).scale).toBe(4)
  })
})

describe('a drag', () => {
  it('moves a zoomed picture up to its edges and a whole one not at all', () => {
    const near = zoomTo(fitted(wide), 2, middle, wide)
    expect(panBy(near, 50, -20, wide)).toEqual({ scale: 2, left: near.left + 50, top: near.top - 20 })
    expect(panBy(near, 9999, -9999, wide)).toEqual({ scale: 2, left: 0, top: -600 })
    expect(panBy(fitted(wide), 70, 70, wide)).toEqual(fitted(wide))
  })
})

describe('the step and the limit', () => {
  it('ends at the file’s own size, and a step shows a pixel of the file by a pixel of the screen', () => {
    // A tall screenshot on a desktop: 120 px wide whole, its own 1280 in one click.
    const tall = frame(1200, 600, { width: 1280, height: 6400 })
    expect(limits(tall, 1).most).toBeCloseTo(1280 / 120)
    expect(limits(tall, 1).step).toBeCloseTo(1280 / 120)
    // A phone with three pixels to one: a 2560 px screenshot in 320.
    expect(limits(frame(320, 600, { width: 2560, height: 1600 }), 3)).toEqual({ step: 8 / 3, most: 8 })
  })

  it('is never less than twice the whole picture, with 2.5 the least limit', () => {
    expect(limits(frame(1000, 600, { width: 64, height: 64 }), 1)).toEqual({ step: 2, most: 2.5 })
    expect(limits(frame(1000, 600, { width: 1200, height: 600 }), 2)).toEqual({ step: 2, most: 2.5 })
  })
})
