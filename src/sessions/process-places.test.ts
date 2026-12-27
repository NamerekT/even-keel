import { describe, expect, it } from 'vitest'
import { processPlaces } from './process-places.js'

describe('processPlaces', () => {
  it('names this process by its command line', async () => {
    const places = await processPlaces()

    expect(places.some((place) => place.includes('node'))).toBe(true)
    if (process.platform !== 'win32') expect(places).toContain(process.cwd())
  }, 60_000)
})
