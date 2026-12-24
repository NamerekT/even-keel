import { backgroundLines } from '../claude/command-stop.js'
import { pathsOf, samePath } from '../paths.js'
import type { MachineHost } from '../service/machine-host.js'
import { packageScripts } from './check-scripts.js'
import type { Feed } from './feed.js'
import { afterCd, fullRuns, programOf, type FullRun } from './full-runs.js'
import { agentOfSession } from './view-index.js'

/** The full test run of the session that already runs in the background, as the `agent-bridge` hook names it. */
export interface RunningTests {
  /** The CLI's id of the command, for `TaskStop`. */
  id: string
  /** When its command was called; empty — the transcript does not tell. */
  since: string
  /** The asked command does something else too. */
  others: boolean
}

export interface TestRunGuardDeps {
  /** The live process of the session's CLI. */
  pid: (sessionId: string) => number | undefined
  feed: (sessionId: string) => Promise<Pick<Feed, 'lines' | 'commands'> | undefined>
  scripts?: typeof packageScripts
  processes?: typeof backgroundLines
  platform?: NodeJS.Platform
  log: (line: string) => void
}

export type TestRunGuard = (sessionId: string, command: string, cwd: string) => Promise<RunningTests | null>

/**
 * Whether `command`, about to run in `cwd`, begins a full test run the session already has in the background in the same
 * folder (BTN-2423, `docs/sessions/protection.md`, "One full test run at a time"). `null` — no, or not known for sure.
 * Runs on the session's machine; the processes are listed last, only when all the rest says yes.
 */
export function testRunGuard(deps: TestRunGuardDeps): TestRunGuard {
  const { scripts: scriptsOf = packageScripts, processes = backgroundLines, platform = process.platform } = deps
  const placed = (command: string, cwd: string): { folder: string; rest: string } => {
    const { folder = '.', rest } = afterCd(command)
    // Git Bash writes a drive as `/d/…`.
    const path = platform === 'win32' ? folder.replace(/^\/([a-z])(?=\/|$)/i, '$1:/') : folder
    return { folder: pathsOf(platform).resolve(cwd, path), rest }
  }
  return async (sessionId, command, cwd) => {
    const pid = deps.pid(sessionId)
    if (pid === undefined) return null
    const { folder, rest } = placed(command, cwd)
    const scripts = await scriptsOf(folder)
    const asked = fullRuns(rest, scripts)
    const wanted = new Set(asked.runs.filter((run) => !run.moved && !run.doubt).map(({ id }) => id))
    if (wanted.size === 0) return null

    const feed = await deps.feed(sessionId)
    const beside = new Map<string, { since: string; runs: FullRun[] }>()
    for (const { tool, background, cwd: from, noStop } of feed?.commands ?? []) {
      if (background === undefined || from === undefined || noStop === true) continue
      const line = feed!.lines.find((each) => each.tool === tool && each.detail !== undefined)
      if (line === undefined) continue
      const own = placed(line.detail!, from)
      if (!samePath(own.folder, folder, platform)) continue
      const runs = fullRuns(own.rest, scripts).runs.filter((run) => !run.moved && wanted.has(run.id))
      if (runs.length > 0) beside.set(background, { since: line.at, runs })
    }
    if (beside.size === 0) return null

    const live = await processes({ sessionId, pid }, [...beside.keys()])
    for (const [id, { since, runs }] of beside) {
      const programs = new Set((live.get(id) ?? []).map(programOf))
      if (!runs.some(({ program }) => programs.has(program))) continue
      deps.log(`sessions: ${sessionId}: a full test run is refused, the background command ${id} runs one since ${since}`)
      return { id, since, others: asked.others }
    }
    return null
  }
}

/** The guard over the sessions of this machine; before the machine is up it refuses nothing. */
export function machineTestRunGuard(machine: () => Pick<MachineHost, 'agents' | 'inHomes' | 'agentOf'> | undefined): TestRunGuard {
  return testRunGuard({
    pid: (sessionId) => agentOfSession(machine()?.agents ?? [], sessionId)?.pid,
    feed: async (sessionId) => {
      const up = machine()
      return up?.inHomes((home) => up.agentOf(home).feed(home, sessionId, 0))
    },
    log: (line) => console.log(line),
  })
}
