/** What a turn of OpenCode is started with: its arguments, the config on top of the account's, the skill folders. */
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { gatewayName, type SessionMcp, type SessionStart } from '../agent/contract.js'
import { passedSkillFolders } from '../agent/projectRules.js'
import { parseJsonc } from '../jsonc.js'
import { samePath } from '../paths.js'
import { protectionRules } from '../sessions/protection.js'
import { OPENCODE } from './name.js'
import { ownPlugin, type PluginEntry } from './plugins.js'
import { windowConfig, type SessionWindow } from './window.js'

/**
 * A rejected `ask` (OpenCode's default `read` rules ask for `*.env` and `*.env.*`) and a dismissed question end the
 * turn without it: the session would stand waiting with no question (EKR-119). With it the model gets the rejection
 * as the tool's error and goes on. A Protection `deny` never ends the turn either way. OpenCode 2 always goes on and
 * takes the key for an unknown one, so its config has none.
 */
const CONTINUE_ON_DENY = { experimental: { continue_loop_on_deny: true } }

/**
 * OpenCode 2 runs `auth`, `models` and `session` through a background service on one port of the machine, and the folder
 * of a second account gets an error there (BTN-2318); with this each call has a private server of its own. `run` starts
 * no service but joins one that is already up, whose environment is not the turn's: neither its config nor Protection.
 */
export const STANDALONE = '--standalone'

/**
 * A new session is titled with its task, so its own TUI shows it by name; a resume names the session instead. The
 * prompt goes on stdin, as `Agent.write`'s does: a Windows command line holds 32,767 characters, and a reply starting
 * with `- "question" → answer` is no option there. The run's effort is the model's `--variant`.
 *
 * OpenCode 2 has no such flag and takes the effort as a part of the model, `-m provider/model#effort`. With no model
 * chosen it goes on `ran`, the one the resumed session ran on; a new session has none, and its effort is dropped, since
 * OpenCode 2 refuses it alone.
 */
export function turnArgs(start: Pick<SessionStart, 'name' | 'model' | 'effort'>, resumeId?: string, { major = 1, ran = null }: { major?: number; ran?: string | null } = {}): string[] {
  const { name, model, effort } = start
  const target = resumeId === undefined ? ['--title', name] : ['-s', resumeId]
  if (major >= 2) {
    const chosen = effort === undefined ? model : (model ?? ran)
    const ref = chosen === null || effort === undefined ? chosen : `${chosen}#${effort}`
    return ['run', '--format', 'json', ...(ref === null ? [] : ['-m', ref]), ...target, STANDALONE]
  }
  return ['run', '--format', 'json', ...(model === null ? [] : ['-m', model]), ...(effort === undefined ? [] : ['--variant', effort]), ...target]
}

/**
 * The config a chain session gets on top of the account's and the project's (`OPENCODE_CONFIG_CONTENT`): the
 * gateway's servers and none of the project's own, the skills and the OpenCode plugins of the project's plugin
 * packages, `external_directory` allowed, which a merge into the main checkout from a worktree needs, and the
 * session's window, if Even Keel sets one (`windowConfig`). The built-in config hook reapplies Protection after
 * agent-specific permissions have been merged; the built-in `user-env` plugin gives the session's commands the user's
 * XDG folders back. `instructions` — the rules files without masks (BTN-2185): OpenCode reads none itself, adds them to
 * the account's own list and puts their text into the system prompt of every request, so a compaction loses none.
 * `marks` — the folder of the plugins' load marks, given for OpenCode 2, whose plugins are other ones (`plugins.ts`) and
 * which turns the project's servers off by policy: it skips an `mcp` entry of `enabled` alone.
 */
export function sessionConfig(start: Pick<SessionStart, 'mcp' | 'plugins' | 'protection' | 'outsideRepo'>, projectServers: string[], skillDirs: string[], plugins: PluginEntry[] = [], window?: SessionWindow, instructions: string[] = [], marks?: string): string {
  const huly = start.mcp?.filter(server => server.plugin === 'huly' || server.name === 'huly').map(gatewayName)
  const rules = protectionRules(start.protection, [], undefined, huly, start.outsideRepo === true).opencode
  const permission = {
    external_directory: 'allow',
    ...(rules.bash.length > 0 ? { bash: Object.fromEntries(rules.bash.map(pattern => [pattern, 'deny'])) } : {}),
    ...Object.fromEntries(rules.tools.map(tool => [tool, 'deny'])),
  }
  const config: Record<string, unknown> = { $schema: 'https://opencode.ai/config.json', permission, ...(marks === undefined ? CONTINUE_ON_DENY : {}) }
  if (start.mcp !== undefined) {
    const gateway = Object.fromEntries(start.mcp.map((server) => [gatewayName(server), remoteServer(server, marks === undefined ? 1 : 2)]))
    const own = projectServers.filter((name) => !Object.hasOwn(gateway, name))
    config.mcp = marks === undefined ? { ...Object.fromEntries(own.map((name) => [name, { enabled: false }])), ...gateway } : { servers: gateway }
    if (marks !== undefined && own.length > 0) config.policies = own.map((name) => denied('mcp.use', name))
  }
  if (skillDirs.length > 0) config.skills = { paths: skillDirs }
  if (instructions.length > 0) config.instructions = instructions
  const overlay = rules.bash.length > 0 || rules.tools.length > 0 ? [ownPlugin('protection', { ...rules }, marks)] : []
  config.plugin = [...plugins, ownPlugin('user-env', {}, marks), ...overlay]
  if (window !== undefined) Object.assign(config, windowConfig(window))
  return JSON.stringify(config)
}

/**
 * A gateway server's entry. Its own `timeout` lifts 1.x's 60 s cut of a call; the one number there bounds the connection
 * and the list of tools too. OpenCode 2 waits 12 hours for a call by default and has a key for each, so only the calls'
 * one is set, in the version's own form: it reads 1.x's number as all three (BTN-2433).
 */
function remoteServer({ url, timeout }: SessionMcp, major: number) {
  if (major >= 2) return { type: 'remote', url, ...(timeout !== undefined && { timeout: { execution: timeout } }) }
  return { type: 'remote', url, enabled: true, ...(timeout !== undefined && { timeout }) }
}

/** The tools `Agent.write`'s turn may not use: it only reads, with Read, Grep and Glob. */
const WRITE_DENIED = ['edit', 'bash', 'webfetch', 'websearch', 'task', 'todowrite', 'skill', 'external_directory']
/**
 * The same for OpenCode 2, which has more tools that write or go outside and may bring new ones: only the reading ones
 * are allowed, the last rule that matches wins.
 */
const READ_ALLOWED = { '*': 'deny', read: { '*': 'allow', '*.env': 'deny', '*.env.*': 'deny', '*.env.example': 'allow' }, glob: 'allow', grep: 'allow' }

/**
 * OpenCode 2's way to `--pure`, a flag it does not have, and to MCP servers turned off: it skips an `mcp` entry of
 * `enabled` alone. A policy covers what the project's and the account's folders bring, and leaves the built-in plugins.
 */
const WRITE_POLICIES = [denied('plugin.use', '*'), denied('mcp.use', '*')]

/** A statement of OpenCode 2's `policies`. */
function denied(action: 'plugin.use' | 'mcp.use', resource: string) {
  return { action, resource, effect: 'deny' }
}

/**
 * `Agent.write`: one read-only turn with no one to answer it (the changelog, BTN-209), the prompt on stdin. `--pure`
 * loads no external plugin; the session it leaves in the account's database is deleted after it (`writeConfig`).
 */
export function writeArgs(model: string | null, major = 1): string[] {
  return ['run', major >= 2 ? STANDALONE : '--pure', '--format', 'json', '--title', 'Even Keel', ...(model === null ? [] : ['-m', model])]
}

/** The config of `Agent.write`'s turn: every tool but reading denied, and the project's own MCP servers off. */
export function writeConfig(projectServers: string[], major = 1): string {
  const config: Record<string, unknown> = {
    $schema: 'https://opencode.ai/config.json',
    ...(major >= 2 ? { permission: READ_ALLOWED } : { permission: Object.fromEntries(WRITE_DENIED.map((tool) => [tool, 'deny'])), ...CONTINUE_ON_DENY }),
  }
  if (major >= 2) config.policies = WRITE_POLICIES
  else if (projectServers.length > 0) config.mcp = Object.fromEntries(projectServers.map((name) => [name, { enabled: false }]))
  return JSON.stringify(config)
}

/**
 * The MCP servers a project's own `opencode.json(c)` declares, by name. OpenCode 2 reads the configs of every folder
 * above too, so a worktree inside the main checkout gets the servers of both; the home folder is not the project's.
 */
export function projectServers(cwd: string, major = 1, home: string = homedir()): string[] {
  const names = new Set<string>()
  for (const folder of major >= 2 ? foldersBelow(cwd, home) : [cwd]) {
    for (const file of ['opencode.json', 'opencode.jsonc', join('.opencode', 'opencode.json'), join('.opencode', 'opencode.jsonc')]) {
      let text: string
      try {
        text = readFileSync(join(folder, file), 'utf8')
      } catch {
        continue
      }
      for (const name of serverNames(parseJsonc(text)?.mcp)) names.add(name)
    }
  }
  return [...names]
}

/** `cwd` and the folders above it, up to `home` without it or to the root. */
function foldersBelow(cwd: string, home: string): string[] {
  const folders = [cwd]
  for (let next = dirname(cwd); next !== folders.at(-1) && !samePath(next, home); next = dirname(next)) folders.push(next)
  return folders
}

/** The names in a config's `mcp`: the servers themselves in 1.x's form, `servers` beside a `timeout` in OpenCode 2's. */
function serverNames(mcp: unknown): string[] {
  if (!isObject(mcp)) return []
  const isServer = (value: unknown) => isObject(value) && (value.type === 'local' || value.type === 'remote' || typeof value.enabled === 'boolean')
  return Object.entries(mcp).flatMap(([name, value]) => {
    if (isServer(value) || (name !== 'servers' && name !== 'timeout')) return [name]
    return name === 'servers' && isObject(value) ? Object.keys(value) : []
  })
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * The plugin packages' `skills/`, the project's own skill folders `OPENCODE_DISABLE_EXTERNAL_SKILLS` drops along with
 * `~/.claude/skills` and `~/.agents/skills` (OpenCode 1.18.25, BTN-340), and `~/.agents/skills` back: Even Keel links
 * the user's own skills there (`linkAgentSkills`, BTN-1691).
 */
export function skillDirs(start: Pick<SessionStart, 'plugins'>, cwd: string, home: string = homedir()): string[] {
  const own = passedSkillFolders(OPENCODE).map((folder) => join(cwd, ...folder.split('/')))
  return [...(start.plugins ?? []).map((plugin) => join(plugin.dir, 'skills')), ...own, join(home, '.agents', 'skills')].filter((dir) => existsSync(dir))
}
