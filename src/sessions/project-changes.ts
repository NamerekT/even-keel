// Whether a session has changed a file of its project (BTN-2551): until it has, the tokens it has spent ask it for no
// handoff. Every agent's fold tells its calls here. Node only.
import { isAbsolute } from 'node:path'
import { writtenFiles } from '../../plugins/agent-bridge/hooks/shell-writes.mjs'
import { callOf } from '../../plugins/agent-bridge/hooks/standards.mjs'
import { trackedEdits } from './entry.js'

/** The shell tools by the names the folds see: Claude's, and the neutral `Shell` of the other agents' folds. */
const SHELLS = new Set(['Bash', 'PowerShell', 'Shell', 'bash', 'shell', 'powershell'])
/** A commit counts by itself: a script may have written the files it holds, and no call names those. */
const COMMIT = /\bgit\b[^|;&\n]*\bcommit\b/

type Pending = { files: readonly string[] } | { command: string; cwd: string | undefined }

export class ProjectChanges {
  /** The project's folder: the first one the session ran in, later ones are its `cd`s. */
  private root: string | undefined
  private readonly pending = new Map<string, Pending>()
  private found = false

  get edited(): boolean {
    return this.found
  }

  at(cwd: unknown): void {
    if (typeof cwd === 'string' && cwd !== '') this.root ??= cwd
  }

  /** A call by the tool's name and input; it counts once `answered` says it went through. */
  called(id: string, tool: string, input: unknown, cwd?: string): void {
    if (this.found) return
    const call = callOf(tool, input)
    if (call?.kind === 'edit') this.pending.set(id, { files: call.paths })
    else if (SHELLS.has(tool)) {
      const command = (input as { command?: unknown } | null)?.command
      if (typeof command === 'string') this.pending.set(id, { command, cwd })
    }
  }

  answered(id: string, failed: boolean): void {
    const call = this.pending.get(id)
    this.pending.delete(id)
    if (call === undefined) return
    if ('command' in call) this.ran(call.command, call.cwd, failed)
    else if (!failed) this.wrote(call.files)
  }

  /** A shell command that has ended: what it plainly writes, run from `cwd`, and a commit. A failed one tells nothing. */
  ran(command: string, cwd: string | undefined, failed: boolean): void {
    if (failed || this.found) return
    if (COMMIT.test(command)) this.found = true
    else this.wrote(writtenFiles(command, cwd ?? this.root))
  }

  /** Files known to have been written: only the project's own count, its `.temp/` and the handoff note there left out. */
  wrote(files: readonly string[]): void {
    this.found ||= trackedEdits(files, this.root).some((file) => this.root === undefined || (!isAbsolute(file) && !file.startsWith('../')))
  }
}
