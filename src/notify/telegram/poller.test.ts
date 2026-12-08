import { describe, expect, it } from 'vitest'
import type { TelegramUpdate } from './api.js'
import { FakeTelegram, settle } from './api.fixture.js'
import { RETRY_FIRST_MS, TelegramPoller } from './poller.js'

function setup(offset?: number) {
  const api = new FakeTelegram()
  const handled: number[] = []
  const offsets: number[] = []
  const failures: unknown[] = []
  const waits: number[] = []
  const logs: string[] = []
  const poller = new TelegramPoller(api, offset, {
    update: async (update) => {
      if (update.update_id === 13) throw new Error('boom')
      handled.push(update.update_id)
    },
    offset: (next) => offsets.push(next),
    failed: (error) => failures.push(error),
    log: (line) => logs.push(line),
    wait: async (ms) => void waits.push(ms),
  })
  return { api, poller, handled, offsets, failures, waits, logs }
}

const update = (id: number): TelegramUpdate => ({ update_id: id })

describe('TelegramPoller', () => {
  it('handles the updates in order, keeps the offset and confirms it with the next call', async () => {
    const { api, poller, handled, offsets } = setup(10)
    api.push(update(10), update(11))
    poller.start()
    await settle()
    api.push(update(12))
    await settle()
    await poller.stop()
    expect(handled).toEqual([10, 11, 12])
    expect(offsets).toEqual([11, 12, 13])
    expect(api.offsets.slice(0, 3)).toEqual([10, 12, 13])
  })

  it('goes on past an update it could not handle, and logs it', async () => {
    const { api, poller, handled, offsets, logs } = setup()
    api.push(update(13), update(14))
    poller.start()
    await settle()
    await poller.stop()
    expect(handled).toEqual([14])
    expect(offsets).toEqual([14, 15])
    expect(logs).toEqual(['notify: a Telegram update was not handled: boom'])
  })

  it('waits longer after each failed poll and says when it works again', async () => {
    const { api, poller, failures, waits } = setup()
    const down = new Error('fetch failed')
    api.failures.push(down, down)
    api.push(update(1))
    poller.start()
    await settle()
    await poller.stop()
    expect(waits).toEqual([RETRY_FIRST_MS, RETRY_FIRST_MS * 2])
    expect(failures).toEqual([down, down, null])
  })
})
