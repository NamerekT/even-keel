import { describe, expect, it } from 'vitest'
import { CALL_IO_LIMIT, callIoOf } from './callIo.js'
import type { FeedLine } from './feed.js'

const call = (tool: string, extra: Partial<FeedLine> = {}): FeedLine => ({ at: '2026-12-10T10:00:00.000Z', kind: 'tool', text: 'Read a.ts', tool, ...extra })

describe('callIoOf', () => {
  it("gives the call's arguments and output by its id", () => {
    const lines = [call('t1', { input: { file_path: 'a.ts' }, result: 'one' }), call('t2', { input: { pattern: 'x' }, result: 'two' })]
    expect(callIoOf(lines, 't2')).toEqual({ input: { pattern: 'x' }, output: 'two' })
    expect(callIoOf(lines, 't3')).toBeUndefined()
  })

  it('leaves out what the agent does not keep', () => {
    expect(callIoOf([call('t1')], 't1')).toEqual({})
    expect(callIoOf([{ at: '', kind: 'failed', text: 'boom', tool: 't1' }], 't1')).toBeUndefined()
  })

  it('picks the file of a call that changed several by its subject', () => {
    const lines = [call('p', { subject: 'a.ts', input: { file_path: 'a.ts', diff: '+a' } }), call('p', { subject: 'b.ts', input: { file_path: 'b.ts', diff: '+b' } })]
    expect(callIoOf(lines, 'p', { subject: 'b.ts' })?.input).toEqual({ file_path: 'b.ts', diff: '+b' })
    expect(callIoOf(lines, 'p')?.input).toEqual({ file_path: 'a.ts', diff: '+a' })
  })

  it("keeps an output's end and a long argument's start within the limit, whole when asked for all", () => {
    const output = `${'a'.repeat(CALL_IO_LIMIT)}tail`
    const text = `head${'b'.repeat(CALL_IO_LIMIT)}`
    const lines = [call('t1', { input: { content: text, nested: { list: [text] }, n: 3 }, result: output })]
    const cut = callIoOf(lines, 't1')!
    expect(cut.output).toHaveLength(CALL_IO_LIMIT)
    expect(cut.output!.endsWith('tail')).toBe(true)
    expect(cut.outputSize).toBe(output.length)
    expect((cut.input!.content as string).startsWith('head')).toBe(true)
    expect(cut.input!.content).toHaveLength(CALL_IO_LIMIT)
    expect((cut.input!.nested as { list: string[] }).list[0]).toHaveLength(CALL_IO_LIMIT)
    expect(cut.input!.n).toBe(3)
    expect(cut.inputCut).toBe(true)
    expect(callIoOf(lines, 't1', { all: true })).toEqual({ input: lines[0]!.input, output })
  })

  it("keeps a long output's start when asked for it, and says so", () => {
    const output = `head${'a'.repeat(CALL_IO_LIMIT)}`
    const cut = callIoOf([call('t1', { result: output })], 't1', { start: true })!
    expect([cut.output!.startsWith('head'), cut.output!.length, cut.outputSize, cut.outputStart]).toEqual([true, CALL_IO_LIMIT, output.length, true])
    expect(callIoOf([call('t1', { result: 'short' })], 't1', { start: true })).toEqual({ output: 'short' })
  })
})
