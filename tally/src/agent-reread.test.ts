import { describe, expect, it } from 'vitest'
import { AGENT_CALLS_VERSION, agentReread, type RereadMark } from './agent-reread.js'
import type { FileState, Store } from './load.js'
import { emptyBatch } from './parse.js'

const state: FileState = { path: '/a.jsonl', account: 'codex', offset: 1, size: 1, mtime: '', ino: '', head: '', headLen: 0 }
const store = (write: Store['write'] = async () => {}): Store => ({ files: async () => new Map(), write })

function memory(done: string | null = null): RereadMark & { value: string | null } {
  return {
    value: done,
    async done() {
      return this.value
    },
    async finish(version: string) {
      this.value = version
    },
  }
}

describe('agentReread', () => {
  it('tells nothing of an earlier read until a pass ends, and then everything of it', async () => {
    const mark = memory()
    const first = await agentReread(store(), mark)
    expect(first.stored(state)).toBeUndefined()
    await first.store.write(emptyBatch(), state)
    await first.finish()
    expect(mark.value).toBe(AGENT_CALLS_VERSION)
    expect((await agentReread(store(), mark)).stored(state)).toBe(state)
  })

  it('leaves the mark unset when a write of the pass failed, so that the files are read again', async () => {
    const mark = memory()
    const pass = await agentReread(store(async () => { throw new Error('the database is away') }), mark)
    await expect(pass.store.write(emptyBatch(), state)).rejects.toThrow('the database is away')
    await pass.finish()
    expect(mark.value).toBeNull()
  })
})
