import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Look } from './mirror-look.js'
import { APART_MS, Verify } from './mirror-verify.js'

const look = (grid: Look['grid'], more: Partial<Look> = {}): Look => ({ doc: 'd1', width: 400, height: 400, grid, layer: [], ...more })

describe('Verify', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  /** A page with element 7 on top, that the mirror does not show; it was scrolled `scrolled` ms before each look. */
  const check = async (scrolled: number | undefined) => {
    const logged: string[] = []
    const redraw = vi.fn(async () => 'd2')
    const verify = new Verify({ url: () => 'https://example.com/', look: async () => look([7, 7], { scrolled }), redraw, log: (line) => void logged.push(line), exact: () => {} })
    const done = verify.check(look([3, 3]))
    await vi.advanceTimersByTimeAsync(APART_MS)
    await done
    return { logged, redraw }
  }

  it('redraws a page that differs and has stood still since before the mirror was looked at', async () => {
    expect((await check(5_000)).redraw).toHaveBeenCalledOnce()
    expect((await check(undefined)).redraw).toHaveBeenCalledOnce()
  })

  it('takes a file field the mirror draws between two rows of the grid for no difference (BTN-2749)', async () => {
    // In the page the field crosses a row of the grid: 8 points. Fonts of the mirror leave it between two rows.
    const page = look([9, 9, 9, 9, 9, 9, 9, 9, 3, 3], { scrolled: 5_000, names: { 9: 'input' } })
    const mirrored = look(new Array<number>(10).fill(3), { between: [3, 9] })
    const redraw = vi.fn(async () => 'd2')
    const exact = vi.fn()
    const verify = new Verify({ url: () => 'https://example.com/files', look: async () => page, redraw, log: () => {}, exact })
    const done = verify.check(mirrored)
    await vi.advanceTimersByTimeAsync(APART_MS)
    await done
    expect(redraw).not.toHaveBeenCalled()
    expect(exact).toHaveBeenCalledWith('https://example.com/files', true)
  })

  it.each([0, 300, APART_MS + 500])('compares nothing of a page scrolled %i ms before the second look', async (scrolled) => {
    const { logged, redraw } = await check(scrolled)
    expect(redraw).not.toHaveBeenCalled()
    expect(logged).toEqual([])
  })
})
