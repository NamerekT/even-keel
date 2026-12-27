import { describe, expect, it } from 'vitest'
import { placed, showPlace } from '../../src/browser/pick-page.js'
import type { PlaceMark } from '../../src/browser/place.js'
import { drawLayer, showLayer } from './mark-layer.js'

// The scripts are text put together from shared parts: two parts naming the same thing is a syntax error in the site,
// and then nothing is drawn. Compiled without Electron, so that CI sees it.
describe('the scripts that draw and find marks in a site', () => {
  it.each([
    ['drawLayer', drawLayer([], null)],
    ['showLayer', showLayer(false)],
    ['placed', placed(null, [])],
    ['showPlace', showPlace({} as PlaceMark)],
  ])('%s is valid JavaScript', (_name, code) => {
    expect(() => new Function(code)).not.toThrow()
  })
})
