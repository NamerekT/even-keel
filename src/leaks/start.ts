import { CHARS_PER_TOKEN, type StartHere, type StartItem, type StartPart, type StartPartKind } from '../stats/leaks.js'

type Json = Record<string, unknown>

const MCP_TOOL = /^mcp__(.+?)__/
/** `- name: description`; a plugin's skill name holds a colon of its own (`tasks:task`). */
const SKILL_LINE = /^- (\S+?):(?:\s|$)/

/**
 * What the first request of a Claude session held, from the first lines of its transcript (BTN-2031): the real tokens
 * of the first answer's input, split by the characters of what the CLI put into it. `null` — no answer yet.
 */
export function startOf(lines: readonly string[]): StartHere | null {
  let sessionId: string | null = null
  let at: string | null = null
  let tokens: number | null = null
  let system: number | null = null
  const tools = new Map<string, number>()
  const mcp = new Map<string, number>()
  const skills = new Map<string, number>()
  const instructions = new Map<string, number>()
  let listed = false
  let read = false

  const tool = (name: string, size: number) => {
    const server = MCP_TOOL.exec(name)?.[1]
    if (server === undefined) tools.set(name, (tools.get(name) ?? 0) + size)
    else mcp.set(server, (mcp.get(server) ?? 0) + size)
  }

  for (const text of lines) {
    const entry = parse(text)
    if (entry === undefined) continue
    if (sessionId === null && typeof entry.sessionId === 'string') sessionId = entry.sessionId
    if (entry.type === 'user' && at === null && typeof entry.timestamp === 'string') at = entry.timestamp
    if (entry.type === 'assistant' && tokens === null) tokens = inputOf(objectOf(objectOf(entry.message).usage))
    if (entry.type !== 'attachment') continue
    const attachment = objectOf(entry.attachment)
    if (attachment.type === 'prompt_snapshot' && system === null) {
      system = strings(attachment.systemPrompt).reduce((sum, part) => sum + part.length, 0)
      for (const each of Array.isArray(attachment.tools) ? attachment.tools : []) {
        const { name, description, schema } = objectOf(each)
        if (typeof name !== 'string') continue
        tool(name, name.length + (typeof description === 'string' ? description.length : 0) + JSON.stringify(schema ?? {}).length)
      }
    } else if (attachment.type === 'deferred_tools_delta') {
      for (const each of strings(attachment.addedLines)) tool(each.split(/\s/, 1)[0]!, each.length)
    } else if (attachment.type === 'skill_listing' && !listed && typeof attachment.content === 'string') {
      listed = true
      for (const each of attachment.content.split('\n')) {
        const name = SKILL_LINE.exec(each)?.[1]
        if (name !== undefined) skills.set(name, (skills.get(name) ?? 0) + each.length)
      }
    } else if (attachment.type === 'instructions' && !read && Array.isArray(attachment.files)) {
      read = true
      for (const each of attachment.files) {
        const { path, content } = objectOf(each)
        if (typeof path === 'string' && typeof content === 'string') instructions.set(path, content.length)
      }
    }
  }
  if (tokens === null) return null

  const parts = ([
    { kind: 'system', tokens: toTokens(system ?? 0), items: [] },
    part('tools', tools),
    part('mcp', mcp),
    part('skills', skills),
    part('instructions', instructions),
  ] satisfies StartPart[] as StartPart[])
    .filter((each) => each.tokens > 0)
    .sort((a, b) => b.tokens - a.tokens)
  const known = parts.reduce((sum, each) => sum + each.tokens, 0)
  parts.push({ kind: 'other', tokens: Math.max(0, tokens - known), items: [] })
  return { sessionId, at: at ?? '', tokens, parts }
}

function part(kind: StartPartKind, sizes: Map<string, number>): StartPart {
  const items: StartItem[] = [...sizes].map(([name, size]) => ({ name, tokens: toTokens(size) })).sort((a, b) => b.tokens - a.tokens || a.name.localeCompare(b.name))
  return { kind, tokens: items.reduce((sum, item) => sum + item.tokens, 0), items }
}

const toTokens = (chars: number): number => Math.round(chars / CHARS_PER_TOKEN)

function inputOf(usage: Json): number {
  const count = (key: string) => (typeof usage[key] === 'number' ? (usage[key] as number) : 0)
  return count('input_tokens') + count('cache_creation_input_tokens') + count('cache_read_input_tokens')
}

function parse(text: string): Json | undefined {
  try {
    const value: unknown = JSON.parse(text)
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Json) : undefined
  } catch {
    return undefined
  }
}

const objectOf = (value: unknown): Json => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Json) : {})
const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((each): each is string => typeof each === 'string') : [])
