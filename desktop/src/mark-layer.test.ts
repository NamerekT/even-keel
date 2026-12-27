import { describe, expect, it } from 'vitest'
import { placed, showPlace } from '../../src/browser/pick-page.js'
import type { PlaceMark } from '../../src/browser/place.js'
import { drawLayer, showLayer, type LayerMark } from './mark-layer.js'

// The scripts are text put together from shared parts: two parts naming the same thing is a syntax error in the site,
// and then nothing is drawn. Compiled without Electron, so that CI sees it.
describe('the scripts that draw and find marks in a site', () => {
  const box = { x: 1, y: 2, width: 3, height: 4 }
  const marks = [{ id: 'a', n: 1, words: 'one', active: true, anchor: {} as LayerMark['anchor'] }]

  it.each([
    ['drawLayer', drawLayer([], null)],
    ['drawLayer with marks, a frame and the pointer', drawLayer(marks, box, { x: 1, y: 2, n: 0, glide: 0 })],
    ['showLayer', showLayer(false)],
    ['placed', placed(null, [])],
    ['showPlace', showPlace({} as PlaceMark)],
  ])('%s is valid JavaScript', (_name, code) => {
    expect(() => new Function(code)).not.toThrow()
  })
})
