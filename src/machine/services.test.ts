import { randomBytes } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MAX_BODY_BYTES } from '../link/protocol.js'
import { fail, noticeOf } from '../notice/notice.js'
import type { AccountControl } from '../server-control.js'
import { PART_BYTES, carriedTaskFile } from './carried-file.js'
import { MachineRecords } from './records.js'
import { bench, PROJECT, REPO, tick } from './remote.fixture.js'
import { CLONE_TELL_MS, cloneTold, fromCarried, remoteServices, type MachineServices, type RetainedRecords } from './services.js'

/** The machine's own services: each member records its call and answers from `answers`. */
function machineServices() {
  const calls: Array<[string, unknown[]]> = []
  const answers: Record<string, unknown> = {}
  const services = remoteServices(async (group, name, args) => {
    calls.push([`${group}.${name}`, args])
    const answer = answers[`${group}.${name}`]
    if (answer instanceof Error) throw answer
    return typeof answer === 'function' ? (answer as (...args: unknown[]) => unknown)(...args) : answer
  })
  return { services, calls, answers }
}

describe('the services of the machine over the link', () => {
  let stop: Array<() => void> = []

  const started = async () => {
    const machine = machineServices()
    const made = await bench(undefined, undefined, machine.services)
    const booted = made.boot('first')
    stop.push(() => booted.end.stop(), () => made.hub.stop())
    await booted.end.start()
    await tick()
    return { ...made, ...booted, ...machine, remote: made.remote.services() }
  }

  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    for (const each of stop) each()
    stop = []
    vi.useRealTimers()
  })

  it('makes the account controls on the machine, and their notice comes back by its code', async () => {
    const { remote, calls, answers, ran } = await started()
    await remote.account.add('claude', 'console')
    await remote.account.rename('work', '')
    expect(calls).toEqual([['account.add', ['claude', 'console']], ['account.rename', ['work', '']]])
    expect(ran.map((command) => [command.type, command.project])).toEqual([['account.add', undefined], ['account.rename', undefined]])
    answers['account.remove'] = fail('config.unknownProject', { key: 'work' })
    const removing = remote.account.remove('work').catch((error: unknown) => error)
    expect(noticeOf(await removing).code).toBe('config.unknownProject')
  })

  it('serves every member of the page accounts control', () => {
    const control: AccountControl = machineServices().services.account
    for (const name of ['add', 'renew', 'switchTo', 'switchApp', 'remove', 'keep', 'code', 'cancel'] as const) expect(control[name]).toBeTypeOf('function')
  })

  it('reads a transcript and carries a file of it whole', async () => {
    const { remote, answers } = await started()
    answers['transcript.feed'] = { lines: [{ text: 'Done.' }], turn: null }
    answers['transcript.image'] = { type: 'image/png', data: Buffer.from([137, 80, 78, 71]).toString('base64') }
    expect(await remote.transcript.feed('session-1', 0)).toEqual({ lines: [{ text: 'Done.' }], turn: null })
    const image = await remote.transcript.image('session-1', 'tool-1', 0)
    expect(image?.type).toBe('image/png')
    expect([...fromCarried(image as { data: string })]).toEqual([137, 80, 78, 71])
    expect(await remote.transcript.sharedFile('session-1', 'tool-1', 3)).toBeUndefined()
  })

  it('carries a file over the body limit a part at a time, byte for byte (EKR-230)', async () => {
    const { remote, answers, wire } = await started()
    wire.bodyLimit = MAX_BODY_BYTES
    const bytes = randomBytes(PART_BYTES * 2 + 77)
    const ref = 'ref-1'
    answers['transcript.sharedFile'] = { type: 'video/mp4', size: bytes.length, ref }
    const parts: unknown[][] = []
    const machineSide = async (...args: unknown[]) => {
      parts.push(args)
      const [, asked, offset, length] = args as [string, string, number, number]
      return asked === ref ? bytes.subarray(offset, offset + Math.min(length, PART_BYTES)).toString('base64') : undefined
    }
    answers['transcript.filePart'] = machineSide
    const carried = await remote.transcript.sharedFile('session-1', 'tool-1', 0)
    const file = carriedTaskFile(carried!, (asked, offset, length) => remote.transcript.filePart('session-1', asked, offset, length))
    const chunks: Buffer[] = []
    for await (const chunk of file.body) chunks.push(Buffer.from(chunk))
    expect(Buffer.concat(chunks).equals(bytes)).toBe(true)
    expect(parts).toHaveLength(3)
  })

  it('fails a call whose answer is over the body limit instead of leaving it waiting (EKR-230)', async () => {
    const { remote, answers, wire } = await started()
    wire.bodyLimit = 2_000
    answers['transcript.sharedFile'] = { type: 'video/mp4', data: 'x'.repeat(5_000) }
    const asked = remote.transcript.sharedFile('session-1', 'tool-1', 0).catch((error: unknown) => error)
    await tick(1_000)
    expect(noticeOf(await asked)).toEqual({ code: 'machine.answerTooLarge', params: { size: expect.stringMatching(/ MB$/), limit: '8.0 MB' } })
  })

  it('puts the files of a reply only into a folder the machine agreed to', async () => {
    const { remote, answers, ran } = await started()
    answers['chat.saveInbox'] = [`${REPO}/.claude/worktrees/abc-1/.temp/inbox/note.txt`]
    const file = { name: 'note.txt', data: Buffer.from('Hello').toString('base64') }
    expect(await remote.chat.saveInbox(PROJECT, `${REPO}/.claude/worktrees/abc-1`, [file])).toHaveLength(1)
    expect(ran.at(-1)).toMatchObject({ type: 'chat.saveInbox', project: PROJECT, folder: `${REPO}/.claude/worktrees/abc-1` })
    const outside = remote.chat.saveInbox(PROJECT, 'C:/elsewhere', [file]).catch((error: unknown) => error)
    await tick()
    expect(noticeOf(await outside).code).toBe('machine.commandRefused')
  })

  it("checks and clones a project's folder only where the machine agrees, and a check's refusal comes back whole", async () => {
    const { remote, answers, calls, ran } = await started()
    const source = { name: 'origin', url: 'https://forge.example.com/team/abc.git' }
    const others = [{ name: 'github', url: 'https://github.example.com/team/abc.git' }]
    const spec = { project: PROJECT, folder: REPO, remotes: [source, ...others], branch: 'main', claude: true }
    answers['folders.check'] = { code: 'pool.noBranch', params: { folder: REPO, branch: 'main' } }
    expect(await remote.folders.check('branch', spec)).toEqual({ code: 'pool.noBranch', params: { folder: REPO, branch: 'main' } })
    await remote.folders.clone(spec, source, others)
    await remote.folders.addRemotes({ project: PROJECT, folder: REPO, remotes: spec.remotes })
    expect(calls).toEqual([['folders.check', ['branch', spec]], ['folders.clone', [spec, source, others]], ['folders.addRemotes', [{ project: PROJECT, folder: REPO, remotes: spec.remotes }]]])
    expect(ran.map((command) => [command.type, command.project, command.folder])).toEqual([
      ['folders.check', PROJECT, REPO],
      ['folders.clone', PROJECT, REPO],
      ['folders.addRemotes', PROJECT, REPO],
    ])
    const elsewhere = remote.folders.addRemotes({ project: PROJECT, folder: 'C:/elsewhere', remotes: spec.remotes }).catch((error: unknown) => error)
    await tick()
    expect(noticeOf(await elsewhere).code).toBe('machine.commandRefused')
    const outside = remote.folders.check('repo', { ...spec, folder: 'C:/elsewhere' }).catch((error: unknown) => error)
    await tick()
    expect(noticeOf(await outside).code).toBe('machine.commandRefused')
  })

  it('tells the progress of a clone at most once per stage and interval', () => {
    const told: string[] = []
    let now = 0
    const tell = cloneTold((payload) => told.push(`${payload.progress.stage} ${payload.progress.percent}`), () => now)
    tell(PROJECT, REPO, { stage: 'receiving', percent: 1 })
    now = CLONE_TELL_MS - 1
    tell(PROJECT, REPO, { stage: 'receiving', percent: 2 })
    tell(PROJECT, REPO, { stage: 'resolving', percent: 3 })
    now += CLONE_TELL_MS
    tell(PROJECT, REPO, { stage: 'resolving', percent: 4 })
    expect(told).toEqual(['receiving 1', 'resolving 3', 'resolving 4'])
  })

  it('hands the machine the records the hub keeps for it', async () => {
    const { remote, calls } = await started()
    const records: RetainedRecords = {
      launches: [{ at: '2026-11-16T10:00:00.000Z', project: PROJECT, task: 'ABC-1', sessionId: 'session-1' } as RetainedRecords['launches'][number]],
      windows: [['session-1', 200_000]],
      mail: [],
    }
    await remote.records.restore(records)
    expect(calls).toEqual([['records.restore', [records]]])
  })

  it('keeps the launches the machine made before the hub handed its journal, each once', async () => {
    const records = new MachineRecords(async () => {})
    const entry = (sessionId: string, at: string) => ({ at, project: PROJECT, task: 'ABC-1', sessionId })
    const kept = entry('session-1', '2026-11-16T10:00:00.000Z')
    const taken = entry('session-2', '2026-11-16T11:00:00.000Z')
    const fresh = entry('session-3', '2026-11-16T12:00:00.000Z')
    await records.launch(taken)
    await records.launch(fresh)
    records.restore([kept, taken])
    expect(records.journal).toEqual([kept, taken, fresh])
  })

  // BTN-1803: the hub's launch on a machine elsewhere is the hub's record; the machine only learns of it.
  it("takes the hub's launch into the journal once, never sending it back", async () => {
    const sent: unknown[] = []
    const records = new MachineRecords(async (type, payload) => void sent.push([type, payload]))
    const launch = { at: '2026-11-16T10:00:00.000Z', project: PROJECT, task: 'ABC-1', sessionId: 'session-1', machine: 'machine-1' }
    records.launched(launch)
    records.launched(launch)
    expect(records.journal).toEqual([launch])
    expect(sent).toEqual([])
  })

  it('refuses a service the machine does not serve', async () => {
    const made = await bench()
    const booted = made.boot('first')
    stop.push(() => booted.end.stop(), () => made.hub.stop())
    await booted.end.start()
    await tick()
    const services: MachineServices = made.remote.services()
    const asked = services.transcript.note('session-1').catch((error: unknown) => error)
    await tick()
    expect(noticeOf(await asked).code).toBe('machine.commandFailed')
  })
})
