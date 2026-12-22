import { describe, expect, it, vi } from 'vitest'
import { downloads, FRESH_MS } from './downloads.js'

const FILE = '/api/sessions/s-1/shared/call-1/0'

const setup = () => {
  const kept = new Map<string, string>()
  let at = 1_000_000
  let ids = 0
  const running = vi.fn(async (_id: string) => true)
  const open = () =>
    downloads({ now: () => at, id: () => `id-${++ids}`, running, store: { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => void kept.set(key, value) } })
  return { open, running, pass: (ms: number) => (at += ms) }
}

describe('one download of a file at a time (EKR-237)', () => {
  it('starts the first press at once and each file on its own', () => {
    const page = setup().open()
    expect(page.first(FILE)).toBe(`${FILE}?download=id-1`)
    expect(page.first(FILE)).toBeNull()
    expect(page.first('/api/sessions/s-1/shared/call-1/1')).toBe('/api/sessions/s-1/shared/call-1/1?download=id-2')
  })

  it('holds ten presses while the file is under way, even after a reload, then downloads it again', async () => {
    const { open, running, pass } = setup()
    const page = open()
    page.first(FILE)
    pass(FRESH_MS - 1)
    expect(await page.again(FILE)).toBeNull()
    expect(running).not.toHaveBeenCalled()
    pass(60_000)
    for (let press = 0; press < 10; press += 1) expect(await page.again(FILE)).toBeNull()
    const reloaded = open()
    expect(reloaded.first(FILE)).toBeNull()
    expect(await reloaded.again(FILE)).toBeNull()
    expect(running).toHaveBeenLastCalledWith('id-1')
    running.mockResolvedValue(false)
    expect(await reloaded.again(FILE)).toBe(`${FILE}?download=id-2`)
  })

  it('downloads all the same where the browser keeps nothing', async () => {
    const forbidden = () => { throw new Error('denied') }
    const page = downloads({ now: () => 0, id: () => 'id-1', running: async () => true, store: { getItem: forbidden, setItem: forbidden } })
    expect(page.first(FILE)).toBe(`${FILE}?download=id-1`)
    expect(page.first(FILE)).not.toBeNull()
  })
})
