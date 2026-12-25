import { execFile } from 'node:child_process'
import { setImmediate as nextPoll, setTimeout as sleep } from 'node:timers/promises'

const GRACE_MS = 1000

/**
 * The output of a process, awaited until its exit and not until its pipes close (BTN-2426). The collector runs on a
 * thread of the service, and on Windows a process another thread starts at the same moment inherits the pipes: a
 * finished `git` would be waited for until that process, an agent's session, exits. After the exit the pipes are read
 * until `graceMs` pass without data, then closed from this side.
 */
export function outputOf(file: string, args: string[], maxBuffer: number, graceMs = GRACE_MS): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(file, args, { maxBuffer }, (error, stdout) => (error === null ? resolve(stdout) : reject(error)))
    let closed = false
    let chunks = 0
    const streams = [child.stdout!, child.stderr!]
    for (const stream of streams) stream.on('data', () => chunks++)
    child.once('close', () => (closed = true))
    child.once('exit', () => void closeWhenQuiet())

    async function closeWhenQuiet(): Promise<void> {
      let seen = -1
      while (!closed && seen !== chunks) {
        seen = chunks
        await sleep(graceMs)
        // A busy thread reaches the timer before the data that came meanwhile: let it read once more.
        await nextPoll()
        await nextPoll()
      }
      if (!closed) for (const stream of streams) stream.destroy()
    }
  })
}

export const gitOutput = (repo: string, args: string[], maxBuffer: number): Promise<string> => outputOf('git', ['-C', repo, ...args], maxBuffer)
