import { closeSync, fstatSync, openSync, readSync } from 'node:fs'
import { CUT_MARK } from './check-runners.js'

/** The most of an output file's end that is read: a check's block shows its last lines only. */
const READ_BYTES = 64 * 1024

/**
 * The end of the file the CLI writes a background command's output into (BTN-2417); `undefined` — the file is gone, as
 * once the system has cleaned its temp folder. A longer file's end begins with `CUT_MARK`. Read by the machine of the session, where the transcript is folded.
 */
export function readCommandOutput(path: string): string | undefined {
  let file: number | undefined
  try {
    file = openSync(path, 'r')
    const { size } = fstatSync(file)
    const buffer = Buffer.alloc(Math.min(size, READ_BYTES))
    const read = readSync(file, buffer, 0, buffer.length, size - buffer.length)
    return (size > READ_BYTES ? CUT_MARK : '') + buffer.toString('utf8', 0, read)
  } catch {
    return undefined
  } finally {
    if (file !== undefined) closeSync(file)
  }
}
