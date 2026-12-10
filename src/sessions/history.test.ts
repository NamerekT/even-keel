import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readSessionRecord, readTranscript, readTranscriptImage, transcriptFile } from './history.js'
import { promptPointer, writePromptFile } from './prompt-file.js'

const SESSION = '0a1b2c3d-1e04-43ce-b2ed-9b4a4eb36c23'

const entry = (timestamp: string, content: unknown[], extra: Record<string, unknown> = {}) =>
  JSON.stringify({
    type: 'assistant',
    timestamp,
    cwd: 'C:\repos\example\.claude\worktrees\abc-1',
    gitBranch: 'abc-1/work',
    message: { id: timestamp, model: 'claude-opus-5-5', content, usage: { input_tokens: 10, output_tokens: 5 } },
    ...extra,
  })

describe('readSessionRecord', () => {
  let projects: string

  beforeEach(() => {
    projects = mkdtempSync(join(tmpdir(), 'even-keel-history-'))
  })

  afterEach(() => {
    rmSync(projects, { recursive: true, force: true })
  })

  it('finds the transcript in any project folder and sums it up in full', async () => {
    const dir = join(projects, 'C--repos-example--claude-worktrees-abc-1')
    mkdirSync(dir)
    const lines = Array.from({ length: 40 }, (_, index) =>
      entry(new Date(Date.UTC(2026, 8, 27, 10, index)).toISOString(), [{ type: 'text', text: `step ${index}` }]),
    )
    writeFileSync(join(dir, `${SESSION}.jsonl`), lines.join('\n') + '\n')

    const record = await readSessionRecord(projects, SESSION)
    expect(record).toMatchObject({
      sessionId: SESSION,
      startedAt: '2026-09-27T10:00:00.000Z',
      lastActivityAt: '2026-09-27T10:39:00.000Z',
      workdir: 'C:\repos\example\.claude\worktrees\abc-1',
      branch: 'abc-1/work',
      apiError: null,
    })
    expect(record?.feed).toHaveLength(40)
    expect(record?.tokens.input).toBe(400)
  })

  it('returns nothing for an unknown session and refuses ids that are not session ids', async () => {
    expect(await readSessionRecord(projects, SESSION)).toBeUndefined()
    await expect(readSessionRecord(projects, '../secrets')).rejects.toThrow('not a session id')
    expect(await readTranscript(projects, SESSION)).toBeUndefined()
    await expect(readTranscript(projects, '../secrets')).rejects.toThrow('not a session id')
    expect(await transcriptFile(projects, SESSION)).toBeUndefined()
    await expect(transcriptFile(projects, '../secrets')).rejects.toThrow('not a session id')
  })

  it("returns nothing for another agent's session id, so the next account folder is asked", async () => {
    const other = 'ses_e962cff7affeVmf39ML5qd4PD7'
    expect(await readSessionRecord(projects, other)).toBeUndefined()
    expect(await readTranscript(projects, other)).toBeUndefined()
    expect(await transcriptFile(projects, other)).toBeUndefined()
    expect(await readTranscriptImage(projects, other, 'toolu_1', 0)).toBeUndefined()
  })

  // BTN-1505: a prompt too long for the command line reaches the session as a pointer to its file.
  it('shows the text of a prompt file in place of the pointer to it', async () => {
    const dir = join(projects, 'C--repos-example')
    mkdirSync(dir)
    const prompt = 'Задача ABC-1\n'.repeat(3_000)
    const pointer = promptPointer(await writePromptFile(projects, prompt))
    const first = { type: 'user', timestamp: '2026-09-27T09:59:00.000Z', cwd: projects, message: { role: 'user', content: pointer } }
    writeFileSync(join(dir, `${SESSION}.jsonl`), `${JSON.stringify(first)}\n`)
    expect((await readTranscript(projects, SESSION))?.lines[0]).toMatchObject({ kind: 'prompt', text: prompt.trim() })
  })

  it('reads the whole transcript with the first prompt and texts uncut', async () => {
    const dir = join(projects, 'C--repos-example')
    mkdirSync(dir)
    const long = 'word '.repeat(300).trim()
    const lines = [
      JSON.stringify({ type: 'user', timestamp: '2026-09-27T09:59:00.000Z', message: { role: 'user', content: 'ABC-1' } }),
      ...Array.from({ length: 40 }, (_, index) =>
        entry(new Date(Date.UTC(2026, 8, 27, 10, index)).toISOString(), [{ type: 'text', text: `${long} ${index}` }]),
      ),
    ]
    writeFileSync(join(dir, `${SESSION}.jsonl`), lines.join('\n') + '\n')

    const feed = await readTranscript(projects, SESSION)
    expect(feed?.lines).toHaveLength(41)
    expect(feed?.lines[0]).toMatchObject({ kind: 'prompt', text: 'ABC-1' })
    expect(feed?.lines[40]?.text).toBe(`${long} 39`)
    expect(feed?.turn).toEqual({ startedAt: '2026-09-27T09:59:00.000Z', tool: null })

    const tail = await readTranscript(projects, SESSION, 39)
    expect(tail?.lines.map((line) => line.text)).toEqual([`${long} 38`, `${long} 39`])
    expect((await readTranscript(projects, SESSION, 41))?.lines).toEqual([])
    expect(await transcriptFile(projects, SESSION)).toBe(join(dir, `${SESSION}.jsonl`))
  })

  it('answers readers of one transcript at the same time alike and sees lines written since (BTN-1838)', async () => {
    const dir = join(projects, 'C--repos-example')
    mkdirSync(dir)
    const file = join(dir, `${SESSION}.jsonl`)
    const at = (minute: number) => new Date(Date.UTC(2026, 8, 27, 10, minute)).toISOString()
    writeFileSync(file, Array.from({ length: 30 }, (_, index) => entry(at(index), [{ type: 'text', text: `text ${index}` }])).join('\n') + '\n')

    const [feeds, records] = await Promise.all([
      Promise.all(Array.from({ length: 20 }, () => readTranscript(projects, SESSION))),
      Promise.all(Array.from({ length: 20 }, () => readSessionRecord(projects, SESSION))),
    ])
    for (const feed of feeds) expect(feed?.lines).toHaveLength(30)
    for (const record of records) expect(record?.feed).toHaveLength(30)

    appendFileSync(file, entry(at(30), [{ type: 'text', text: 'text 30' }]) + '\n')
    expect((await readTranscript(projects, SESSION, 30))?.lines.map((line) => line.text)).toEqual(['text 30'])
    expect((await readSessionRecord(projects, SESSION))?.lastActivityAt).toBe(at(30))
  })

  it('reads a picture of a tool result by the call id and its place', async () => {
    const dir = join(projects, 'C--repos-example')
    mkdirSync(dir)
    const image = (data: string) => ({ type: 'image', source: { type: 'base64', media_type: 'image/png', data } })
    const result = (id: string, content: unknown[]) =>
      JSON.stringify({ type: 'user', timestamp: '2026-09-27T10:01:00.000Z', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content }] } })
    const lines = [
      entry('2026-09-27T10:00:00.000Z', [{ type: 'tool_use', id: 'toolu_1', name: 'Read', input: { file_path: 'a.png' } }]),
      result('toolu_2', [{ type: 'text', text: 'toolu_1' }]),
      result('toolu_1', [image('Zmlyc3Q='), image('c2Vjb25k')]),
    ]
    writeFileSync(join(dir, `${SESSION}.jsonl`), lines.join('\n') + '\n')

    expect(await readTranscriptImage(projects, SESSION, 'toolu_1', 1)).toEqual({ type: 'image/png', data: 'c2Vjb25k' })
    expect(await readTranscriptImage(projects, SESSION, 'toolu_1', 2)).toBeUndefined()
    expect(await readTranscriptImage(projects, SESSION, 'toolu_2', 0)).toBeUndefined()
    await expect(readTranscriptImage(projects, '../secrets', 'toolu_1', 0)).rejects.toThrow('not a session id')
  })

  it("reads the calls' outputs and the subagents' own files only when asked (BTN-1879)", async () => {
    const dir = join(projects, 'C--repos-example')
    mkdirSync(dir)
    const result = (uuid: string, id: string, content: unknown, extra: Record<string, unknown> = {}) =>
      JSON.stringify({ type: 'user', uuid, timestamp: '2026-09-27T10:01:00.000Z', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, ...extra }] } })
    const lines = [
      entry('2026-09-27T10:00:00.000Z', [{ type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: 'npm test' } }], { uuid: 'u1' }),
      result('u2', 'toolu_1', 'FAIL gateway\nport taken', { is_error: true }),
      entry('2026-09-27T10:02:00.000Z', [{ type: 'tool_use', id: 'toolu_2', name: 'Task', input: { description: 'find the port', prompt: 'find it', subagent_type: 'Explore' } }], { uuid: 'u3' }),
      // A sidechain entry left in the main file stays out, as before.
      entry('2026-09-27T10:02:30.000Z', [{ type: 'text', text: 'inside' }], { uuid: 'u4', isSidechain: true }),
      result('u5', 'toolu_2', [{ type: 'text', text: 'The port is 4748.' }]),
    ]
    writeFileSync(join(dir, `${SESSION}.jsonl`), lines.join('\n') + '\n')
    const subagents = join(dir, SESSION, 'subagents')
    mkdirSync(subagents, { recursive: true })
    const side = { isSidechain: true }
    writeFileSync(
      join(subagents, 'agent-a1b2.jsonl'),
      [
        JSON.stringify({ type: 'user', uuid: 's1', isSidechain: true, timestamp: '2026-09-27T10:02:01.000Z', message: { role: 'user', content: 'find it' } }),
        entry('2026-09-27T10:02:10.000Z', [{ type: 'tool_use', id: 'toolu_s', name: 'Grep', input: { pattern: 'port' } }], { uuid: 's2', ...side }),
        result('s3', 'toolu_s', 'src/port.ts:4748'),
      ].join('\n') + '\n',
    )
    writeFileSync(join(subagents, 'agent-a1b2.meta.json'), JSON.stringify({ agentType: 'Explore', description: 'find the port', toolUseId: 'toolu_2' }))

    const plain = await readTranscript(projects, SESSION)
    expect(plain?.lines.some((line) => line.result !== undefined || line.input !== undefined)).toBe(false)
    expect(plain?.subagents).toBeUndefined()

    const full = await readTranscript(projects, SESSION, 0, { results: true, subagents: true })
    expect(full?.lines.map((line) => [line.kind, line.entry, line.result])).toEqual([
      ['tool', 1, 'FAIL gateway\nport taken'],
      ['failed', 2, undefined],
      ['tool', 3, 'The port is 4748.'],
    ])
    expect(full?.lines[0]?.input).toEqual({ command: 'npm test' })
    expect(full?.subagents).toEqual([
      {
        id: 'a1b2',
        type: 'Explore',
        description: 'find the port',
        call: 'toolu_2',
        lines: [expect.objectContaining({ kind: 'prompt', text: 'find it', entry: 1 }), expect.objectContaining({ kind: 'tool', entry: 2, result: 'src/port.ts:4748' })],
      },
    ])
    expect((await readTranscript(projects, SESSION, 0, { subagents: true }))?.subagents?.[0]?.lines[1]?.result).toBeUndefined()
  })
})
