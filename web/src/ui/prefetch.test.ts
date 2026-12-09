import { describe, expect, it, vi } from 'vitest'
import { prefetchOnIdle } from './prefetch.js'

describe('prefetchOnIdle', () => {
  it('loads every chunk once the page is idle, not before', () => {
    let idle: (() => void) | undefined
    const host = { requestIdleCallback: (run: () => void) => void (idle = run), setTimeout: vi.fn() }
    const card = vi.fn(async () => ({}))
    const transcript = vi.fn(async () => ({}))
    prefetchOnIdle([card, transcript], host)
    expect(card).not.toHaveBeenCalled()
    idle?.()
    expect(card).toHaveBeenCalledOnce()
    expect(transcript).toHaveBeenCalledOnce()
    expect(host.setTimeout).not.toHaveBeenCalled()
  })

  it('falls back to a timer where the browser has no idle callback (Safari)', () => {
    let timer: (() => void) | undefined
    const host = { setTimeout: (run: () => void, ms: number) => void ((timer = run), expect(ms).toBeGreaterThan(0)) }
    const card = vi.fn(async () => ({}))
    prefetchOnIdle([card], host)
    expect(card).not.toHaveBeenCalled()
    timer?.()
    expect(card).toHaveBeenCalledOnce()
  })

  it('swallows a failed load: the chunk is fetched again when it is opened', async () => {
    let idle: (() => void) | undefined
    const failed = vi.fn(() => Promise.reject(new Error('offline')))
    prefetchOnIdle([failed], { requestIdleCallback: (run: () => void) => void (idle = run), setTimeout: vi.fn() })
    idle?.()
    await Promise.resolve()
    expect(failed).toHaveBeenCalledOnce()
  })
})
