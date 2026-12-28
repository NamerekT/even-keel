import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { site, type Site } from '../../src/browser/engine.fixture.js'
import { electron, runElectron } from '../../test/electron.fixture.js'

// Dark, with a few colours of its own: a change of tint is measured on them too.
const PAGE = `<title>Dark</title><meta name="color-scheme" content="dark"><body style="margin:0;background:#111;color:#ddd;font:16px sans-serif">
<div id="mark" style="margin:20px;width:300px;height:80px;background:#1f2937;color:#e5e7eb">A block to picture</div>
<div style="display:flex">${['#000', '#0b0f14', '#202020', '#7f1d1d', '#14532d', '#1e3a8a', '#808080'].map((color) => `<div style="width:100px;height:100px;background:${color}"></div>`).join('')}</div>
<button id="turn" onclick="document.body.style.background = '#333'">Turn</button>
<div style="height:1500px"></div><p>the end</p>`

interface Shot {
  shot: string
  got: string[]
  off: { count: number; most: number; box: number[]; png?: string }[]
}

// A Mac lets no window be captured without the person's permission to record the screen.
describe.skipIf(electron === undefined || process.platform === 'darwin')("the agent's pictures of a dark tab on view, in the real Electron", { timeout: 90_000 }, () => {
  let pages: Site
  let seen: { base: string; shots: Shot[]; broken: Shot['off']; cleared: Shot['off']; turned: boolean; failed?: string }

  beforeAll(async () => {
    pages = await site({ '/': PAGE })
    seen = await runElectron('agent-still', [pages.origin], 75_000)
    expect(seen.failed).toBeUndefined()
    // A frame that differed is worth looking at.
    const keep = (name: string, png: string) => writeFileSync(join(import.meta.dirname, '..', '.temp', `still-${name}.png`), Buffer.from(png.split(',')[1]!, 'base64'))
    for (const { shot, off } of seen.shots) off.forEach(({ png }, at) => png && keep(`${shot.replaceAll(' ', '-')}-${at}`, png))
    if (seen.shots.some(({ off }) => off.length > 0)) keep('base', seen.base)
  }, 90_000)
  afterAll(() => pages?.close())

  const offOf = ({ off }: Pick<Shot, 'off'>) => off.map(({ count, most, box }) => ({ count, most, box }))

  it('are all taken, and the capture sees the window change', () => {
    expect(seen.shots.map((each) => each.got.includes('image'))).toEqual(seen.shots.map(() => true))
    expect(seen.turned).toBe(true)
  })

  it('shows the person no frame unlike the page at the first one', () => {
    expect(offOf(seen.shots[0]!)).toEqual([])
  })

  it('shows none at the ones after it', () => {
    expect(seen.shots.slice(1).map((each) => [each.shot, offOf(each)])).toEqual(seen.shots.slice(1).map((each) => [each.shot, []]))
  })

  it('draws nothing for a picture that does not decode, and nothing once it is taken off', () => {
    expect([offOf({ off: seen.broken }), offOf({ off: seen.cleared })]).toEqual([[], []])
  })
})
