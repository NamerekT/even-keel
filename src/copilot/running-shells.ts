import { callEnd, type CallEnd } from '../sessions/checks.js'
import type { FeedLine, RunningCommand } from '../sessions/feed.js'
import { localSites } from '../sessions/local-sites.js'
import { tookOf } from '../sessions/took.js'

/** The CLI's own last words of a shell tool's result, in angle brackets after the output. */
const LAST_WORDS = /<([^<>\n]*)>\s*$/
/** The first result of a command that goes on: `mode: "async"`, `detach`, or one that outran its `initial_wait`. */
const GOES_ON = /^command (?:started in .*\bwith shellId: |with shellId: (?=\S+ is still running\b))([^\s<>]+?)\.?(?:\s|$)/
const EXITED = /\b(?:completed|exited) with exit code (-?\d+)$/
const SHELL_TOOL = /^(read|write|stop)_(?:bash|powershell)$/

interface Shell {
  tool: string
  line: FeedLine
  /** When the run began: the line's own time is the model's request. */
  from: string
  background?: string
  sites?: string[]
}

/**
 * The shell commands of a whole Copilot transcript that run, and the ends of those in the background (BTN-2417): such a
 * call's first result only names its `shellId`. Its end is the CLI's `system.notification`, or a `read_bash`/`stop_bash`
 * that saw it first. Every command is `noStop`: Even Keel cannot stop one of Copilot.
 */
export class RunningShells {
  private readonly open = new Map<string, Shell>()
  /** The background commands ended by a notice, by shell id: the output comes with a later read. */
  private readonly unread = new Map<string, FeedLine>()
  /** The calls of the tools that read or stop a shell, by call id. */
  private readonly asked = new Map<string, { shell: string; stops: boolean }>()

  list(): RunningCommand[] {
    return [...this.open.values()].map(({ tool, background, sites }) => ({ tool, ...(background !== undefined && { background }), ...(sites !== undefined && { sites }), noStop: true }))
  }

  start(tool: string, line: FeedLine): void {
    this.open.set(tool, { tool, line, from: line.at })
  }

  /** A call of one of the CLI's tools over a shell it started. */
  ask(tool: string, name: string, shellId: unknown): void {
    const kind = SHELL_TOOL.exec(name)?.[1]
    if (kind !== undefined && (typeof shellId === 'string' || typeof shellId === 'number')) this.asked.set(tool, { shell: String(shellId), stops: kind === 'stop' })
  }

  /** The result of a call; whether its command goes on in the background, so that the result is not its end. */
  answered(tool: string, from: string, at: string, output: string): boolean {
    const words = LAST_WORDS.exec(output)
    const asked = this.asked.get(tool)
    if (asked !== undefined) {
      this.asked.delete(tool)
      const end = endOf(words?.[1] ?? '', asked.stops)
      if (end !== undefined) this.end(asked.shell, at, end, output.slice(0, words!.index).trim())
      return false
    }
    const shell = this.open.get(tool)
    if (shell === undefined) return false
    const background = GOES_ON.exec(words?.[1] ?? '')?.[1]
    if (background === undefined) {
      this.open.delete(tool)
      return false
    }
    const sites = localSites(output)
    this.open.set(tool, { ...shell, from, background, ...(sites.length > 0 && { sites }) })
    return true
  }

  /** A `system.notification`'s `kind`. */
  noticed(kind: Record<string, unknown> | undefined, at: string): void {
    if (kind?.type !== 'shell_completed' && kind?.type !== 'shell_detached_completed') return
    this.end(String(kind.shellId), at, typeof kind.exitCode === 'number' ? byCode(kind.exitCode) : { failed: false, unsure: true })
  }

  /** A turn that was cut off leaves its calls without a result. */
  cutOff(): void {
    for (const shell of [...this.open.values()]) if (shell.background === undefined) this.open.delete(shell.tool)
  }

  /** The CLI's process is gone, and nobody tells the ends of its commands. */
  lost(): void {
    this.open.clear()
    this.unread.clear()
    this.asked.clear()
  }

  private end(id: string, at: string, end: CallEnd, output?: string): void {
    const shell = [...this.open.values()].findLast((each) => each.background === id)
    const line = shell?.line ?? this.unread.get(id)
    if (line === undefined) return
    if (shell !== undefined) {
      this.open.delete(shell.tool)
      const took = tookOf(shell.from, at)
      if (took !== undefined) line.took = took
    }
    if (output === undefined) this.unread.set(id, line)
    else this.unread.delete(id)
    line.ended = output === undefined ? end : { ...callEnd(line.detail, end.failed, output), ...end }
  }
}

const byCode = (code: number): CallEnd => (code < 0 ? { failed: false, unsure: true } : { failed: code !== 0 })

/** The end of a command by the last words of a read or a stop; `undefined` — it runs on, or the words are others. */
function endOf(words: string, stops: boolean): CallEnd | undefined {
  const code = EXITED.exec(words)?.[1]
  if (code !== undefined) return byCode(Number(code))
  if (/\b(?:stopped|cancelled)$/.test(words)) return { failed: false, stopped: true }
  if (/ exited with error: | failed$/.test(words)) return { failed: true }
  if (/ completed$/.test(words)) return stops ? undefined : { failed: false, unsure: true }
  return undefined
}
