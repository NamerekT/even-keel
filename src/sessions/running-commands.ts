import { callEnd, type CallEnd } from './checks.js'
import type { FeedLine, RunningCommand } from './feed.js'
import { localSites } from './local-sites.js'
import { tookOf } from './took.js'

const NOTICE = /<task-notification>([\s\S]*?)<\/task-notification>/g
/** Where the result of a call that went to the background says its output goes; `backgroundOutputPath` is of newer CLIs only. */
const WRITTEN_TO = /\bOutput is being written to: (\S.*?\.output)\b/
/** The CLI's word after a resume that no end was recorded for a command of the last process. */
const LOST = /\bprevious session ended\b/
const STOPPED = new Set(['killed', 'stopped', 'cancelled', 'canceled'])

interface Open extends RunningCommand {
  line: FeedLine
  /** The file of a background command's output, as its call's result names it. */
  file?: string
}

/**
 * The shell commands of a whole Claude transcript that run (`Feed.commands`), and the ends of those in the background
 * (BTN-2417): the first result of such a call only says that it went there. Its end is the CLI's notice, or the model's
 * own stop, which sends none. Pure, the page imports it: `output` reads the end of an output file.
 */
export class RunningCommands {
  private readonly open = new Map<string, Open>()

  constructor(
    private readonly output: (path: string) => string | undefined = () => undefined,
    private readonly results = false,
  ) {}

  list(): RunningCommand[] {
    return [...this.open.values()].map(({ tool, background, sites, cwd }) => ({
      tool,
      ...(background !== undefined && { background }),
      ...(sites !== undefined && { sites }),
      ...(cwd !== undefined && { cwd }),
    }))
  }

  start(tool: string, line: FeedLine, cwd?: string): void {
    this.open.set(tool, { tool, line, ...(cwd !== undefined && { cwd }) })
  }

  /** The first result of a call; whether it goes on in the background, so that the result is not its end. */
  answered(tool: string, result: unknown, text: string): boolean {
    const command = this.open.get(tool)
    if (command === undefined) return false
    const { backgroundTaskId: id, backgroundOutputPath: path } = (result ?? {}) as { backgroundTaskId?: unknown; backgroundOutputPath?: unknown }
    if (typeof id !== 'string') {
      this.open.delete(tool)
      return false
    }
    const file = [path, WRITTEN_TO.exec(text)?.[1]].find((each) => isOutputOf(each, id))
    const sites = localSites(text)
    this.open.set(tool, { ...command, background: id, ...(file !== undefined && { file: file as string }), ...(sites.length > 0 && { sites }) })
    return true
  }

  /** The commands the CLI's notices in `text` say have ended. */
  noticed(text: string, at: string): void {
    for (const [, notice] of text.matchAll(NOTICE)) {
      const command = this.open.get(tagOf(notice!, 'tool-use-id'))
      const status = tagOf(notice!, 'status')
      // A notice without a status is on a command that waits for input.
      if (command === undefined || status === '' || status === 'running') continue
      const summary = tagOf(notice!, 'summary')
      if (LOST.test(summary)) this.open.delete(command.tool)
      else this.end(command, at, endOf(status, summary), tagOf(notice!, 'output-file'))
    }
  }

  /** The model stopped the background command `id`. */
  stopped(id: string, at: string): void {
    for (const command of [...this.open.values()]) if (command.background === id) this.end(command, at, { failed: false, stopped: true })
  }

  /** A turn that was cut off leaves its calls without a result. */
  cutOff(): void {
    for (const command of [...this.open.values()]) if (command.background === undefined) this.open.delete(command.tool)
  }

  private end(command: Open, at: string, end: CallEnd, named?: string): void {
    this.open.delete(command.tool)
    const { line, background } = command
    const file = isOutputOf(named, background) ? named : command.file
    const output = file === undefined ? undefined : this.output(file)
    const took = tookOf(line.at, at)
    if (took !== undefined) line.took = took
    line.ended = output === undefined ? end : { ...callEnd(line.detail, end.failed, output), ...end }
    if (this.results && output !== undefined) line.result = output.trim()
  }
}

/** The path is of the command's own output file: a notice is text, and only this file may be read by it. */
function isOutputOf(path: unknown, id: string | undefined): path is string {
  return typeof path === 'string' && id !== undefined && path.split(/[\\/]/).at(-1) === `${id}.output`
}

const tagOf = (notice: string, name: string): string => new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(notice)?.[1]?.trim() ?? ''

/**
 * How a command ended by its notice: `completed (exit code 0)`, `failed with exit code 1`. A `completed` with a code and
 * its meaning ("exit code 1: No matches found") is no error for the CLI; `-1` is a code it does not know.
 */
function endOf(status: string, summary: string): CallEnd {
  if (STOPPED.has(status)) return { failed: false, stopped: true }
  if (status !== 'completed') return { failed: true }
  // The command's own title stands in quotes before the words of the CLI.
  const found = /\bexit code (-?\d+)(:)?/.exec(summary.slice(summary.lastIndexOf('"') + 1))
  const code = Number(found?.[1] ?? -1)
  if (code < 0) return { failed: false, unsure: true }
  return { failed: code > 0 && found?.[2] === undefined }
}
