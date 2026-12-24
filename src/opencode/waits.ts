import { readFile } from 'node:fs/promises'

const WAIT_EVENT = 'background_wait'

/**
 * The turn's output has a wait of OpenCode 2 for the turn's background jobs. It writes the event again only when the
 * number of jobs changed, so a step the model makes in between may stay the last event of a turn that goes on.
 */
export function waitsForJobs(stdout: string): boolean {
  return stdout.split('\n').some((line) => line.includes(`"${WAIT_EVENT}"`) && typeOf(line) === WAIT_EVENT)
}

function typeOf(line: string): unknown {
  try {
    return (JSON.parse(line) as { type?: unknown } | null)?.type
  } catch {
    return undefined
  }
}

/** `waitsForJobs` of a turn's whole file: the event may be too far back for its tail. A wait once seen stays. */
export class BackgroundWaits {
  private readonly seen = new Set<string>()

  async has(file: string): Promise<boolean> {
    if (this.seen.has(file)) return true
    if (!waitsForJobs(await readFile(file, 'utf8').catch(() => ''))) return false
    this.seen.add(file)
    return true
  }
}
