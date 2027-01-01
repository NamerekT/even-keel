import { readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { AgentEntry } from './agents.js'
import { parseEntry, type Entry } from './entry.js'
import { lineSlices } from './lines.js'
import { projectDirName } from './paths.js'
import { expandPromptFile } from './prompt-file.js'
import { TranscriptFold, type TranscriptSummary } from './transcript.js'

const newFold = () => new TranscriptFold(undefined, false, expandPromptFile)

interface Found {
  file: string
  ino: number
  size: number
}

export class TranscriptTail {
  fold = newFold()
  private file: string | undefined
  private ino: number | undefined
  private offset = 0
  private output = { size: 0, at: 0 }
  /** The summary from before a read in progress: a catch-up yields between slices and must not show a half-folded transcript. */
  private held: TranscriptSummary | undefined

  constructor(
    private readonly projectsDir: string,
    private agent: AgentEntry,
  ) {}

  get path(): string | undefined {
    return this.file
  }

  /** Checks the same locations as a read, without loading the transcript. */
  async exists(): Promise<boolean> {
    return (await this.find()) !== undefined
  }

  summary(): TranscriptSummary {
    return this.held ?? this.fold.summary()
  }

  written(): { size: number; at: number } {
    return this.output
  }

  follow(agent: AgentEntry): void {
    this.agent = agent
  }

  async read(): Promise<void> {
    const found = await this.find()
    if (found === undefined) return
    if (found.ino === this.ino && found.size === this.offset) {
      this.file = found.file
      return
    }
    this.held = this.fold.summary()
    try {
      if (found.ino !== this.ino || found.size < this.offset) this.restart(found)
      this.file = found.file
      for await (const { lines, next } of lineSlices(found.file, this.offset, found.size)) {
        for (const line of lines) {
          const entry = parseEntry(line)
          if (entry === undefined) continue
          this.fold.pushEntry(entry)
          this.count(entry)
        }
        this.offset = next
      }
    } finally {
      this.held = undefined
    }
  }

  /**
   * The conversation's rows carry a `uuid`; what the CLI writes about its requests (`api-request*`, `call-started`) and
   * its bookkeeping carry none, and a retried request must not look like output. A failed request's row has one.
   */
  private count(entry: Entry): void {
    if (typeof entry.uuid !== 'string' || entry.subtype === 'api_error') return
    const at = Date.parse(entry.timestamp ?? '')
    this.output = { size: this.output.size + 1, at: at > this.output.at ? at : this.output.at }
  }

  private restart(found: Found): void {
    this.output = { size: 0, at: 0 }
    this.fold = newFold()
    this.file = found.file
    this.ino = found.ino
    this.offset = 0
  }

  private async find(): Promise<Found | undefined> {
    const name = `${this.agent.sessionId}.jsonl`
    const expected = join(this.projectsDir, projectDirName(this.agent.cwd), name)
    const direct = (await probe(expected)) ?? (this.file === undefined ? undefined : await probe(this.file))
    if (direct !== undefined) return direct
    for (const dir of await readdir(this.projectsDir).catch(() => [])) {
      const found = await probe(join(this.projectsDir, dir, name))
      if (found !== undefined) return found
    }
    return undefined
  }
}

async function probe(file: string): Promise<Found | undefined> {
  try {
    const info = await stat(file)
    return info.isFile() ? { file, ino: info.ino, size: info.size } : undefined
  } catch {
    return undefined
  }
}
