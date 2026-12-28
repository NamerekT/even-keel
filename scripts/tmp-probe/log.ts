// TEMPORARY (BTN-2690): what the product code saw while a test ran.
import { appendFileSync } from 'node:fs'

export function probeLog(line: string): void {
  if (process.env.PROBE_LOG) appendFileSync(process.env.PROBE_LOG, `${Date.now() % 100_000} ${line}\n`)
}
