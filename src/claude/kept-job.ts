import { pathKey } from '../paths.js'

/**
 * How a `--bg --resume` of a session must go, by its job file `jobs/<id>/state.json` (BTN-1825):
 * - `none` — no saved job: the flags are passed as at a launch;
 * - `in-place` — a settled job saved with the session's flags: only `--bg --resume`, and the daemon wakes it in place
 *   with them (any flag would start a copy, reason `own-options`);
 * - `unsettled` — a job the daemon has not settled (left `working` by a dead daemon, `failed`, reaped mid-work) or an
 *   unreadable file: the daemon resumes it as a copy that keeps only `--model` of the saved flags (CLI 2.1.331), so the
 *   flags are passed;
 * - `other-flags` — a settled job saved with another set (a package turned on or off, other settings or name, a job of
 *   an older version): the flags are passed, and the copy they start carries the session's set.
 */
export type KeptResume = 'none' | 'in-place' | 'unsettled' | 'other-flags'

/** The states the daemon settles a job in, as its own `jobs/<id>/state.json` names them. */
const SETTLED: readonly unknown[] = ['done', 'stopped']

/** A change of these applies from the next launch, never by a copy (`docs/sessions/agents.md`, "In place or a copy"). */
const LAUNCH_ONLY = new Set(['--model', '--effort'])

const PATH_FLAGS = new Set(['--plugin-dir', '--append-system-prompt-file'])

/** `flags` — the session's launch flags, `sessionArgs`; `--bg` among them is no saved flag. */
export function keptResume(raw: string | undefined, flags: readonly string[], platform: NodeJS.Platform = process.platform): KeptResume {
  if (raw === undefined) return 'none'
  let job: Record<string, unknown>
  try {
    const value: unknown = JSON.parse(raw)
    if (typeof value !== 'object' || value === null) return 'unsettled'
    job = value as Record<string, unknown>
  } catch {
    return 'unsettled'
  }
  if (!SETTLED.includes(job.state) || job.tempo === 'active' || job.reapedMidWorkAt !== undefined || job.reapedUnsettledAt !== undefined) {
    return 'unsettled'
  }
  const saved = job.respawnFlags
  if (!Array.isArray(saved) || !saved.every((each) => typeof each === 'string')) return 'other-flags'
  return sameSet(groups(saved as string[], platform), groups(flags.filter((each) => each !== '--bg'), platform)) ? 'in-place' : 'other-flags'
}

/** Each flag with its values as one string, those of `LAUNCH_ONLY` left out, sorted: the daemon reorders them. */
function groups(flags: readonly string[], platform: NodeJS.Platform): string[] {
  const found: string[][] = []
  for (const each of flags) {
    if (each.startsWith('-')) found.push([each])
    else found.at(-1)?.push(PATH_FLAGS.has(found.at(-1)![0]!) ? pathKey(each, platform) : each)
  }
  return found.filter(([flag]) => !LAUNCH_ONLY.has(flag!)).map((group) => group.join('\0')).sort()
}

function sameSet(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((each, index) => each === b[index])
}
