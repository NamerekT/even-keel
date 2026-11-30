import { appendFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AccountHome } from '../account/homes.js'
import { codex } from './adapter.js'
import { RolloutFold } from './rollout.js'

const SESSION = '00000000-0000-4000-8000-000000000027'
const at = (minute: number) => new Date(Date.UTC(2026, 10, 30, 10, minute)).toISOString()
const picture = (index: number) =>
  JSON.stringify({ timestamp: at(index), type: 'response_item', payload: { type: 'function_call_output', call_id: `call-${index}`, output: [{ type: 'input_image', image_url: 'data:image/png;base64,Zmlyc3Q=' }] } })
const pictures = (from: number, to: number) => Array.from({ length: to - from }, (_, index) => picture(from + index)).join('\n') + '\n'

describe('Codex rollout reads (BTN-1927)', () => {
  let dir: string
  let file: string
  let home: AccountHome

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'even-keel-codex-folds-'))
    const sessions = join(dir, 'sessions', '2026', '11', '30')
    await mkdir(sessions, { recursive: true })
    file = join(sessions, `rollout-2026-11-30T10-00-00-${SESSION}.jsonl`)
    home = { key: 'example', dir, global: false, agent: 'codex' }
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await rm(dir, { recursive: true, force: true })
  })

  const setup = () => codex.setup({ env: () => ({}), timeoutMs: 1000, workDir: dir, checkedCli: () => false, log: () => {}, onCliChange: () => {} })

  it('folds a rollout once for the readers of the same time, then only the lines written since', async () => {
    await writeFile(file, pictures(0, 30))
    const push = vi.spyOn(RolloutFold.prototype, 'push')
    const agent = setup()

    const [feeds, records] = await Promise.all([
      Promise.all(Array.from({ length: 20 }, () => agent.feed(home, SESSION, 0))),
      Promise.all(Array.from({ length: 20 }, () => agent.record(home, SESSION))),
    ])
    for (const feed of feeds) expect(feed?.lines).toHaveLength(30)
    for (const record of records) expect(record?.sessionId).toBe(SESSION)
    // One fold for the feed, one for the record: each line read twice, never once a reader.
    expect(push).toHaveBeenCalledTimes(60)

    await appendFile(file, picture(30) + '\n')
    expect((await agent.feed(home, SESSION, 30))?.lines).toEqual([{ at: at(30), kind: 'image', text: '', tool: 'call-30', images: 1 }])
    expect((await agent.record(home, SESSION))?.sessionId).toBe(SESSION)
    expect(push).toHaveBeenCalledTimes(62)
  })

  it('keeps the outputs of calls in a fold of their own', async () => {
    await writeFile(file, pictures(0, 3))
    const push = vi.spyOn(RolloutFold.prototype, 'push')
    const agent = setup()
    expect((await agent.feed(home, SESSION, 0))?.lines).toHaveLength(3)
    expect((await agent.feed(home, SESSION, 0, [], { results: true }))?.lines).toHaveLength(3)
    expect((await agent.feed(home, SESSION, 0, [], { results: true }))?.lines).toHaveLength(3)
    expect(push).toHaveBeenCalledTimes(6)
  })

  it('reads a picture line by line, alike for the readers of the same time', async () => {
    await writeFile(file, pictures(0, 50))
    const agent = setup()
    const all = await Promise.all(Array.from({ length: 10 }, () => agent.image?.(home, SESSION, 'call-42', 0)))
    for (const image of all) expect(image).toEqual({ type: 'image/png', data: 'Zmlyc3Q=' })
    expect(await agent.image?.(home, SESSION, 'call-50', 0)).toBeUndefined()
  })
})
