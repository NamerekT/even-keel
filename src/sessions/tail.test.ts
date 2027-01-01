import { appendFileSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setImmediate } from 'node:timers/promises'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { TurnActivity } from './activity.js'
import type { AgentEntry } from './agents.js'
import { projectDirName } from './paths.js'
import { promptPointer, writePromptFile } from './prompt-file.js'
import { TranscriptTail } from './tail.js'

const SESSION = '86e70ef5-0000-4000-8000-000000000001'
const ROOT = 'C:\\repos\\example'
const WORKTREE = 'C:\\repos\\example\\.claude\\worktrees\\abc-1'

const line = (id: string, text: string) =>
  `${JSON.stringify({
    type: 'assistant',
    timestamp: '2026-01-01T10:00:00Z',
    message: { id, content: [{ type: 'text', text }] },
  })}\n`

const agent = (cwd: string): AgentEntry => ({ sessionId: SESSION, cwd, kind: 'background', startedAt: 0 })
const texts = (tail: TranscriptTail) => tail.fold.summary().feed.map((entry) => entry.text)

describe('TranscriptTail', () => {
  let projects: string
  const fileIn = (cwd: string) => join(projects, projectDirName(cwd), `${SESSION}.jsonl`)
  const write = (cwd: string, content: string) => {
    mkdirSync(join(projects, projectDirName(cwd)), { recursive: true })
    writeFileSync(fileIn(cwd), content)
  }
  const move = (from: string, to: string, extra: string) => {
    mkdirSync(join(projects, projectDirName(to)), { recursive: true })
    renameSync(fileIn(from), fileIn(to))
    appendFileSync(fileIn(to), extra)
  }

  beforeEach(() => {
    projects = mkdtempSync(join(tmpdir(), 'even-keel-projects-'))
  })

  afterEach(() => {
    rmSync(projects, { recursive: true, force: true })
  })

  it('reads new lines as the session appends them', async () => {
    write(ROOT, line('m1', 'first'))
    const tail = new TranscriptTail(projects, agent(ROOT))
    await tail.read()
    appendFileSync(fileIn(ROOT), line('m2', 'second'))
    await tail.read()

    expect(texts(tail)).toEqual(['first', 'second'])
  })

  it('shows the prompt a pointer stands for, read from the session folder', async () => {
    const pointer = promptPointer(await writePromptFile(projects, 'ABC-1 the whole prompt'))
    write(ROOT, `${JSON.stringify({ type: 'user', timestamp: '2026-01-01T10:00:00Z', cwd: projects, message: { role: 'user', content: pointer } })}\n`)
    const tail = new TranscriptTail(projects, agent(ROOT))
    await tail.read()

    expect(texts(tail)).toEqual(['ABC-1 the whole prompt'])
  })

  it('follows the transcript when the session moves into a worktree', async () => {
    write(ROOT, line('m1', 'first'))
    const tail = new TranscriptTail(projects, agent(ROOT))
    await tail.read()

    move(ROOT, WORKTREE, line('m2', 'in worktree'))
    await tail.read()

    expect(texts(tail)).toEqual(['first', 'in worktree'])
  })

  it('switches to the directory of the current cwd when both copies exist', async () => {
    write(ROOT, line('m1', 'first'))
    const tail = new TranscriptTail(projects, agent(ROOT))
    await tail.read()

    write(WORKTREE, line('m1', 'first') + line('m2', 'in worktree'))
    tail.follow(agent(WORKTREE))
    await tail.read()

    expect(texts(tail)).toEqual(['first', 'in worktree'])
  })

  it('rereads the transcript when it comes back rewritten under the same path', async () => {
    write(ROOT, line('m1', 'first') + line('m2', 'second'))
    const tail = new TranscriptTail(projects, agent(ROOT))
    await tail.read()

    move(ROOT, WORKTREE, '')
    await tail.read()
    rmSync(fileIn(WORKTREE))
    write(ROOT, line('m1', 'first') + line('m2', 'second') + line('m3', 'back in root'))
    await tail.read()

    expect(texts(tail)).toEqual(['first', 'second', 'back in root'])
  })

  it('waits quietly while the transcript is nowhere to be found', async () => {
    write(ROOT, line('m1', 'first'))
    const tail = new TranscriptTail(projects, agent(ROOT))
    await tail.read()
    rmSync(fileIn(ROOT))

    await expect(tail.read()).resolves.toBeUndefined()
    expect(texts(tail)).toEqual(['first'])
  })

  it('dates a quiet turn by its last output, not by the rows the CLI writes about its requests', async () => {
    const asked = Date.now() - 10 * 60_000
    const row = (type: string, at: number, extra: object = {}) => `${JSON.stringify({ type, timestamp: new Date(at).toISOString(), ...extra })}\n`
    const prompt = row('user', asked, { uuid: 'u1', message: { role: 'user', content: 'go' } })
    write(ROOT, prompt + row('api-request', asked + 1000, { id: 'r1' }))
    const busy: AgentEntry = { ...agent(ROOT), pid: 1, status: 'busy' }
    const tail = new TranscriptTail(projects, busy)
    const activity = new TurnActivity()
    const silentSince = async (now: number) => {
      await tail.read()
      return (await activity.read(busy, tail, now)).silentSince
    }
    expect(await silentSince(Date.now())).toBe(asked)

    // A retry of a stalled request, with the bookkeeping the CLI repeats after each request.
    appendFileSync(fileIn(ROOT), [
      row('api-request-blob', asked), row('api-request-shape', asked), row('api-request', asked + 181_000, { id: 'r2' }),
      row('api-request-route', asked), row('call-started', asked + 181_000), row('last-prompt', asked),
      row('system', asked + 181_000, { subtype: 'api_error', uuid: 'e1' }),
    ].join(''))
    expect(await silentSince(Date.now())).toBe(asked)

    const answered = Date.now()
    appendFileSync(fileIn(ROOT), row('assistant', asked, { uuid: 'a1', message: { id: 'm1', content: [{ type: 'thinking', thinking: '' }] } }))
    expect(await silentSince(answered)).toBe(answered)
  })

  it('shows the summary from before a long catch-up until the whole of it is folded', async () => {
    write(ROOT, line('m0', 'before'))
    const tail = new TranscriptTail(projects, agent(ROOT))
    await tail.read()
    const filler = 'x'.repeat(1000)
    appendFileSync(fileIn(ROOT), Array.from({ length: 2000 }, (_, at) => line(`m${at + 1}`, filler)).join(''))

    let done = false
    const reading = tail.read().finally(() => (done = true))
    const seen = new Set<number>()
    while (!done) {
      seen.add(tail.summary().feed.length)
      await setImmediate()
    }
    await reading

    expect([...seen]).toEqual([1])
    expect(tail.summary().feed.length).toBeGreaterThan(1)
  })
})
