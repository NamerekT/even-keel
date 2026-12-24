import { isOwnName } from '../chain/fix.js'
import type { UnattendedGit } from '../chain/prompts.js'
import { DEFAULT_BRANCH, isPlain, type EvenKeelConfig } from '../config.js'

/**
 * What the unattended rules of the task's session name of its project; `null` — a project without git. A fix and a carry
 * have no pull request: they merge in PR mode too.
 */
export function unattendedGitOf(config: Pick<EvenKeelConfig, 'settings'>, project: string | undefined, task: string): UnattendedGit | null {
  if (project === undefined) return { main: DEFAULT_BRANCH, pullRequests: false }
  if (isPlain(config, project)) return null
  const settings = config.settings[project]
  return { main: settings?.branch ?? DEFAULT_BRANCH, pullRequests: settings?.pullRequests === true && !isOwnName(task) }
}
