import { describe, expect, it } from 'vitest'
import { commandProcesses, type CommandProcess, type CommandSnapshot, type CommandTarget } from './command-processes.js'

const CLI = 100
const AHEAD = 'bash.exe -c "(( BASH_VERSINFO[0] * 100 >= 404 )) && \\builtin printf . >> \\"$__CLAUDE_MARK_PATH\\""'
const ORDINARY = { command: 'npm test', first: true, others: false, inBackground: [] } satisfies CommandTarget

const process = (pid: number, ppid: number, command = '', startedAt?: number): CommandProcess => ({ pid, ppid, command, ...(startedAt === undefined ? {} : { startedAt }) })

/** A shell started ahead that runs a command: its wrapper, the shell and a `node` whose parent is gone. */
const busy = (id: string, pid: number) => ({
  processes: [process(pid, CLI, AHEAD), process(pid + 1, pid, AHEAD), process(pid + 2, 9999, 'node vitest')],
  outputs: [{ id, size: 0, holders: [pid, pid + 1, pid + 2] }],
})
const spare = (id: string, pid: number) => ({
  processes: [process(pid, CLI, AHEAD), process(pid + 1, pid, AHEAD)],
  outputs: [{ id, size: 0, holders: [pid, pid + 1] }],
})
const cold = (id: string, pid: number, command: string) => ({
  processes: [process(pid, CLI, `bash.exe -c "source /c/x.sh && eval '${command}' < /dev/null"`)],
  outputs: [{ id, size: 0, holders: [pid] }],
})
const together = (...parts: CommandSnapshot[]): CommandSnapshot => ({
  processes: [process(CLI, 1, 'claude'), ...parts.flatMap((part) => part.processes)],
  outputs: parts.flatMap((part) => part.outputs),
})

describe('commandProcesses', () => {
  it('finds a background command by its id, the orphan that holds its output included', () => {
    const found = commandProcesses(together(busy('b1', 200), busy('b2', 300)), CLI, { background: 'b2' })
    expect(found).toEqual({ root: 300, pids: [300, 302, 301] })
  })

  it('never takes init for an orphan, though it holds the output: under it is every process of the machine', () => {
    const { processes, outputs } = cold('b1', 200, 'npm test')
    const snapshot = { processes: [process(1, 0, 'init'), process(CLI, 1, 'claude'), process(500, 1, 'stranger'), ...processes], outputs: [{ ...outputs[0]!, holders: [200, 1] }] }
    expect(commandProcesses(snapshot, CLI, { background: 'b1' })).toEqual({ root: 200, pids: [200] })
  })

  it('says ended for a background command without a shell of this session, leftovers of it or not', () => {
    expect(commandProcesses(together(busy('b1', 200)), CLI, { background: 'b2' })).toBe('ended')
    const leftover = { processes: [process(400, 9999, 'node server')], outputs: [{ id: 'b2', size: 5, holders: [400] }] }
    expect(commandProcesses(together(leftover), CLI, { background: 'b2' })).toBe('ended')
  })

  it('takes the one running command of the turn, never the idle shell started ahead nor a background command', () => {
    const snapshot = together(busy('b1', 200), spare('b3', 400), busy('b2', 300))
    expect(commandProcesses(snapshot, CLI, { ...ORDINARY, inBackground: ['b1'] })).toEqual({ root: 300, pids: [300, 302, 301] })
  })

  it('takes a silent childless command only when no other shell could be it', () => {
    expect(commandProcesses(together(spare('b1', 200)), CLI, ORDINARY)).toEqual({ root: 200, pids: [200, 201] })
    expect(commandProcesses(together(spare('b1', 200), spare('b2', 300)), CLI, ORDINARY)).toBe('unclear')
  })

  it('refuses when two running commands could be the call', () => {
    expect(commandProcesses(together(busy('b1', 200), busy('b2', 300)), CLI, ORDINARY)).toBe('unclear')
  })

  it('finds a command by its text where the process carries it, whatever else runs', () => {
    const snapshot = together(busy('b1', 200), cold('b2', 300, 'npm test'), cold('b3', 400, 'npm run lint'))
    expect(commandProcesses(snapshot, CLI, { ...ORDINARY, first: false, others: true })).toEqual({ root: 300, pids: [300] })
  })

  it('never takes a process that names another command', () => {
    expect(commandProcesses(together(cold('b1', 200, 'npm run lint')), CLI, ORDINARY)).toBe('unclear')
  })

  it('takes the running command for the first call of a batch, and refuses for a later one', () => {
    const snapshot = together(busy('b1', 200), spare('b2', 300))
    expect(commandProcesses(snapshot, CLI, { ...ORDINARY, others: true })).toMatchObject({ root: 200 })
    expect(commandProcesses(snapshot, CLI, { ...ORDINARY, first: false, others: true })).toBe('unclear')
  })

  it('says ended when nothing runs', () => {
    expect(commandProcesses(together(), CLI, ORDINARY)).toBe('ended')
  })

  it('leaves another command that reads this one\'s output: its shell, its children and its orphans', () => {
    const reader = {
      processes: [process(300, CLI, AHEAD), process(301, 300, 'tail -f b1.output'), process(302, 9999, 'tail -f b1.output')],
      outputs: [{ id: 'b2', size: 3, holders: [300, 301, 302] }],
    }
    const snapshot = together(busy('b1', 200), reader)
    snapshot.outputs[0]!.holders.push(301, 302)
    expect(commandProcesses(snapshot, CLI, { background: 'b1' })).toEqual({ root: 200, pids: [200, 202, 201] })
  })

  it('takes children without the output too, but not those of an older process under a reused pid', () => {
    const snapshot = together({
      processes: [process(200, CLI, AHEAD, 50), process(201, 200, 'node', 60), process(202, 201, 'esbuild', 70), process(203, 200, 'stranger', 10)],
      outputs: [{ id: 'b1', size: 1, holders: [200] }],
    })
    expect(commandProcesses(snapshot, CLI, { background: 'b1' })).toEqual({ root: 200, pids: [200, 201, 202] })
  })

  it('takes an orphan given to init', () => {
    const snapshot = together({
      processes: [process(1, 0, 'init'), process(200, CLI, 'bash'), process(201, 1, 'node')],
      outputs: [{ id: 'b1', size: 1, holders: [200, 201] }],
    })
    expect(commandProcesses(snapshot, CLI, { background: 'b1' })).toEqual({ root: 200, pids: [200, 201] })
  })
})
