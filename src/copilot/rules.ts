import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { StartRuleFiles } from '../projects/ruleFiles.js'
import { rulesGiven } from '../tools/ruleDelivery.js'

const DIRS_KEY = 'COPILOT_CUSTOM_INSTRUCTIONS_DIRS'
const FOLDER = 'even-keel-rules'
const KEPT_MS = 30 * 24 * 60 * 60 * 1000

/**
 * The user's rules files for a Copilot session (BTN-2185). The CLI reads the repository's `.claude/rules` itself, those
 * without masks at the start and the others after a `view`, but not `~/.claude/rules`. It treats `.claude/rules` of a
 * folder in `COPILOT_CUSTOM_INSTRUCTIONS_DIRS` the same way, with the masks matched in the repository (1.0.128). The
 * folder holds copies, so a rule turned off is left out, and is named by their contents: a project with other switches
 * or a changed rule gets another, and a session at work keeps its own. One nothing took for a month is removed.
 */
export function rulesEnv(base: NodeJS.ProcessEnv, homeDir: string, given: StartRuleFiles | undefined): Record<string, string> {
  const rules = given === undefined ? [] : rulesGiven('user', given.user, given.switches)
  if (rules.length === 0) return {}
  const store = join(homeDir, FOLDER)
  const hash = createHash('sha256').update(JSON.stringify(rules.map(({ file, raw }) => [file, raw]))).digest('hex').slice(0, 16)
  const dir = join(store, hash)
  for (const { file, raw } of rules) {
    const copy = join(dir, '.claude', 'rules', file)
    if (existsSync(copy)) continue
    mkdirSync(dirname(copy), { recursive: true })
    writeFileSync(copy, raw)
  }
  const now = new Date()
  utimesSync(dir, now, now)
  for (const name of readdirSync(store)) if (name !== hash && unused(join(store, name), now.getTime())) rmSync(join(store, name), { recursive: true, force: true })
  const own = (base[DIRS_KEY] ?? '').split(',').filter((each) => each.trim() !== '')
  return { [DIRS_KEY]: [...own, dir].join(',') }
}

function unused(dir: string, now: number): boolean {
  try {
    return now - statSync(dir).mtimeMs > KEPT_MS
  } catch {
    return false
  }
}
