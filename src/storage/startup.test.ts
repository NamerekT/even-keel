import { afterEach, describe, expect, it, vi } from 'vitest'
import { fail, notice } from '../notice/notice.js'
import { DatabaseHeldError } from './owner.js'
import { ServerWaitError } from './postgres-client.js'
import { startWithStorageRetry } from './startup.js'

afterEach(() => vi.useRealTimers())

describe('storage startup recovery', () => {
  const held = (pid = 123) => new DatabaseHeldError('state/even-keel', { pid, since: Date.now() })
  const page = () => ({ update: vi.fn(), close: vi.fn(async () => {}) })

  it('starts normally without opening a blocked page', async () => {
    const blocked = vi.fn()
    expect(await startWithStorageRetry({ prepare: vi.fn(), blocked, log: vi.fn() })).toBe(true)
    expect(blocked).not.toHaveBeenCalled()
  })

  it('waits through repeated refusals, updates the holder, and closes the page before starting', async () => {
    vi.useFakeTimers()
    const first = held()
    const second = held(456)
    const prepare = vi.fn().mockRejectedValueOnce(first).mockRejectedValueOnce(second).mockResolvedValue(undefined)
    const shown = page()
    const blocked = vi.fn(async () => shown)
    const log = vi.fn()
    const started = startWithStorageRetry({ prepare, blocked, log })
    await vi.advanceTimersByTimeAsync(2_999)
    expect(prepare).toHaveBeenCalledTimes(1)
    expect(shown.close).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(shown.update).toHaveBeenCalledWith(second, false)
    await vi.advanceTimersByTimeAsync(3_000)
    expect(await started).toBe(true)
    expect(blocked).toHaveBeenCalledExactlyOnceWith(first, expect.any(Function))
    expect(shown.close).toHaveBeenCalledOnce()
    expect(log).toHaveBeenCalledExactlyOnceWith('storage: database opened after waiting; starting the service')
    await vi.advanceTimersByTimeAsync(60_000)
    expect(prepare).toHaveBeenCalledTimes(3)
  })

  it('waits for a Postgres that does not let in yet', async () => {
    vi.useFakeTimers()
    const error = new ServerWaitError(notice('storage.serverUnreachable', { server: 'db.example.com:5432/even_keel' }))
    const prepare = vi.fn().mockRejectedValueOnce(error).mockResolvedValue(undefined)
    const shown = page()
    const blocked = vi.fn(async () => shown)
    const started = startWithStorageRetry({ prepare, blocked, log: vi.fn() })
    await vi.advanceTimersByTimeAsync(3_000)
    expect(await started).toBe(true)
    expect(blocked).toHaveBeenCalledExactlyOnceWith(error, expect.any(Function))
    expect(shown.close).toHaveBeenCalledOnce()
  })

  it('tries again at once when the page fixes the database, and waits for it after a wrong setting', async () => {
    vi.useFakeTimers()
    const server = 'db.example.com:5432/even_keel'
    const unreachable = new ServerWaitError(notice('storage.serverUnreachable', { server }))
    const foreign = fail('storage.serverForeign', { server, table: 'cost' })
    const prepare = vi.fn().mockRejectedValueOnce(unreachable).mockRejectedValueOnce(foreign).mockResolvedValue(undefined)
    let retry = () => {}
    const shown = page()
    const started = startWithStorageRetry({ prepare, blocked: async (_error, again) => ((retry = again), shown), log: vi.fn() })
    await vi.advanceTimersByTimeAsync(10)
    retry()
    await vi.advanceTimersByTimeAsync(10)
    expect(prepare).toHaveBeenCalledTimes(2)
    expect(shown.update).toHaveBeenCalledWith(foreign, true)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(prepare).toHaveBeenCalledTimes(2)
    retry()
    expect(await started).toBe(true)
    expect(shown.close).toHaveBeenCalledOnce()
  })

  it('marks the attempt after the page\'s save, not one that was already under way (BTN-2854)', async () => {
    vi.useFakeTimers()
    const refused = new ServerWaitError(notice('storage.serverRefused', { server: 'db.example.com:5432/even_keel' }))
    let fail = () => {}
    const slow = () => new Promise<void>((_resolve, reject) => (fail = () => reject(refused)))
    const prepare = vi.fn().mockRejectedValueOnce(refused).mockImplementationOnce(slow).mockRejectedValueOnce(refused).mockRejectedValueOnce(refused).mockResolvedValue(undefined)
    let retry = () => {}
    const shown = page()
    const started = startWithStorageRetry({ prepare, blocked: async (_error, again) => ((retry = again), shown), log: vi.fn() })
    await vi.advanceTimersByTimeAsync(3_000)
    retry()
    fail()
    await vi.advanceTimersByTimeAsync(10)
    expect(shown.update.mock.calls.map((call) => call[1])).toEqual([false, true])
    await vi.advanceTimersByTimeAsync(3_000)
    expect(shown.update.mock.calls.map((call) => call[1])).toEqual([false, true, false])
    await vi.advanceTimersByTimeAsync(3_000)
    expect(await started).toBe(true)
  })

  it('does not retry a non-ownership failure', async () => {
    vi.useFakeTimers()
    const error = new Error('damaged database')
    const prepare = vi.fn().mockRejectedValue(error)
    const shown = page()
    const blocked = vi.fn(async () => shown)
    expect(await startWithStorageRetry({ prepare, blocked, log: vi.fn() })).toBe(false)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(prepare).toHaveBeenCalledOnce()
    expect(blocked).toHaveBeenCalledExactlyOnceWith(error, expect.any(Function))
    expect(shown.close).not.toHaveBeenCalled()
  })

  it('replaces the refusal with a different error and stops retrying', async () => {
    vi.useFakeTimers()
    const error = new Error('unsupported schema')
    const prepare = vi.fn().mockRejectedValueOnce(held()).mockRejectedValue(error)
    const shown = page()
    const started = startWithStorageRetry({ prepare, blocked: async () => shown, log: vi.fn() })
    await vi.advanceTimersByTimeAsync(3_000)
    expect(await started).toBe(false)
    expect(shown.update).toHaveBeenCalledExactlyOnceWith(error, false)
    expect(shown.close).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(prepare).toHaveBeenCalledTimes(2)
  })
})
