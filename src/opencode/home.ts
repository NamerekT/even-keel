import { existsSync, mkdirSync, readFileSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AccountStatus } from '../account/model.js'
import { vendorOf } from '../agent/model-slots.js'
import { chatGptProfileOf } from '../limits/chatgpt.js'
import { asAuthJson, credentialTable } from './credentials-v2.js'

/**
 * An OpenCode account folder holds the four XDG folders OpenCode keeps its files in: `data` (`opencode/auth.json`, the
 * transcripts in `opencode/opencode.db`), `config` (`opencode/opencode.json`, `opencode/AGENTS.md`), `state` and
 * `cache` (BTN-214, `docs/accounts.md`).
 */
const XDG = { XDG_DATA_HOME: 'data', XDG_CONFIG_HOME: 'config', XDG_STATE_HOME: 'state', XDG_CACHE_HOME: 'cache' } as const

/** The user's own XDG folders as JSON, `null` for one not set: the session's commands get them back (`user-env.ts`). */
export const USER_XDG = 'EVEN_KEEL_USER_XDG'

/**
 * What every OpenCode command gets on top of the base: the account's folders, no self-update (the version is the
 * user's to choose), and none of the skills of `~/.claude/skills` and `~/.agents/skills`, which XDG does not hide.
 */
export function openCodeEnv(base: NodeJS.ProcessEnv, dir: string): NodeJS.ProcessEnv {
  const folders = Object.fromEntries(Object.entries(XDG).map(([name, folder]) => [name, join(dir, folder)]))
  const own = JSON.stringify(Object.fromEntries(Object.keys(XDG).map((name) => [name, base[name] ?? null])))
  return { ...base, ...folders, [USER_XDG]: own, OPENCODE_DISABLE_AUTOUPDATE: '1', OPENCODE_DISABLE_EXTERNAL_SKILLS: '1', OPENCODE_DISABLE_CLAUDE_CODE_SKILLS: '1' }
}

/**
 * `openCodeEnv` for a project's setup and check commands (BTN-1864): the user's XDG folders back, one the user had not
 * set dropped, as `user-env.ts` does for the session's own commands; the account's folders are OpenCode's only.
 */
export function commandEnv(base: NodeJS.ProcessEnv, dir: string): NodeJS.ProcessEnv {
  const env = openCodeEnv(base, dir)
  for (const name of Object.keys(XDG)) {
    if (base[name] === undefined) delete env[name]
    else env[name] = base[name]
  }
  delete env[USER_XDG]
  return env
}

export function databaseFile(dir: string): string {
  return join(dir, 'data', 'opencode', 'opencode.db')
}

/** The bytes of a picture OpenCode 2 keeps out of its database. */
export function blobFile(dir: string, hash: string): string {
  return join(dir, 'data', 'opencode', 'blobs', hash)
}

export function authFile(dir: string): string {
  return join(dir, 'data', 'opencode', 'auth.json')
}

/**
 * The account's `opencode/AGENTS.md`, made empty if missing: OpenCode takes the first of it and `~/.claude/CLAUDE.md`
 * as the global instructions, so the account's file keeps the user's Claude Code rules out of its sessions. The
 * project's own `AGENTS.md`, else `CLAUDE.md`, still reaches them.
 */
export function keepOwnInstructions(dir: string): void {
  const file = join(dir, 'config', 'opencode', 'AGENTS.md')
  if (existsSync(file)) return
  mkdirSync(join(dir, 'config', 'opencode'), { recursive: true })
  writeFileSync(file, '')
}

/**
 * The provider an API key is of, by its prefix: OpenCode takes a key per provider, and the page asks only for the key.
 * The name is OpenCode's provider id, the key of its `auth.json` entry.
 */
export function keyVendor(key: string): 'anthropic' | 'openai' | 'openrouter' {
  if (key.startsWith('sk-ant-')) return 'anthropic'
  return key.startsWith('sk-or-') ? 'openrouter' : 'openai'
}

/** The key into `auth.json` the way `opencode providers login` writes it: `{ "<provider>": { "type": "api", "key" } }`. */
export function writeKey(dir: string, key: string, provider: string = keyVendor(key)): void {
  mkdirSync(join(dir, 'data', 'opencode'), { recursive: true })
  writeFileSync(authFile(dir), JSON.stringify({ [provider]: { type: 'api', key } }, null, 2))
  authKept.delete(authFile(dir))
  keepOwnInstructions(dir)
}

/** A new key under its provider's entry of `auth.json`, the other providers' entries as they are (BTN-418). */
export function replaceKey(dir: string, key: string): void {
  const auth = readAuth(dir)
  const provider = consoleKey(auth)?.provider ?? keyVendor(key)
  writeFileSync(authFile(dir), JSON.stringify({ ...credentials(auth), [provider]: { type: 'api', key } }, null, 2))
  authKept.delete(authFile(dir))
}

/**
 * A key OpenCode 2 has taken into its table, into `auth.json` too when there is one, for a 1.x run in the folder later.
 * The file keeps its time: the table stays the newer of the two (`readAuth`).
 */
export function mirrorKey(dir: string, key: string, provider: string): void {
  const file = authFile(dir)
  const stat = statSync(file, { throwIfNoEntry: false })
  if (stat === undefined) return
  writeFileSync(file, JSON.stringify({ ...credentials(authJson(dir)), [provider]: { type: 'api', key } }, null, 2))
  utimesSync(file, stat.atime, stat.mtime)
  authKept.delete(file)
}

/** Console keys have no distinct prefix; the saved provider, including legacy Zen, is authoritative. */
export function consoleKey(auth: string | undefined): { provider: 'opencode-go' | 'opencode'; key: string } | null {
  const held = credentials(auth)
  for (const provider of ['opencode-go', 'opencode'] as const) {
    const entry = held[provider]
    if (entry?.type === 'api' && typeof entry.key === 'string' && entry.key.trim() !== '') return { provider, key: entry.key }
  }
  return null
}

/** The first API key of `auth.json`; `null` for a folder signed in otherwise or not at all. */
export function keyOf(dir: string): string | null {
  const auth = readAuth(dir)
  const console = consoleKey(auth)
  if (console !== null) return console.key
  for (const credential of Object.values(credentials(auth))) {
    if (credential.type === 'api' && typeof credential.key === 'string' && credential.key !== '') return credential.key
  }
  return null
}

/** The GitHub token of the `github-copilot` sign-in: its `refresh`, else its `access`; `null` — none. */
export function copilotTokenOf(auth: string | undefined): string | null {
  const copilot = credentials(auth)['github-copilot']
  if (copilot?.type !== 'oauth') return null
  return [copilot.refresh, copilot.access].find((token): token is string => typeof token === 'string' && token !== '') ?? null
}

/**
 * The way of `SIGN_INS` the folder signed in by (BTN-2601): ChatGPT's or GitHub Copilot's; `undefined` — neither or
 * both, so a sign-in again has to be told which.
 */
export function signInMethod(auth: string | undefined): string | undefined {
  const held = credentials(auth)
  const methods = [['openai', 'chatgpt'], ['github-copilot', 'copilot']].flatMap(([provider, method]) => (held[provider!]?.type === 'oauth' ? [method!] : []))
  return methods.length === 1 ? methods[0] : undefined
}

/**
 * The account as `auth.json` has it. A folder with no credential still runs OpenCode's free models, so it counts as
 * signed in, with the method `none`. The providers stay in `subscriptionType`; ChatGPT's profile is read separately.
 */
export function parseAuth(text: string | undefined): AccountStatus {
  const held = Object.entries(credentials(text))
  const types = new Set(held.map(([, credential]) => credential.type))
  const authMethod = held.length === 0 ? 'none' : types.size === 1 && types.has('api')
    ? consoleKey(text) === null ? 'api_key' : 'subscription_key' : 'oauth'
  const openai = held.find(([name, credential]) => name === 'openai' && credential.type === 'oauth')?.[1]
  const profile = openai === undefined ? undefined : chatGptProfileOf(typeof openai.access === 'string' ? openai.access : '')
  return {
    loggedIn: true, authMethod, email: profile?.email ?? null, orgName: null,
    subscriptionType: held.length === 0 ? null : held.map(([name]) => name).join(', '),
    ...(profile === undefined ? {} : { chatgptPlan: profile.plan }),
  }
}

/** The provider of OpenCode the folder runs models of, by its `auth.json` (`vendorOf`, BTN-984): its model slot. */
export function folderVendor(dir: string): string {
  return vendorOf(Object.keys(credentials(readAuth(dir))))
}

/**
 * `auth.json` by its path as last read, kept while its size and time stay (BTN-1475): the machine's facts ask it of
 * every OpenCode folder several times a computation. OpenCode's own writes change the time; ours drop the entry.
 */
const authKept = new Map<string, { mtimeMs: number; size: number; text: string }>()

/**
 * The folder's credentials in the form of `auth.json`: the file or, once OpenCode 2 has run in the folder, its table
 * (`credentials-v2.ts`), whichever changed last: a folder back on 1.x goes on with the file.
 */
export function readAuth(dir: string): string | undefined {
  const table = credentialTable(databaseFile(dir))
  if (table === undefined) return authJson(dir)
  const file = statSync(authFile(dir), { throwIfNoEntry: false })
  return file !== undefined && Math.floor(file.mtimeMs) > table.at ? authJson(dir) : asAuthJson(table)
}

function authJson(dir: string): string | undefined {
  const file = authFile(dir)
  try {
    const stat = statSync(file, { throwIfNoEntry: false })
    if (stat === undefined) {
      authKept.delete(file)
      return undefined
    }
    const held = authKept.get(file)
    if (held !== undefined && held.mtimeMs === stat.mtimeMs && held.size === stat.size) return held.text
    const text = readFileSync(file, 'utf8')
    authKept.set(file, { mtimeMs: stat.mtimeMs, size: stat.size, text })
    return text
  } catch {
    authKept.delete(file)
    return undefined
  }
}

export function credentials(text: string | undefined): Record<string, Record<string, unknown>> {
  try {
    const value: unknown = JSON.parse(text ?? '')
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return {}
    return Object.fromEntries(
      Object.entries(value).filter((entry): entry is [string, Record<string, unknown>] => typeof entry[1] === 'object' && entry[1] !== null),
    )
  } catch {
    return {}
  }
}
