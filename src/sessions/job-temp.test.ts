import { existsSync } from 'node:fs'
import { chmod, mkdir, mkdtemp, readdir, rm, symlink, unlink, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { AgentEntry } from './agents.js'
import { cleanTempFolders, listTempFolders, type CleanOptions, type TempHome } from './job-temp.js'

const SESSION = '11111111-aaaa-bbbb-cccc-000000000001'
const JOB = SESSION.slice(0, 8)

let root: string
let homes: TempHome[]

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'job-temp-'))
  homes = [{ key: 'global', dir: join(root, 'global') }, { key: 'second', dir: join(root, 'second') }]
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

const jobDir = (job = JOB, home = 'global') => join(root, home, 'jobs', job)
const inTmp = (path: string, job = JOB, home = 'global') => join(jobDir(job, home), 'tmp', path)

async function put(path: string, text = 'x'): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, text)
}

async function job(name = JOB, state: object | null = { sessionId: SESSION }, home = 'global'): Promise<void> {
  await mkdir(join(jobDir(name, home), 'tmp'), { recursive: true })
  if (state !== null) await put(join(jobDir(name, home), 'state.json'), JSON.stringify(state))
  await put(join(jobDir(name, home), 'timeline.jsonl'), '{}')
}

const agent = (fields: Partial<AgentEntry>): AgentEntry => ({ id: JOB, sessionId: SESSION, account: 'global', cwd: root, kind: 'background', startedAt: 0, ...fields })

const clean = (targets: { home?: string; job?: string; idleBefore?: number }[] = [{}], options: Partial<CleanOptions> = {}) =>
  cleanTempFolders(homes, targets.map((each) => ({ home: 'global', job: JOB, ...each })), { agents: [], places: async () => [], ...options })

describe('listTempFolders', () => {
  it('lists the folders that hold something, with the sessions their job names', async () => {
    await job()
    await put(inTmp('notes.txt'))
    await job('22222222', { sessionId: '22222222-x', resumeSessionId: '33333333-y' }, 'second')
    await put(inTmp('a/b', '22222222', 'second'))
    await job('44444444', null)
    await put(inTmp('left', '44444444'))
    await job('55555555')

    expect((await listTempFolders(homes)).sort((a, b) => a.job.localeCompare(b.job))).toEqual([
      { home: 'global', job: JOB, sessionIds: [SESSION] },
      { home: 'second', job: '22222222', sessionIds: ['22222222-x', '33333333-y'] },
      { home: 'global', job: '44444444', sessionIds: [] },
    ])
  })
})

describe('cleanTempFolders', () => {
  it('empties the folder and keeps the job, its state and the folder itself', async () => {
    await job()
    await put(inTmp('shot.png'), 'abcd')
    await put(inTmp('repo/.git/objects/ab'), 'ef')

    const cleaned = await clean()

    expect(cleaned).toMatchObject({ folders: 1, files: 2, bytes: 6, left: [] })
    expect(await readdir(join(jobDir(), 'tmp'))).toEqual([])
    expect((await readdir(jobDir())).sort()).toEqual(['state.json', 'timeline.jsonl', 'tmp'])
  })

  it('leaves the folders that are not named', async () => {
    await job()
    await put(inTmp('a'))
    await job('22222222')
    await put(inTmp('b', '22222222'))

    await clean()

    expect(existsSync(inTmp('b', '22222222'))).toBe(true)
  })

  it('removes a link and keeps its target', async () => {
    await job()
    const outside = join(root, 'outside')
    await put(join(outside, 'kept.txt'))
    await symlink(outside, inTmp('link'), 'junction')

    await clean()

    expect(await readdir(join(jobDir(), 'tmp'))).toEqual([])
    expect(existsSync(join(outside, 'kept.txt'))).toBe(true)
  })

  it('does not enter a temporary folder that is itself a link', async () => {
    await mkdir(jobDir(), { recursive: true })
    const outside = join(root, 'outside')
    await put(join(outside, 'kept.txt'))
    await symlink(outside, join(jobDir(), 'tmp'), 'junction')

    await clean()

    expect(existsSync(join(outside, 'kept.txt'))).toBe(true)
    expect(await listTempFolders(homes)).toEqual([])
  })

  it('removes a read-only file in a read-only folder', async () => {
    await job()
    await put(inTmp('pack/object'))
    await chmod(inTmp('pack/object'), 0o444)
    await chmod(inTmp('pack'), 0o555)

    const cleaned = await clean()

    expect(cleaned.left).toEqual([])
    expect(await readdir(join(jobDir(), 'tmp'))).toEqual([])
  })

  it('leaves a held file and goes on with the rest', async () => {
    await job()
    await put(inTmp('held.log'))
    await put(inTmp('other'))

    const cleaned = await clean([{}], {
      io: { unlink: async (path) => (path.endsWith('held.log') ? Promise.reject(Object.assign(new Error('busy'), { code: 'EBUSY' })) : unlink(path)) },
    })

    expect(cleaned.left).toEqual([inTmp('held.log')])
    expect(await readdir(join(jobDir(), 'tmp'))).toEqual(['held.log'])
  })

  it.each([
    ['live', agent({ pid: 1 })],
    ['resting', agent({ resting: true })],
    ['waiting for an answer', agent({ state: 'blocked' })],
    ['starting', agent({ state: 'working' })],
    ['live under another job id', agent({ id: 'ffffffff', pid: 1 })],
    ['live in a copy in another folder', agent({ id: 'ffffffff', account: 'second', pid: 1 })],
  ])('leaves a session that is %s', async (_name, live) => {
    await job()
    await put(inTmp('a'))

    expect(await clean([{}], { agents: [live] })).toMatchObject({ folders: 0 })
    expect(existsSync(inTmp('a'))).toBe(true)
  })

  it.each([
    ['done', agent({ state: 'done' })],
    ['stopped', agent({ state: 'stopped' })],
    ['abandoned', agent({ state: 'working', abandoned: true })],
    ['another session’s', agent({ id: 'ffffffff', sessionId: 'ffffffff-x', pid: 1 })],
  ])('cleans when the listed session is %s', async (_name, listed) => {
    await job()
    await put(inTmp('a'))

    expect(await clean([{}], { agents: [listed] })).toMatchObject({ folders: 1 })
  })

  it.each([
    ['works in it', () => inTmp('server')],
    ['runs a script from it', () => `node ${inTmp('serve.js')} --port 1`],
  ])('leaves a folder a process %s', async (_name, place) => {
    await job()
    await put(inTmp('server/a'))

    expect(await clean([{}], { places: async () => [place()] })).toMatchObject({ folders: 0 })
    expect(existsSync(inTmp('server/a'))).toBe(true)
  })

  it('cleans nothing when the processes cannot be listed', async () => {
    await job()
    await put(inTmp('a'))

    await expect(clean([{}], { places: () => Promise.reject(new Error('no listing')) })).rejects.toThrow('no listing')
    expect(existsSync(inTmp('a'))).toBe(true)
  })

  it('by the idle rule, leaves a session whose transcript was written since', async () => {
    const transcript = join(root, 'transcript.jsonl')
    await put(transcript)
    await job(JOB, { sessionId: SESSION, linkScanPath: transcript })
    await put(inTmp('a'))
    const written = new Date('2026-01-10T00:00:00Z')
    await utimes(transcript, written, written)

    expect(await clean([{ idleBefore: written.getTime() - 1 }])).toMatchObject({ folders: 0 })
    expect(await clean([{ idleBefore: written.getTime() + 1 }])).toMatchObject({ folders: 1 })
  })

  it('by the idle rule without a transcript, goes by the job’s timeline', async () => {
    await job(JOB, null)
    await put(inTmp('a'))
    const written = new Date('2026-01-10T00:00:00Z')
    await utimes(join(jobDir(), 'timeline.jsonl'), written, written)

    expect(await clean([{ idleBefore: written.getTime() - 1 }])).toMatchObject({ folders: 0 })
    expect(await clean([{ idleBefore: written.getTime() + 1 }])).toMatchObject({ folders: 1 })
  })

  it('takes no path for a job name, and no folder it does not know', async () => {
    await put(join(root, 'global', 'tmp', 'a'))

    expect(await clean([{ job: '..' }, { job: '../jobs' }, { home: 'nobody' }])).toMatchObject({ folders: 0 })
    expect(existsSync(join(root, 'global', 'tmp', 'a'))).toBe(true)
  })
})
