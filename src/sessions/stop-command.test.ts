import { describe, expect, it, vi } from 'vitest'
import type { HandoffSession } from '../chain/relay.js'
import type { MachineChat } from '../machine/services.js'
import { fail } from '../notice/notice.js'
import type { Feed } from './feed.js'
import { memoryMailbox } from './mailbox.fixture.js'
import { settleMail } from './mailRelay.js'
import { commandStops, commandTarget, type CommandOutcome, type StopCommandDeps } from './stop-command.js'
import { stoppedCall, stoppedNote } from './stopped-note.js'

const SESSION = '11111111-2222-4333-8444-555555555555'
const now = () => new Date('2026-12-14T10:00:00.000Z')

describe('commandTarget', () => {
  const feed = (commands: Feed['commands']): Pick<Feed, 'lines' | 'commands'> => ({
    lines: [{ at: '', kind: 'tool', text: 'Run the tests', tool: 'toolu_2', detail: 'npm test' }],
    commands,
  })

  it('looks for a background command by its id', () => {
    expect(commandTarget(feed([{ tool: 'toolu_1', background: 'b1' }, { tool: 'toolu_2' }]), 'toolu_1')).toEqual({ background: 'b1' })
  })

  it('looks for the call of the turn by its text, told which commands it is not', () => {
    const alone = [{ tool: 'toolu_1', background: 'b1' }, { tool: 'toolu_2' }]
    expect(commandTarget(feed(alone), 'toolu_2')).toEqual({ command: 'npm test', first: true, others: false, inBackground: ['b1'] })
    expect(commandTarget(feed([{ tool: 'toolu_3' }, { tool: 'toolu_2' }]), 'toolu_2')).toEqual({ command: 'npm test', first: false, others: true, inBackground: [] })
  })

  it('knows no call that runs no more', () => {
    expect(commandTarget(feed([{ tool: 'toolu_1' }]), 'toolu_2')).toBeUndefined()
    expect(commandTarget(feed(undefined), 'toolu_2')).toBeUndefined()
  })
})

function rig(stopped: () => Promise<CommandOutcome>, over: Partial<StopCommandDeps> & { steered?: boolean; told?: boolean } = {}) {
  const mailbox = memoryMailbox(now)
  const calls: string[] = []
  const log: string[] = []
  const chat = {
    post: async (task: string, sessionId: string, text: string, files: string[]) => void mailbox.post(task, sessionId, text, files),
    withdraw: async (sessionId: string, text: string) => mailbox.withdraw(sessionId, text),
    stopCommand: async (_sessionId: string, tool: string) => {
      calls.push(`stop ${tool}, ${mailbox.waiting().length} waiting`)
      return stopped()
    },
    steer: async (_task: string, _session: HandoffSession, text: string) => (calls.push(`steer ${stoppedCall(text)}`), over.steered ?? false),
    tell: async (_task: string, _session: HandoffSession, text: string) => (calls.push(`tell ${stoppedCall(text)}`), over.told ?? false),
  } as unknown as MachineChat
  const stop = commandStops({
    sessions: () => [{ sessionId: 'another', task: 'ABC-2', lamp: 'working' }, { sessionId: SESSION, task: 'ABC-1', lamp: 'working' }],
    handoff: () => ({ sessionId: SESSION }) as HandoffSession,
    chatOf: () => chat,
    hooked: () => true,
    language: () => 'en',
    log: (line) => log.push(line),
    ...over,
  })
  return { stop: () => stop(SESSION, 'toolu_1', 'Wait for the log'), mailbox, calls, log }
}

describe('commandStops', () => {
  it('leaves the note for the hook of the stopped call before the stop', async () => {
    const { stop, mailbox, calls } = rig(async () => 'stopped')
    await stop()
    expect(calls).toEqual(['stop toolu_1, 1 waiting'])
    expect(mailbox.waiting().map((mail) => mail.text)).toEqual([stoppedNote('toolu_1', 'Wait for the log', 'en')])
    expect(mailbox.of(SESSION)).toEqual([])
  })

  it('takes the note back when the command was over already, and that is no error', async () => {
    const { stop, mailbox } = rig(async () => 'ended')
    await stop()
    expect(mailbox.waiting()).toEqual([])
  })

  it.each([
    ['the processes cannot be told apart', async () => 'unclear' as const, 'command.unclear'],
    ['the kill failed', async () => Promise.reject(new Error('taskkill')), 'command.failed'],
    ['the machine is of an older build', async () => Promise.reject(new Error('the machine knows no command chat.stopCommand')), 'command.oldMachine'],
    ['the agent has no such stop', async () => { throw fail('command.notSupported', {}) }, 'command.notSupported'],
  ])('takes the note back and says why when %s', async (_name, stopped, code) => {
    const { stop, mailbox } = rig(stopped)
    await expect(stop()).rejects.toMatchObject({ notice: { code } })
    expect(mailbox.waiting()).toEqual([])
  })

  it.each<[string, ReturnType<StopCommandDeps['sessions']>]>([
    ['is no longer known, another one still working', [{ sessionId: 'another', task: 'ABC-2', lamp: 'working' }]],
    ['has finished', [{ sessionId: SESSION, task: 'ABC-1', lamp: 'finished' }]],
  ])('says so and stops nothing when the session %s', async (_name, sessions) => {
    const { stop, calls } = rig(async () => 'stopped', { sessions: () => sessions })
    await expect(stop()).rejects.toMatchObject({ notice: { code: 'command.noSession' } })
    expect(calls).toEqual([])
  })

  it('stops the command of the pressed session, by its task, not of the first one listed', async () => {
    const { stop, mailbox, log } = rig(async () => 'stopped')
    await stop()
    expect(mailbox.waiting().map((mail) => mail.task)).toEqual(['ABC-1'])
    expect(log[0]).toContain('sessions: ABC-1: the user pressed')
  })

  it('tells a session without hooks after the stop, the way its chat messages go', async () => {
    const steered = rig(async () => 'stopped', { hooked: () => false, steered: true })
    await steered.stop()
    await vi.waitFor(() => expect(steered.log.at(-1)).toContain('was told'))
    expect(steered.calls).toEqual(['stop toolu_1, 0 waiting', 'steer toolu_1'])
    const told = rig(async () => 'stopped', { hooked: () => false, told: true })
    await told.stop()
    await vi.waitFor(() => expect(told.log.at(-1)).toContain('was told'))
    expect(told.calls).toEqual(['stop toolu_1, 0 waiting', 'steer toolu_1', 'tell toolu_1'])
    const ended = rig(async () => 'ended', { hooked: () => false })
    await ended.stop()
    expect(ended.calls).toEqual(['stop toolu_1, 0 waiting'])
  })

  it('only logs a note that did not go in: the command is stopped by then', async () => {
    const { stop, log } = rig(async () => 'stopped', { hooked: () => false })
    await stop()
    await vi.waitFor(() => expect(log.at(-1)).toContain('was not told'))
  })

  it('answers once the command is stopped, not once the session is told (BTN-2146)', async () => {
    const chat = { stopCommand: async () => 'stopped', steer: () => new Promise<boolean>(() => {}) } as unknown as MachineChat
    const { stop } = rig(async () => 'stopped', { hooked: () => false, chatOf: () => chat })
    await stop()
  })

  it('logs the press at once, and how long each step took with the outcome (BTN-2146)', async () => {
    let answer!: (outcome: CommandOutcome) => void
    const stopped = rig(() => new Promise((done) => (answer = done)))
    const stopping = stopped.stop()
    expect(stopped.log).toEqual([expect.stringMatching(/ABC-1: the user pressed "Stop the command" for toolu_1 /)])
    await vi.waitFor(() => expect(stopped.calls).toHaveLength(1))
    answer('stopped')
    await stopping
    expect(stopped.log[1]).toMatch(/: stopped \(the note \d+ ms, the machine \d+ ms\)$/)

    const failed = rig(async () => Promise.reject(new Error('taskkill')))
    await expect(failed.stop()).rejects.toThrow()
    expect(failed.log[1]).toMatch(/was not stopped: taskkill \(the note \d+ ms, the machine \d+ ms\)$/)
  })

  it('makes one stop of a double press, and another once it is over', async () => {
    const { stop, calls } = rig(async () => 'stopped')
    await Promise.all([stop(), stop()])
    expect(calls).toHaveLength(1)
    await stop()
    expect(calls).toHaveLength(2)
  })
})

describe('a note no hook took', () => {
  const settled = async (live: { sessionId: string; midTurn: boolean; asking: boolean } | undefined) => {
    let clock = now().getTime()
    const mailbox = memoryMailbox(() => new Date(clock))
    const resumed: string[] = []
    mailbox.post('ABC-1', SESSION, stoppedNote('toolu_1', 'Wait', 'en'), [])
    mailbox.post('ABC-1', SESSION, 'And the footer.', [])
    clock += 60_000
    await settleMail({
      mailbox, live: () => live, resume: async (_task, _sessionId, prompt) => (resumed.push(prompt), true), closed: async () => false,
      language: () => 'en', changed: () => {}, log: () => {}, now: () => new Date(clock),
    })
    return { mailbox, resumed }
  }

  it('starts no turn and is not given back, while the user\'s message beside it goes its way', async () => {
    const ended = await settled({ sessionId: SESSION, midTurn: false, asking: false })
    expect(ended.resumed).toHaveLength(1)
    expect(ended.resumed[0]).toContain('And the footer.')
    expect(stoppedCall(ended.resumed[0]!)).toBeNull()
    const gone = await settled(undefined)
    expect(gone.mailbox.of(SESSION).map((mail) => [mail.text, mail.fate])).toEqual([['And the footer.', 'returned']])
  })
})
