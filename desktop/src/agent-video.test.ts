import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { site, type Site } from '../../src/browser/engine.fixture.js'
import { electron, runElectron } from '../../test/electron.fixture.js'

interface Seen {
  width: number
  height: number
  corners: string[]
  middle: string
  info: { width: number; height: number }
  pieces: number
}

/** Red to its edges; green once pressed. */
const PAGE = `<body style="margin:0;background:#f00;height:100vh" onmousedown="this.style.boxShadow='inset 0 0 0 100vmax #0f0'">`

describe.skipIf(electron === undefined)('the video of a tab of the app, in the real Electron', { timeout: 90_000 }, () => {
  let pages: Site
  let said: { first: Seen; pressed: Seen; resized: Seen; dense: Seen; failed: unknown; logged: string[] }

  beforeAll(async () => {
    pages = await site({ '/': PAGE })
    said = await runElectron('agent-video', [new URL(pages.origin).port], 80_000)
    expect(said.failed, JSON.stringify(said)).toEqual([])
  }, 90_000)

  afterAll(() => pages?.close())

  const filled = (seen: Seen, colour: string) => expect([...seen.corners, seen.middle]).toEqual(Array(5).fill(colour))

  it('shows the whole page', () => {
    filled(said.first, '100')
    expect(said.first).toMatchObject({ width: said.first.info.width, height: said.first.info.height })
  })

  it('wakes for a press on a page that stood still', () => {
    expect(said.pressed.pieces).toBeGreaterThan(said.first.pieces)
    filled(said.pressed, '010')
  })

  it('takes the size of who watches it', () => {
    expect(said.resized).toMatchObject({ width: 600, height: 700, info: { width: 600, height: 700 } })
    filled(said.resized, '010')
  })

  it('takes the density of the watcher\'s screen', () => {
    expect(said.dense).toMatchObject({ width: 1200, height: 1400, info: { width: 600, height: 700 } })
    filled(said.dense, '010')
  })
})
