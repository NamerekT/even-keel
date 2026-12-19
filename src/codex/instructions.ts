import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { StartRuleFiles } from '../projects/ruleFiles.js'
import { plainRules, type DeliveredRule } from '../tools/ruleDelivery.js'

// Codex reads no `.claude/rules` (BTN-2185): the rules without masks go in `developer_instructions`, which a compaction
// keeps; a SessionStart hook's text is cut at 10 KB. The flag replaces the key of the config files, so theirs goes first.

/**
 * The room for the value as the command line holds it, quoted for TOML and again for Windows, where the whole line is
 * 32,767 characters and the servers and plugins of the session take their part.
 */
const ROOM = 20_000

const LEAD = 'These rules of the user and the project hold for all your work in this session.'
const UNREAD = 'These rules had no room here. Read each of these files before any other work, and again after a compaction:'

const sizeOf = (text: string): number => JSON.stringify(JSON.stringify(text)).length

/** The instructions with the rules after the folder's `own`; `null` — nothing to add, or `own` leaves no room. */
export function rulesInstructions(own: string | null, rules: readonly DeliveredRule[]): string | null {
  if (rules.length === 0) return null
  const textOf = (given: ReadonlySet<DeliveredRule>) => {
    const blocks = rules.filter((rule) => given.has(rule)).map((rule) => `<rule path="${rule.name}">\n${rule.text}\n</rule>`)
    const unread = rules.filter((rule) => !given.has(rule)).map((rule) => `- ${rule.path}`)
    return [own, ...(blocks.length === 0 ? [] : [LEAD, ...blocks]), unread.length === 0 ? null : [UNREAD, ...unread].join('\n')].filter((part) => part !== null && part !== '').join('\n\n')
  }
  const given = new Set<DeliveredRule>()
  for (const rule of rules) if (sizeOf(textOf(new Set([...given, rule]))) <= ROOM) given.add(rule)
  const text = textOf(given)
  return sizeOf(text) > ROOM ? null : text
}

/** The `-c` flag with the rules of a session in `cwd`; the project's own `developer_instructions` win over the account's. */
export function instructionArgs(given: StartRuleFiles | undefined, homeDir: string, cwd: string): string[] {
  const rules = plainRules(given, cwd)
  if (rules.length === 0) return []
  const own = instructionsIn(join(cwd, '.codex', 'config.toml')) ?? instructionsIn(join(homeDir, 'config.toml'))
  const text = rulesInstructions(own, rules)
  if (text === null) {
    console.log(`codex: no room for the rules files beside the developer_instructions of ${homeDir}`)
    return []
  }
  return ['-c', `developer_instructions=${JSON.stringify(text)}`]
}

function instructionsIn(file: string): string | null {
  try {
    return tomlString(readFileSync(file, 'utf8'), 'developer_instructions')
  } catch {
    return null
  }
}

const KEY = /^(?:"([^"\n]*)"|'([^'\n]*)'|([A-Za-z0-9_.-]+))[ \t]*=[ \t]*/
const STRING = /^(?:"""(?:\\[^]|[^\\])*?"{3,5}|'''[^]*?'{3,5}|"(?:\\.|[^"\\\n])*"|'[^'\n]*')/

/** The value of a top-level string key of a TOML file; `null` — it has none, or the file cannot be followed up to it. */
export function tomlString(toml: string, key: string): string | null {
  let rest = toml.replace(/^\uFEFF/, '')
  for (;;) {
    rest = rest.replace(/^(?:\s+|#[^\n]*)+/, '')
    const named = rest.match(KEY)
    if (named === null) return null
    rest = rest.slice(named[0].length)
    const text = rest.match(STRING)
    if ((named[1] ?? named[2] ?? named[3]) === key) return text === null ? null : unquoted(text[0])
    rest = afterValue(rest)
  }
}

/** What follows the value `text` starts with: its line's end, outside strings, comments and brackets. */
function afterValue(text: string): string {
  let depth = 0
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!
    if (char === '"' || char === "'") i += (text.slice(i).match(STRING)?.[0].length ?? 1) - 1
    else if (char === '#') while (i + 1 < text.length && text[i + 1] !== '\n') i++
    else if (char === '[' || char === '{') depth++
    else if (char === ']' || char === '}') depth--
    else if (char === '\n' && depth <= 0) return text.slice(i + 1)
  }
  return ''
}

const ESCAPES: Record<string, string> = { b: '\b', t: '\t', n: '\n', f: '\f', r: '\r', e: '\u001b' }

function unquoted(text: string): string {
  const long = text.startsWith('"""') || text.startsWith("'''")
  const marks = long ? 3 : 1
  const body = text.slice(marks, -marks).replace(long ? /^\r?\n/ : /^$/, '')
  if (text[0] === "'") return body
  return body.replace(/\\(?:u([0-9a-fA-F]{4})|U([0-9a-fA-F]{8})|x([0-9a-fA-F]{2})|([ \t]*\r?\n\s*)|(.))/g, (_, short, full, byte, folded, char) => {
    if (folded !== undefined) return ''
    const code = short ?? full ?? byte
    return code === undefined ? (ESCAPES[char] ?? char) : String.fromCodePoint(Math.min(parseInt(code, 16), 0x10ffff))
  })
}
