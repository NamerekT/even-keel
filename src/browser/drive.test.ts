import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AGENT_MS, Drive, LIST_MS, QUIET_MS } from './drive.js'
import type { TabInput } from './live.js'

const press = (type: 'down' | 'up' | 'move'): TabInput => ({ kind: 'mouse', type, x: 1, y: 1 })
const wheel: TabInput = { kind: 'wheel', x: 1, y: 1, dx: 0, dy: 10 }

describe('Drive', () => {
  let held: string[]
  let drive: Drive

  beforeEach(() => {
    vi.useFakeTimers()
    held = []
    drive = new Drive({ hold: () => void held.push('hold'), release: () => void held.push('release') })
  })
  afterEach(() => vi.useRealTimers())

  const waits = async () => {
    let through = false
    void drive.free().then(() => (through = true))
    await vi.advanceTimersByTimeAsync(0)
    return { through: () => through }
  }

  it('is not taken by a mouse that only moves, nor by a new size or a name', async () => {
    drive.input([press('move'), { kind: 'size', width: 500, height: 500 }, { kind: 'name', name: 'Stand' }])
    expect(drive.driver).toBeNull()
    expect((await waits()).through()).toBe(true)
    expect(held).toEqual([])
  })

  it.each([
    ['a press', [press('down'), press('up')]],
    ['a wheel', [wheel]],
    ['a key', [{ kind: 'key', type: 'down', key: 'a', code: 'KeyA', keyCode: 65 }, { kind: 'key', type: 'up', key: 'a', code: 'KeyA', keyCode: 65 }]],
    ['an address', [{ kind: 'url', url: 'example.com' }]],
    ['a pasted text', [{ kind: 'text', text: 'a' }]],
  ] as Array<[string, TabInput[]]>)('is taken by %s until it has been quiet', async (_, batch) => {
    drive.input(batch)
    expect(drive.driver).toBe('person')
    const step = await waits()
    expect(step.through()).toBe(false)
    expect(drive.waits).toBe(true)
    await vi.advanceTimersByTimeAsync(QUIET_MS - 1)
    expect(step.through()).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(step.through()).toBe(true)
    expect(drive.waits).toBe(false)
    expect(held).toEqual(['hold', 'release'])
  })

  it('stays with the person while a list is open in the page, up to a minute', async () => {
    drive.input([wheel])
    drive.choosing(true)
    const step = await waits()
    await vi.advanceTimersByTimeAsync(QUIET_MS * 3)
    expect(step.through()).toBe(false)
    drive.choosing(false)
    await vi.advanceTimersByTimeAsync(QUIET_MS)
    expect(step.through()).toBe(true)

    drive.input([wheel])
    drive.choosing(true)
    const left = await waits()
    await vi.advanceTimersByTimeAsync(LIST_MS + QUIET_MS)
    expect(left.through()).toBe(true)
  })

  it('waits on while the person goes on', async () => {
    drive.input([wheel])
    const step = await waits()
    await vi.advanceTimersByTimeAsync(QUIET_MS - 100)
    drive.input([wheel])
    await vi.advanceTimersByTimeAsync(QUIET_MS - 100)
    expect(step.through()).toBe(false)
    await vi.advanceTimersByTimeAsync(100)
    expect(step.through()).toBe(true)
  })

  it('is kept by a button still held, however long it stands still', async () => {
    drive.input([press('down')])
    const step = await waits()
    await vi.advanceTimersByTimeAsync(QUIET_MS * 5)
    expect(step.through()).toBe(false)
    drive.input([press('up')])
    await vi.advanceTimersByTimeAsync(QUIET_MS)
    expect(step.through()).toBe(true)
  })

  it('is given back when the person leaves with a button held', async () => {
    drive.input([press('down')])
    const step = await waits()
    drive.left()
    await vi.advanceTimersByTimeAsync(QUIET_MS)
    expect(step.through()).toBe(true)
  })

  it('lets a waiting step go when the tab closes', async () => {
    drive.input([press('down')])
    const step = await waits()
    drive.close()
    await vi.advanceTimersByTimeAsync(0)
    expect(step.through()).toBe(true)
    expect(held).toEqual(['hold', 'release'])
  })

  it('is the agent\'s while its call works and a moment after', async () => {
    const told: Array<string | null> = []
    drive.onChange(() => told.push(drive.driver))
    await drive.working(async () => {
      expect(drive.driver).toBe('agent')
    })
    expect(drive.driver).toBe('agent')
    await vi.advanceTimersByTimeAsync(AGENT_MS)
    expect(drive.driver).toBeNull()
    expect(told).toEqual(['agent', null])
  })

  it('names the person while an agent\'s step waits for them', async () => {
    void drive.working(async () => {
      drive.input([wheel])
      await drive.free()
    })
    await vi.advanceTimersByTimeAsync(0)
    expect([drive.driver, drive.waits]).toEqual(['person', true])
    await vi.advanceTimersByTimeAsync(QUIET_MS)
    expect([drive.driver, drive.waits]).toEqual(['agent', false])
  })
})
