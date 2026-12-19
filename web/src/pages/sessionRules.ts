import { fallbackPassed, instructionsFor, pluginReach, skillFoldersFor, type InstructionFile, type RepoRules, type SkillFolder } from '../../../src/agent/projectRules.js'
import { CLAUDE } from '../../../src/claude/name.js'
import type { PackagesView } from '../../../src/state.js'

/** What a new session of the project gets on the agent, for "What the session gets" on the project's settings (BTN-340). */
export interface SessionGets {
  /** The instruction files it reads. */
  files: InstructionFile[]
  /** Committed files it does not read: the other agent's, when both are there. */
  unread: InstructionFile[]
  /** Its one file is given by Even Keel, not found by the agent. */
  passed: boolean
  prompts: { shared: boolean; project: boolean }
  /** The project's skills it gets. */
  skills: string[]
  /** The project's skill folders it does not read. */
  missed: { folder: SkillFolder; names: string[] }[]
  /** The plugin packages whose skills it gets; `hooks` — with their hooks. */
  packages: { name: string; hooks: boolean }[]
  /** The rules files turned on (BTN-2184); `null` — an agent other than Claude Code, which reads none. */
  ruleFiles: RuleFilesOn | null
  /** No instruction file, prompt, skill or rules file of the project reaches it. */
  none: boolean
}

/** The rules files turned on in the project: the shared ones and its own. */
export interface RuleFilesOn {
  shared: string[]
  project: string[]
}

export function sessionGets(
  agent: string,
  rules: RepoRules,
  prompts: SessionGets['prompts'],
  packages: PackagesView | null,
  project: string,
  turnedOn: RuleFilesOn = { shared: [], project: [] },
): SessionGets {
  const ruleFiles = agent === CLAUDE ? turnedOn : null
  const files = instructionsFor(agent, rules.files)
  const folders: readonly SkillFolder[] = skillFoldersFor(agent)
  const read = rules.skills.filter((each) => folders.includes(each.folder))
  const reach = pluginReach(agent)
  const cells = packages?.projects[project]?.cells ?? {}
  const plugins =
    reach === 'servers' ? [] : (packages?.packages ?? []).filter((each) => each.kind === 'plugin' && each.extras && cells[each.name]?.enabled === true)
  const skills = [...new Set(read.flatMap((each) => each.names))].sort()
  return {
    files,
    unread: rules.files.filter((file) => !files.includes(file)),
    passed: fallbackPassed(agent, files),
    prompts,
    skills,
    missed: rules.skills.filter((each) => !folders.includes(each.folder)),
    packages: plugins.map((each) => ({ name: each.name, hooks: reach === 'all' })),
    ruleFiles,
    none: files.length === 0 && !prompts.shared && !prompts.project && skills.length === 0 && !ruleFiles?.shared.length && !ruleFiles?.project.length,
  }
}
