import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { site, type Site } from '../../src/browser/engine.fixture.js'
import { electron, runElectron } from '../../test/electron.fixture.js'

const PAGE = `<title>Start</title><meta name="viewport" content="width=device-width"><button id="press" onclick="document.title = 'Pressed'">Press</button> <button id="other">Other</button> <input id="file" type="file">`

describe.skipIf(electron === undefined)('a tab of the app watched elsewhere, in the real Electron', { timeout: 60_000 }, () => {
  let pages: Site
  let seen: Record<string, unknown>

  beforeAll(async () => {
    pages = await site({ '/': PAGE })
    seen = await runElectron('agent-seen', [pages.origin])
    expect(seen.failed).toBeUndefined()
  }, 60_000)
  afterAll(() => pages?.close())

  it('is shown out of sight, at the size of who watches it', () => {
    expect([seen.first, seen.phone, seen.again]).toEqual(['1280x800', '400x700', '410x710'])
  })

  it('shows no picture of a part of it in the place of the whole', () => {
    expect((seen.whole as string[]).filter((each) => each !== '400x700')).toEqual([])
  })

  it('keeps the size of its place while a window shows it', () => {
    expect([seen.inSight, seen.kept, seen.back]).toEqual(['900x600', '900x600', '900x600'])
  })

  it("takes the theme of who watches it out of sight, and the app's in sight (BTN-2441)", () => {
    expect(seen.themed).toBe(true)
  })

  it("is the person's after a touch of theirs elsewhere", () => {
    expect(seen.driver).toBe('person')
  })

  it("asks for a file at this computer only after a press here", () => {
    expect([seen.elsewhere, seen.here]).toEqual([0, 1])
  })

  it('hears the end of what was held when the keyboard leaves it, and not as the person (BTN-2648)', () => {
    expect(seen.letGo).toEqual(['keydown Alt AltLeft 18', 'mousedown 0', 'keyup Alt AltLeft 18', 'mouseup 0'])
    expect([seen.asThePerson, seen.menu]).toEqual([0, false])
  })

  it("has the agent's pointer drawn in it only while no picture of it is taken", () => {
    expect([seen.layer, seen.after]).toEqual(['hidden', 'visible'])
  })
})
