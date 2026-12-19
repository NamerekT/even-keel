import { join } from 'node:path'
import { sessionSecrets } from '../agent/env.js'
import { isPlain, type EvenKeelConfig } from '../config.js'
import type { Git } from '../git/types.js'
import { readJson } from '../packages/plugins.js'
import type { Packages } from '../packages/service.js'
import { trialTtl } from '../sessions/cache.js'
import { chainSettings } from './panel.js'
import { readProjectSettings } from './projectSettings.js'
import { ruleExcludes } from './ruleFiles.js'

export interface SessionSettingsDeps {
  config: () => EvenKeelConfig
  packages: Pick<Packages, 'otherPlugins' | 'keyNames'>
  globalDir: string
  trim: () => boolean
  projectOf: (task: string) => string | undefined
  git: Git
  /** The project's branch, whose `.claude/settings.json` its task worktrees have (EKR-128). */
  branchOf: (project: string) => string
  /** The window of the task's launch profile (BTN-2104); `null` — the model's own. */
  windowOf: (project: string, task: string) => number | null
}

/**
 * Settings are assembled at launch from the current configuration, including the account-independent overrides. The
 * project's `settings.json` is the branch's, as the session's worktree has it and "What sessions get" shows it.
 * `folder` — where the session runs: the project's rules files turned off are named by their paths in it.
 */
export function createSessionSettings(deps: SessionSettingsDeps) {
  return async (task: string, folder: string, project = deps.projectOf(task)): Promise<string | undefined> => {
    if (project === undefined) return undefined
    const config = deps.config()
    const repo = config.projects[project]!
    const plain = isPlain(config, project)
    const files = await readProjectSettings(deps.git, repo, deps.branchOf(project), plain)
    const plugins = deps.packages.otherPlugins(project, task, [readJson(join(deps.globalDir, 'settings.json')), files.project, files.local])
    const own = config.settings[project]
    const ttl = (config.cacheTrial ? trialTtl(task) : null) ?? own?.cacheTtl ?? null
    return chainSettings(repo, plugins, deps.trim(), config.hiddenSkills, deps.globalDir, ttl, sessionSecrets(deps.packages.keyNames()), own?.protection ?? config.protection, deps.windowOf(project, task), plain, files, ruleExcludes(own?.ruleFiles ?? {}, deps.globalDir, folder))
  }
}

/**
 * A Claude project chat's `--settings` (BTN-1694): the chain's without the trimming, so the chat has every skill, and
 * without the chain's window. The cache is the hour-long one whatever `cacheTtl` says (BTN-1401): nothing keeps a chat
 * warm while its person is away. The chat runs in the folder itself, so its settings files are read from the disk.
 * `own` — the chat's own choice of packages (BTN-1696): a plugin it turns off is turned off in the files' too.
 */
export function createChatSettings(deps: Pick<SessionSettingsDeps, 'config' | 'packages' | 'globalDir'>) {
  return (project: string, folder: string, own: Record<string, boolean> = {}): string => {
    const config = deps.config()
    const files = { project: readJson(join(folder, '.claude', 'settings.json')), local: readJson(join(folder, '.claude', 'settings.local.json')) }
    const plugins = deps.packages.otherPlugins(project, null, [readJson(join(deps.globalDir, 'settings.json')), files.project, files.local], own)
    const protection = config.settings[project]?.protection ?? config.protection
    return chainSettings(folder, plugins, false, [], deps.globalDir, '1h', sessionSecrets(deps.packages.keyNames()), protection, null, isPlain(config, project), files, ruleExcludes(config.settings[project]?.ruleFiles ?? {}, deps.globalDir, folder))
  }
}
