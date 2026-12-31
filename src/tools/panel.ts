import { createReadStream, readdirSync, readFileSync, statSync, type Dirent } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { sharedMemory } from '../account/share.js'
import { INSTRUCTION_FILES, repoRulesOf, SKILL_FOLDERS, type RepoRules } from '../agent/projectRules.js'
import { CLAUDE } from '../claude/name.js'
import { PROTECTION_FILE } from '../codex/protection.js'
import { parseCodexRules, type CodexRule } from '../codex/rules.js'
import type { Git } from '../git/types.js'
import type { SessionReach } from '../packages/model.js'
import { samePath } from '../paths.js'
import type { CacheTtl } from '../state.js'
import { protectionRules, type Protection } from '../sessions/protection.js'
import { projectDirName } from '../sessions/paths.js'
import type { ReceivedTools, ToolsView } from './model.js'
import { readProjectSettings, type ProjectSettings } from './projectSettings.js'
import { latestStarted, readReceived, skillSource } from './received.js'
import { readRuleFiles } from './ruleFiles.js'
import { accountDrift, forPackageOff, settingRows, trimSettings } from './settings.js'

type Json = Record<string, unknown>

/** Tool attachments come in the first lines; MCP servers connect a little after the first answer. */
const HEAD_LINES = 400
const WORKTREE_DIR = '--claude-worktrees-'
const CODEX_RULES = '.codex/rules'
/** How many of the last touched transcripts are compared by their start. */
const RECENT = 8

export interface ToolsPlaces {
  repo: string
  /** The project's branch, whose instruction files and skills its sessions get. */
  branch: string
  git: Git
  globalDir: string
  /** `.claude.json` files whose MCP servers and project entries sessions read. */
  configs: string[]
  /**
   * Account folders other than the global one; only Claude's a project runs on (`used`) are compared with the global
   * `settings.json`: the copy goes on top of an account's folder before its launch, so an idle one is merely stale.
   */
  accounts: { key: string; dir: string; agent: string; used: boolean }[]
  /** Every config folder: transcripts are looked for in all of them. */
  homes: string[]
  trim: boolean
  hidden: string[]
  /** `--permission-mode` of chain sessions. */
  mode: string
  /** What the project's packages bring: a local-only setting of any other plugin or server is left out. */
  reach: SessionReach
  /** The folder of the project's Codex account (`CODEX_HOME`), whose `rules/` its Codex sessions read; none without one. */
  codexHome?: string
  /** A project without git: its sessions run in `repo` itself, whose files are read instead of a branch. */
  plain?: boolean
}

/**
 * The `--settings` JSON for a chain session of the repository: the project's memory folder as the CLI's file memory
 * (BTN-1647), the enabled plugins its packages do not bring turned off (`otherPlugins`), the prompt cache TTL when the config pins one, the `secrets`
 * blanked in `env`, the ban on git of a project without it (`noGit`) with the CLI's worktree guard off and, with trimming on, the trimming. The flag's `env` outranks the user's and the project's settings,
 * and an empty value hides a key one of them sets (checked on CLI 2.1.310, BTN-436).
 */
export function chainSettings(
  repo: string,
  plugins: Record<string, false>,
  trim: boolean,
  hidden: string[],
  globalDir: string,
  cacheTtl: CacheTtl | null,
  secrets: readonly string[] = [],
  protection?: Protection,
  autoCompactWindow: number | null = null,
  noGit = false,
  files: Pick<ProjectSettings, 'project' | 'local'> = { project: undefined, local: undefined },
  excludes: string[] = [],
): string {
  const always = {
    permissions: { deny: protectionRules(protection, [], undefined, undefined, noGit).claude },
    autoMemoryDirectory: sharedMemory(globalDir, repo),
    ...(Object.keys(plugins).length > 0 && { enabledPlugins: plugins }),
    ...(cacheTtl !== null && { promptCacheTtl: cacheTtl }),
    ...(autoCompactWindow !== null && { autoCompactWindow }),
    ...(secrets.length > 0 && { env: Object.fromEntries(secrets.map((name) => [name, ''])) }),
    // The CLI's guard (2.1.306) refuses edits of a `--bg` session in a repository's checkout until it enters a worktree;
    // a project without git has none to enter and is banned from git (BTN-1181).
    ...(noGit && { worktree: { bgIsolation: 'none' } }),
    // The rules files turned off (`ruleExcludes`); the CLI adds them to the lists of the settings files.
    ...(excludes.length > 0 && { claudeMdExcludes: excludes }),
  }
  if (!trim) return JSON.stringify(always)
  return JSON.stringify({ ...trimSettings(hidden, files.project, files.local), ...always })
}

export async function readToolsView(project: string, places: ToolsPlaces): Promise<ToolsView> {
  const { repo } = places
  const user = readJson(join(places.globalDir, 'settings.json'))
  const configs = places.configs.map(readJson).filter((config) => config !== undefined)
  const localAllowed = configs.flatMap((config) => {
    const entries = Object.entries(objectOf(config.projects)).filter(([path]) => samePath(path, repo))
    return entries.flatMap(([, entry]) => strings(objectOf(entry).allowedTools))
  })

  const accounts = places.accounts
    .filter(({ agent, used }) => agent === CLAUDE && used)
    .map(({ key, dir }) => ({ account: key, keys: accountDrift(user ?? {}, readJson(join(dir, 'settings.json')) ?? {}) }))
    .filter((drift) => drift.keys.length > 0)

  const plain = places.plain === true
  const files = plain ? folderFiles(repo) : []
  const [{ project: shared, local, drift }, received, rules, docs, codexProject, ruleFiles] = await Promise.all([
    readProjectSettings(places.git, repo, places.branch, plain),
    readNewest(places.homes, repo),
    plain ? repoRulesOf(files) : readRepoRules(places.git, repo, places.branch),
    plain ? files.filter(isDoc).sort() : readBranchDocs(places.git, repo, places.branch),
    plain ? readFolderCodexRules(join(repo, CODEX_RULES)) : readBranchCodexRules(places.git, repo, places.branch),
    readRuleFiles(places.git, places.globalDir, repo, places.branch, plain),
  ])
  const chain = places.trim ? trimSettings(places.hidden, shared, local) : undefined
  const codexUser = places.codexHome === undefined ? [] : readFolderCodexRules(join(places.codexHome, 'rules'))
  const known = { user: new Set(dirNames(join(places.globalDir, 'skills'))), project: new Set(dirNames(join(repo, '.claude', 'skills'))) }

  return {
    project,
    repo,
    trim: places.trim,
    settings: settingRows({ user, project: shared, local, chain, chainMode: places.mode, localAllowed: [...new Set(localAllowed)], codexUser, codexProject, readsLocal: plain }).filter(
      (row) => !forPackageOff(row, places.reach),
    ),
    accounts,
    received: received === undefined ? null : { ...received, skills: received.skills.map((name) => ({ name, source: skillSource(name, known) })) },
    rules,
    docs,
    ruleFiles,
    ...(drift !== undefined && { settingsDrift: drift }),
    ...(plain ? { plain: true as const } : {}),
  }
}

const isDoc = (path: string): boolean => /\.md$/i.test(path)

/** The Markdown files committed on the branch, sorted. */
export async function readBranchDocs(git: Git, repo: string, branch: string): Promise<string[] | null> {
  // `ls-tree` takes no glob in its paths: the whole tree, filtered here.
  const result = await git(repo, ['ls-tree', '-r', '--name-only', branch])
  return result.code === 0 ? result.out.split('\n').map((line) => line.trim()).filter(isDoc).sort() : null
}

/** Folders a project folder's walk skips: dependencies and Even Keel's scratch, never a session's rules or documents. */
const SKIPPED_FOLDERS = new Set(['node_modules', '.git', '.temp'])
/** A walk stops here: a folder that big is no notes folder, and the page needs no full list to work. */
const FOLDER_FILES_LIMIT = 5000

/** The files of a project without git, `/`-separated and relative to it, as `ls-tree` would list a branch's. */
export function folderFiles(root: string): string[] {
  const found: string[] = []
  const walk = (dir: string, prefix: string): void => {
    let entries: Dirent[]
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (found.length >= FOLDER_FILES_LIMIT) return
      if (entry.isDirectory()) {
        if (!SKIPPED_FOLDERS.has(entry.name)) walk(join(dir, entry.name), `${prefix}${entry.name}/`)
      } else if (entry.isFile()) found.push(`${prefix}${entry.name}`)
    }
  }
  walk(root, '')
  return found
}

/** What the branch a task worktree starts from holds: an uncommitted file never reaches a session. */
export async function readRepoRules(git: Git, repo: string, branch: string): Promise<RepoRules | null> {
  const result = await git(repo, ['ls-tree', '-r', '--name-only', branch, '--', ...INSTRUCTION_FILES, ...SKILL_FOLDERS])
  return result.code === 0 ? repoRulesOf(result.out.split('\n')) : null
}

/**
 * Codex's own rules committed in `.codex/rules/` on the branch: a task worktree has them, Codex reads them as the
 * project's layer. Even Keel's generated file there is Protection, not the project's own; read only.
 */
export async function readBranchCodexRules(git: Git, repo: string, branch: string): Promise<CodexRule[]> {
  const listed = await git(repo, ['ls-tree', '--name-only', branch, '--', `${CODEX_RULES}/`])
  if (listed.code !== 0) return []
  const files = listed.out.split('\n').map((line) => line.trim()).filter(isOwnRulesFile)
  const texts = await Promise.all(files.map((file) => git(repo, ['show', `${branch}:${file}`])))
  return texts.flatMap((text) => (text.code === 0 ? parseCodexRules(text.out) : []))
}

function readFolderCodexRules(dir: string): CodexRule[] {
  return fileNames(dir)
    .filter(isOwnRulesFile)
    .flatMap((file) => {
      try {
        return parseCodexRules(readFileSync(join(dir, file), 'utf8'))
      } catch {
        return []
      }
    })
}

function isOwnRulesFile(file: string): boolean {
  return file.endsWith('.rules') && !file.endsWith(PROTECTION_FILE)
}

/** The project's session that started last among the last touched transcripts, worktree ones first: chain sessions run there. */
async function readNewest(homes: string[], repo: string) {
  const found = projectTranscripts(homes, repo)
  found.sort((a, b) => Number(b.worktree) - Number(a.worktree) || b.at - a.at)
  const received: ReceivedTools[] = []
  for (const { file } of found.slice(0, RECENT)) {
    const session = readReceived(await headLines(file, HEAD_LINES))
    if (session !== undefined) received.push(session)
  }
  return latestStarted(received)
}

/**
 * Every Claude transcript of the repository and its task worktrees in the config folders `homes`, with its mtime. A run
 * from a worktree's `.temp` is left out: a probe past Even Keel is no session of the project.
 */
export function projectTranscripts(homes: string[], repo: string): { file: string; worktree: boolean; at: number }[] {
  const base = projectDirName(repo).toLowerCase()
  const found: { file: string; worktree: boolean; at: number }[] = []
  for (const home of homes) {
    const projects = join(home, 'projects')
    for (const dir of dirNames(projects)) {
      const name = dir.toLowerCase()
      const worktree = name.startsWith(base + WORKTREE_DIR)
      // `\.temp` reads `--temp` in the name of a transcript folder.
      if (name !== base && (!worktree || /--temp(-|$)/.test(name.slice(base.length + WORKTREE_DIR.length)))) continue
      for (const file of fileNames(join(projects, dir)).filter((each) => each.endsWith('.jsonl'))) {
        const path = join(projects, dir, file)
        found.push({ file: path, worktree, at: mtime(path) })
      }
    }
  }
  return found
}

export async function headLines(file: string, count: number = HEAD_LINES): Promise<string[]> {
  const lines: string[] = []
  const stream = createReadStream(file, { encoding: 'utf8' })
  const reader = createInterface({ input: stream, crlfDelay: Infinity })
  try {
    for await (const line of reader) {
      lines.push(line)
      if (lines.length >= count) break
    }
  } finally {
    reader.close()
    stream.destroy()
  }
  return lines
}

function readJson(file: string): Json | undefined {
  try {
    const value: unknown = JSON.parse(readFileSync(file, 'utf8'))
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Json) : undefined
  } catch {
    return undefined
  }
}

function dirNames(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() || entry.isSymbolicLink())
      .map((entry) => entry.name)
  } catch {
    return []
  }
}

function fileNames(dir: string): string[] {
  try {
    return readdirSync(dir)
  } catch {
    return []
  }
}

function mtime(file: string): number {
  try {
    return statSync(file).mtimeMs
  } catch {
    return 0
  }
}

function objectOf(value: unknown): Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Json) : {}
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((each): each is string => typeof each === 'string') : []
}
