import { describe, expect, it, vi } from 'vitest'
import { fail } from '../../../src/notice/notice.js'
import type { OpenCodeMovePlace } from '../../../src/opencode/move-places.js'
import { movable, moveEach, moveOffered } from './openCodeMoveOf.js'

const place = (rest: Partial<OpenCodeMovePlace> = {}): OpenCodeMovePlace => ({ name: 'Hub', online: true, version: '1.18.8', state: 'ready', commands: [], output: '', ...rest })

describe('the move to OpenCode 2 on the page', () => {
  it('offers the button while a place is not moved, and none without places', () => {
    expect(moveOffered([])).toBe(false)
    expect(moveOffered([place({ state: 'done' })])).toBe(false)
    expect(moveOffered([place({ state: 'done' }), place({ machine: 'a', online: false })])).toBe(true)
  })

  it('moves only a place on the link that can move by itself and is not moving', () => {
    expect(movable(place())).toBe(true)
    expect(movable(place({ state: 'failed' }))).toBe(true)
    expect([place({ online: false }), place({ blocker: 'notNpm' }), place({ state: 'installing' }), place({ state: 'done' })].map(movable)).toEqual([false, false, false, false])
  })

  it('asks each place on its own and keeps the refusal of one from the others', async () => {
    const command = vi.fn(async (_name: string, body?: Record<string, unknown>) => {
      if (body?.machine === 'a') throw fail('machines.offline', { name: 'Machine a' })
    })
    const refused = await moveEach([place(), place({ machine: 'a' }), place({ machine: 'b' })], command)
    expect(command.mock.calls).toEqual([['account/moveOpenCode', undefined], ['machines/moveOpenCode', { machine: 'a' }], ['machines/moveOpenCode', { machine: 'b' }]])
    expect(Object.keys(refused)).toEqual(['a'])
    expect(refused.a).toMatchObject({ code: 'machines.offline' })
  })
})
