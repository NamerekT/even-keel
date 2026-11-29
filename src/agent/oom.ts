import { writeFileSync } from 'node:fs'

/**
 * The `oom_score_adj` of an agent's processes and a project's commands on Linux: above the service's own, so when memory
 * runs out the kernel kills the tests a session runs before the service that keeps the chain (docs/service/platforms.md, "Out of memory").
 */
export const YIELD_OOM_SCORE = 500

type Write = (path: string, value: string) => void

/**
 * Linux: raises a started process's `oom_score_adj`; what it starts afterwards inherits it. Elsewhere nothing, and a
 * refusal (the process gone, or a higher score already that only a privileged process may lower) is left as it is.
 */
export function yieldMemory(pid: number | undefined, platform: NodeJS.Platform = process.platform, write: Write = writeFileSync): void {
  if (platform !== 'linux' || pid === undefined) return
  try {
    write(`/proc/${pid}/oom_score_adj`, String(YIELD_OOM_SCORE))
  } catch {
    // The kernel's own ranking stays.
  }
}

/** Linux: a shell line that raises its own shell first, so nothing the command starts escapes the raise. */
export function yieldingCommand(command: string, platform: NodeJS.Platform = process.platform): string {
  return platform === 'linux' ? `{ echo ${YIELD_OOM_SCORE} > /proc/self/oom_score_adj; } 2>/dev/null; ${command}` : command
}
