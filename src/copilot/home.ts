import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { AccountStatus } from '../account/model.js'
import { leadingComments, parseJsonc } from '../jsonc.js'
import { pathsOf, samePath } from '../paths.js'

/**
 * A Copilot account folder is a `COPILOT_HOME` (BTN-215, `docs/accounts.md`): the CLI keeps its config, its
 * `mcp-config.json` and the transcripts `session-state/<id>/events.jsonl` there. The sign-in is a GitHub token Even
 * Keel keeps in the folder's `even-keel.json` and hands to the CLI as `COPILOT_GITHUB_TOKEN`; the CLI's own sign-in
 * (`copilot login`) goes to the OS credential store, shared by every folder, so it is the account of a folder without
 * a token. Without a store it is plaintext in the `config.json` of the `COPILOT_HOME` it ran with, that folder's only.
 */
const TOKEN_FILE = 'even-keel.json'
const CONFIG_FILE = 'config.json'

/** The variables the CLI takes a token from, in its order; each beats the stored sign-in. */
export const TOKEN_KEYS = ['COPILOT_GITHUB_TOKEN', 'GH_TOKEN', 'GITHUB_TOKEN'] as const

/**
 * What every Copilot command gets on top of the base: the account's folder and token, no self-update, and
 * `EVEN_KEEL_AGENT`, by which the agent-bridge package's hooks answer in the shape Copilot takes (BTN-467), and
 * `~/.agents/skills` in `COPILOT_SKILLS_DIRS`: under `COPILOT_HOME` the CLI's personal skills are `$COPILOT_HOME/skills`,
 * so the user's own skills Even Keel links there (`linkAgentSkills`) reach it only this way (1.0.114, BTN-1735).
 */
export function copilotEnv(base: NodeJS.ProcessEnv, dir: string, home: string = homedir()): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...base, COPILOT_HOME: dir, COPILOT_AUTO_UPDATE: 'false', EVEN_KEEL_AGENT: 'copilot' }
  const skills = join(home, '.agents', 'skills')
  const dirs = (base.COPILOT_SKILLS_DIRS ?? '').split(',').filter((each) => each.trim() !== '')
  env.COPILOT_SKILLS_DIRS = (dirs.some((each) => samePath(each.trim(), skills)) ? dirs : [...dirs, skills]).join(',')
  for (const key of TOKEN_KEYS) delete env[key]
  const token = tokenOf(dir)
  if (token !== null) env.COPILOT_GITHUB_TOKEN = token
  return env
}

export function writeToken(dir: string, token: string): void {
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, TOKEN_FILE), `${JSON.stringify({ githubToken: token }, null, 2)}\n`)
}

/** The folder's token; `null` — it runs on the CLI's own sign-in. */
export function tokenOf(dir: string): string | null {
  try {
    const value: unknown = JSON.parse(readFileSync(join(dir, TOKEN_FILE), 'utf8'))
    const token = typeof value === 'object' && value !== null ? (value as Record<string, unknown>).githubToken : undefined
    return typeof token === 'string' && token !== '' ? token : null
  } catch {
    return null
  }
}

export function tokenFile(dir: string): string {
  return join(dir, TOKEN_FILE)
}

/**
 * A folder with a token is signed in by it, an account of a key like an API one (its token is checked and refused the
 * same way); one without runs on the CLI's own sign-in, with the method `none` and no identity. `machine` is what the
 * CLI said of that sign-in in the folder (`machineSignedIn`): an unknown answer stays unknown and does not block a launch.
 */
export function parseAuth(token: string | null, machine: boolean | null): AccountStatus {
  const loggedIn = token !== null ? true : machine
  return { loggedIn, authMethod: token === null ? 'none' : 'api_key', email: null, orgName: null, subscriptionType: null }
}

/**
 * The CLI's own sign-in into the folder, to run in a terminal of this machine: without a keyring (Linux) the CLI keeps
 * the token as plaintext in `COPILOT_HOME`'s `config.json` and asks about it only in a terminal, so the page cannot run
 * it (EKR-73). `bin` is the binary the sessions run on; a child cmd or sh subshell removes inherited tokens and keeps
 * the original terminal's environment intact even when login fails. `--device-code` because the CLI's default on a
 * machine it does not know as remote (a Docker container, a plain SSH host) is a browser loopback callback the user's
 * browser cannot reach (EKR-184).
 */
export function loginCommand(bin: string, dir: string, platform: NodeJS.Platform = process.platform): string {
  if (platform === 'win32') {
    return `cmd /d /v:off /c ${TOKEN_KEYS.map((key) => `set "${key}="`).join(' ^& ')} ^& set "COPILOT_HOME=${dir}" ^& "${bin}" ${LOGIN_ARGS.join(' ')}`
  }
  const quote = (text: string) => `'${text.replaceAll("'", "'\\''")}'`
  return `(unset ${TOKEN_KEYS.join(' ')}; COPILOT_HOME=${quote(dir)} ${quote(bin)} ${LOGIN_ARGS.join(' ')})`
}

/** The CLI's device sign-in, never its browser loopback flow: see `loginCommand`. */
export const LOGIN_ARGS = ['login', '--device-code'] as const

/**
 * Adds `folder` to `trustedFolders` of the account folder's `config.json`, the rest of the file kept (BTN-645).
 * Copilot runs the hooks of a repository's `.claude/settings.json` only in a trusted folder, its subfolders (the task
 * worktrees) included, and picking Copilot for a project is the consent. The project's `.mcp.json` the trust also
 * loads stays off by `--disable-mcp-server`. The CLI writes the file with a `//` comment header, so it is read as JSONC
 * and the header kept; a file that is not even that is refused rather than overwritten.
 */
export function trustFolder(dir: string, folder: string, platform: NodeJS.Platform = process.platform): void {
  const file = join(dir, CONFIG_FILE)
  let config: Record<string, unknown> = {}
  let header = ''
  if (existsSync(file)) {
    const text = readFileSync(file, 'utf8')
    const value = parseJsonc(text)
    if (value === undefined) throw new Error(`${file} is not a JSON object, so ${folder} was not added to its trustedFolders`)
    config = value
    header = leadingComments(text)
  }
  const trusted = Array.isArray(config.trustedFolders) ? config.trustedFolders : []
  if (trusted.some((each) => typeof each === 'string' && samePath(each, folder, platform))) return
  const path = pathsOf(platform)
  mkdirSync(dir, { recursive: true })
  writeFileSync(file, `${header}${JSON.stringify({ ...config, trustedFolders: [...trusted, path.resolve(folder)] }, null, 2)}\n`)
}

/** The transcript of a session in an account folder. */
export function eventsFile(dir: string, sessionId: string): string {
  return join(dir, 'session-state', sessionId, 'events.jsonl')
}
