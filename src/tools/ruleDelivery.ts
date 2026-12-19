import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ruleBody, rulePaths, rulesIn } from '../../plugins/agent-bridge/hooks/rules.mjs'
import { linkedStore } from '../account/share.js'
import type { SessionStart } from '../agent/contract.js'
import { CLAUDE } from '../claude/name.js'
import { ruleKey, type RuleFileMap, type RulePlace, type StartRuleFiles } from '../projects/ruleFiles.js'

/**
 * What a start of an agent other than Claude Code gets of the rules files (BTN-2185): where this machine keeps the
 * user's and the project's switches, for the agent's own way to give a rule without masks (`plainRules`), and the same
 * folder for the `agent-bridge` hooks, which bring a rule with masks (`hooks/rule-gate.mjs`). `env` is added to the
 * start's other variables. Claude Code loads the files itself.
 */
export function ruleStart(agent: string, globalDir: string, switches: RuleFileMap): Pick<SessionStart, 'ruleFiles' | 'env'> {
  if (agent === CLAUDE) return {}
  const linked = join(globalDir, 'rules')
  const user = existsSync(linked) ? linked : linkedStore(globalDir, 'rules')
  return { ruleFiles: { user, switches }, env: { EVEN_KEEL_RULES_DIR: user } }
}

export interface DeliveredRule {
  /** As a message names it: `~/.claude/rules/style.md`. */
  name: string
  path: string
  /** Without its frontmatter. */
  text: string
}

/** A folder's rules that are turned on and hold a text, with the file as it is. */
export function rulesGiven(place: RulePlace, dir: string, switches: RuleFileMap): { file: string; path: string; raw: string }[] {
  return rulesIn(dir).flatMap((file) => {
    if (switches[ruleKey({ place, file })]?.on === false) return []
    const path = join(dir, file)
    try {
      const raw = readFileSync(path, 'utf8')
      return ruleBody(raw) === '' ? [] : [{ file, path, raw }]
    } catch {
      return []
    }
  })
}

/** The rules without masks of a session in `cwd`, the user's first: they come with its start. */
export function plainRules(given: StartRuleFiles | undefined, cwd: string): DeliveredRule[] {
  if (given === undefined) return []
  const of = (place: RulePlace, dir: string, name: string) =>
    rulesGiven(place, dir, given.switches).flatMap(({ file, path, raw }) => (rulePaths(raw).length > 0 ? [] : [{ name: `${name}/${file}`, path, text: ruleBody(raw) }]))
  return [...of('user', given.user, '~/.claude/rules'), ...of('project', join(cwd, '.claude', 'rules'), '.claude/rules')]
}
