import { signalable } from '../agent/process.js'

/** A process as the listing for a stop sees it; `startedAt` only where the listing gives it (Windows). */
export interface CommandProcess {
  pid: number
  ppid: number
  startedAt?: number
  command: string
}

/** The output file the CLI gives each shell command it runs, foreground ones too: `<tmp>/claude/…/<session>/tasks/<id>.output`. */
export interface CommandOutput {
  /** The CLI's id of the command, the file's name. */
  id: string
  size: number
  /** The processes that hold the file open: the command's shell and whatever inherited its output. */
  holders: number[]
}

export interface CommandSnapshot {
  processes: CommandProcess[]
  outputs: CommandOutput[]
}

/** The command to stop: one in the background by the id its call's result named, or the call the turn waits on. */
export type CommandTarget =
  | { background: string }
  | {
      command: string
      /** No call of a shell command before this one waits on its result: the CLI runs a batch in order. */
      first: boolean
      /** Other shell calls of the main thread wait on their results too. */
      others: boolean
      /** The commands the transcript knows to run in the background: never taken for this one. */
      inBackground: string[]
    }

export interface CommandFound {
  /** The shell the CLI started. */
  root: number
  /** Everything to kill, the shell first: it starts no next step while its children are being killed. */
  pids: number[]
}

/** What a shell the CLI starts ahead and hands its command over stdin runs, in Bash and in PowerShell (CLI 2.1.346). */
const AHEAD = /__CLAUDE_MARK_PATH|\$__claudeCode\.Path/

/**
 * Which processes are the command's. `ended` — it runs no more; `unclear` — they cannot be told from another command's,
 * and nothing may be killed. How the CLI runs a command and why the output file is the mark: `docs/chain/background.md`,
 * "Stopping one command".
 */
export function commandProcesses(snapshot: CommandSnapshot, session: number, target: CommandTarget): CommandFound | 'ended' | 'unclear' {
  const byPid = new Map(snapshot.processes.map((each) => [each.pid, each]))
  const running = snapshot.outputs.flatMap((output) => {
    const roots = output.holders.filter((pid) => byPid.get(pid)?.ppid === session)
    return roots.length === 0 ? [] : [{ output, roots }]
  })
  const found = (each: (typeof running)[number]): CommandFound | 'unclear' =>
    each.roots.length === 1 ? { root: each.roots[0]!, pids: treeOf(snapshot, byPid, session, each.output, each.roots[0]!) } : 'unclear'
  if ('background' in target) {
    const own = running.find(({ output }) => output.id === target.background)
    return own === undefined ? 'ended' : found(own)
  }
  const foreground = running.filter(({ output }) => !target.inBackground.includes(output.id))
  if (foreground.length === 0) return 'ended'
  const textOf = (each: (typeof running)[number]) => byPid.get(each.roots[0]!)!.command
  const readable = foreground.filter((each) => !AHEAD.test(textOf(each)))
  const named = readable.filter((each) => squashed(textOf(each)).includes(squashed(target.command)))
  if (named.length === 1) return found(named[0]!)
  if (named.length > 1) return 'unclear'
  // A shell started ahead names no command: it is this one's only when nothing else can be.
  if (target.others && !target.first) return 'unclear'
  const unnamed = foreground.filter((each) => !readable.includes(each))
  const busy = unnamed.filter(({ output }) => output.size > 0 || output.holders.length > 2)
  if (busy.length === 1) return found(busy[0]!)
  if (busy.length > 1) return 'unclear'
  // Silent and childless, so it looks like a shell that still waits for its command.
  return unnamed.length === 1 && !target.others ? found(unnamed[0]!) : 'unclear'
}

/** A command line and the call's text are quoted and wrapped differently: only letters and digits are compared. */
function squashed(text: string): string {
  return text.replace(/[^\p{L}\p{N}]+/gu, '')
}

/**
 * The shell and what it started. Git Bash forks through a process that exits, so the parent of a loop's `sleep` or of a
 * test run's `node` is gone from the table: such an orphan is the command's when it holds the command's output and no
 * other command's.
 */
function treeOf(snapshot: CommandSnapshot, byPid: Map<number, CommandProcess>, session: number, output: CommandOutput, root: number): number[] {
  const elsewhere = new Set(snapshot.outputs.filter((each) => each !== output).flatMap((each) => each.holders))
  const parentOf = (child: CommandProcess): CommandProcess | undefined => {
    const parent = byPid.get(child.ppid)
    const reused = parent?.startedAt !== undefined && child.startedAt !== undefined && child.startedAt < parent.startedAt
    return reused ? undefined : parent
  }
  const orphans = output.holders.filter((pid) => {
    const holder = byPid.get(pid)
    // On Linux and macOS an orphan is given to init.
    return holder !== undefined && signalable(pid) && (parentOf(holder) === undefined || holder.ppid === 1) && !elsewhere.has(pid)
  })
  const tree = new Set([root, ...orphans])
  for (const pid of tree) {
    for (const child of snapshot.processes) if (child.ppid === pid && parentOf(child) !== undefined) tree.add(child.pid)
  }
  tree.delete(session)
  return [...tree]
}
