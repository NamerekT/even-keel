import { readFileSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
// One parser with the hook that runs in the session: the build copies the file into `dist/` (`scripts/copy-assets.ts`).
import { ruleBody, rulePaths, rulesIn } from '../../plugins/agent-bridge/hooks/rules.mjs'
import { linkedStore } from '../account/share.js'
import type { Git } from '../git/types.js'
import { ruleOfKey, type RuleFile, type RuleFileSwitches } from '../projects/ruleFiles.js'

const PROJECT_RULES = '.claude/rules'

/** The CLI loads no rule without a text; such a file is not listed. */
const ruleOf = (file: string, text: string): RuleFile[] => (ruleBody(text) === '' ? [] : [{ file, paths: rulePaths(text) }])

/** The rules files in a folder: `~/.claude/rules`, or `.claude/rules` of a project without git. */
export function readFolderRules(dir: string): RuleFile[] {
  return rulesIn(dir).flatMap((file) => {
    try {
      return ruleOf(file, readFileSync(join(dir, file), 'utf8'))
    } catch {
      return []
    }
  })
}

/** The rules files committed on the branch, sorted; `null` — git could not read it. */
export async function readBranchRules(git: Git, repo: string, branch: string): Promise<RuleFile[] | null> {
  // `-z`: without it git quotes a path that is not ASCII.
  const listed = await git(repo, ['ls-tree', '-r', '-z', '--name-only', branch, '--', `${PROJECT_RULES}/`])
  if (listed.code !== 0) return null
  const paths = listed.out.split('\0').map((path) => path.trim()).filter((path) => path.endsWith('.md')).sort()
  const texts = await Promise.all(paths.map((path) => git(repo, ['show', `${branch}:${path}`])))
  return texts.flatMap((text, index) => (text.code === 0 ? ruleOf(paths[index]!.slice(PROJECT_RULES.length + 1), text.out) : []))
}

/** The rules files of a project: the user's own, which every project inherits, and those of its branch or folder. */
export async function readRuleFiles(git: Git, globalDir: string, repo: string, branch: string, plain: boolean): Promise<{ user: RuleFile[]; project: RuleFile[] | null }> {
  return { user: readFolderRules(join(globalDir, 'rules')), project: plain ? readFolderRules(join(repo, PROJECT_RULES)) : await readBranchRules(git, repo, branch) }
}

/**
 * The `claudeMdExcludes` of a session in `folder` for the rules turned off (BTN-2183): exact paths, as a mask would
 * reach a file of the same name elsewhere. The CLI takes a file's path as it found it or its real one, in the true case:
 * an account folder links `rules` to the config store, so both the global folder's path and the store's are named.
 */
export function ruleExcludes(switches: Record<string, Partial<RuleFileSwitches>>, globalDir: string, folder: string): string[] {
  const off = Object.entries(switches).flatMap(([key, { on }]) => (on === false ? [ruleOfKey(key)] : []))
  const paths = off.flatMap((rule) => {
    if (rule === undefined) return []
    const places = rule.place === 'user' ? [join(globalDir, 'rules'), linkedStore(globalDir, 'rules')] : [join(folder, PROJECT_RULES)]
    return places.flatMap((place) => [join(place, rule.file), realOf(join(place, rule.file))])
  })
  return [...new Set(paths)]
}

function realOf(path: string): string {
  try {
    return realpathSync.native(path)
  } catch {
    return path
  }
}
