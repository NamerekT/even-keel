import { SERVER_NAME } from '../../../src/packages/settings.js'
import { serverEntry, serverPairs, type Transport } from './packageView.js'

/** A server read from pasted JSON: what the add dialog's fields show and what is saved. */
export interface PastedServer {
  /** Empty when the JSON gives none. */
  name: string
  transport: Transport
  target: string
  pairs: string
  entry: Record<string, unknown>
  /** Values of `env` or `headers` that no line of the field can hold. */
  unfit: Record<string, string>
  /** Saved in the entry, shown in no field. */
  aside: string[]
  ignored: string[]
  /** It has an http(s) address or a command. */
  usable: boolean
}

export type Pasted = { kind: 'empty' } | { kind: 'notJson'; line: number | null } | { kind: 'noServers' } | { kind: 'servers'; servers: PastedServer[] }

type Json = Record<string, unknown>

const WRAPPERS = ['mcpServers', 'servers']

/** The JSON of an MCP server's README: a map of servers, wrapped or not, or one server alone. */
export function parseServers(text: string): Pasted {
  if (text.trim() === '') return { kind: 'empty' }
  const json = relaxed(text.replace(/^\uFEFF/, ''))
  let value: unknown
  try {
    value = JSON.parse(json)
  } catch (error) {
    // The parser's own message quotes the text, a token among it: only the line is taken from it.
    return { kind: 'notJson', line: lineOf((error as Error).message, json) }
  }
  const servers = isObject(value) ? serversOf(value) : []
  return servers.length === 0 ? { kind: 'noServers' } : { kind: 'servers', servers }
}

/** Why a server of a list cannot be added; `taken` — the names the catalog has. */
export function serverBlock(server: PastedServer, taken: ReadonlySet<string>): 'noTarget' | 'badName' | 'exists' | null {
  if (!server.usable) return 'noTarget'
  if (!SERVER_NAME.test(server.name)) return 'badName'
  return taken.has(server.name) ? 'exists' : null
}

/** The entry of the dialog's fields, with what the pasted server has beyond them; `null` while a field is wrong. */
export function filledEntry(transport: Transport, target: string, pairs: string, filled: PastedServer | null): Json | null {
  const typed = serverEntry(transport, target, pairs)
  if (typed === null || filled === null || filled.transport !== transport) return typed
  const { command, args, cwd, timeout } = filled.entry
  const field = transport === 'http' ? 'headers' : 'env'
  const values = { ...filled.unfit, ...(typed[field] as Record<string, string> | undefined) }
  return {
    ...typed,
    // The command line cannot spell every argument: left as filled, it saves the pasted ones.
    ...(transport === 'stdio' && target === filled.target && { command, args }),
    ...(Object.keys(values).length > 0 && { [field]: values }),
    ...(cwd !== undefined && { cwd }),
    ...(timeout !== undefined && { timeout }),
  }
}

function serversOf(file: Json): PastedServer[] {
  const wrapper = WRAPPERS.find((key) => isObject(file[key]) && !isServer(file[key]))
  if (wrapper === undefined && isServer(file)) return [pastedServer('', file, [])]
  const map = wrapper === undefined ? file : (file[wrapper] as Json)
  const named = Object.entries(map).filter(([, entry]) => wrapper !== undefined || isObject(entry))
  const beside = Object.keys(file).filter((key) => (wrapper === undefined ? !isObject(file[key]) : key !== wrapper))
  return named.map(([name, entry]) => pastedServer(name, isObject(entry) ? entry : {}, beside))
}

function pastedServer(name: string, source: Json, beside: string[]): PastedServer {
  const transport: Transport = typeof source.command === 'string' || typeof source.url !== 'string' ? 'stdio' : 'http'
  const http = transport === 'http'
  const field = http ? 'headers' : 'env'
  const address = typeof source.url === 'string' ? source.url.trim() : ''
  const command = typeof source.command === 'string' ? source.command.trim() : ''
  const usable = http ? /^https?:\/\/\S+$/i.test(address) : command !== ''
  const ignored: string[] = []
  const fit: Record<string, string> = {}
  const unfit: Record<string, string> = {}
  const kept: Json = {}
  let args: string[] = []
  for (const [key, value] of Object.entries(source)) {
    if (key === (http ? 'url' : 'command')) continue
    if (key === 'type' && (http ? value === 'http' || value === 'streamable-http' : value === 'stdio')) continue
    if (key === 'args' && !http && Array.isArray(value) && value.every(isScalar)) args = value.map(String)
    else if (key === 'cwd' && !http && typeof value === 'string') kept.cwd = value
    else if (key === 'timeout' && typeof value === 'number' && value > 0) kept.timeout = value
    else if (key === field && isObject(value)) {
      for (const [each, raw] of Object.entries(value)) {
        if (!isScalar(raw)) ignored.push(`${field}.${each}`)
        else if (fitsLine(transport, each, String(raw))) fit[each] = String(raw)
        else unfit[each] = String(raw)
      }
    } else ignored.push(key)
  }
  const values = { ...fit, ...unfit }
  return {
    name,
    transport,
    target: http ? address : command === '' ? '' : [command, ...args].map(quoted).join(' '),
    pairs: Object.entries(fit).map(([each, value]) => (http ? `${each}: ${value}` : `${each}=${value}`)).join('\n'),
    entry: {
      ...(http ? { type: 'http', url: address } : { command, args }),
      ...(Object.keys(values).length > 0 && { [field]: values }),
      ...kept,
    },
    unfit,
    aside: [...Object.keys(kept), ...Object.keys(unfit).map((each) => `${field}.${each}`)],
    ignored: [...ignored, ...beside],
    usable,
  }
}

function fitsLine(transport: Transport, name: string, value: string): boolean {
  const line = transport === 'http' ? `${name}: ${value}` : `${name}=${value}`
  return !/[\r\n]/.test(line) && serverPairs(transport, line)?.[name] === value
}

/** An argument as the command field reads it back: quoted when it has a space, starts with a quote or is empty. */
function quoted(word: string): string {
  if (word !== '' && !/\s|^["']/.test(word)) return word
  return word.includes('"') ? `'${word}'` : `"${word}"`
}

/** Comments and trailing commas, as READMEs have them, turned into spaces: the lines stay where they were. */
function relaxed(text: string): string {
  const string = String.raw`"(?:\\.|[^"\\\n])*"`
  return text
    .replace(new RegExp(String.raw`${string}|//[^\n]*|/\*[\s\S]*?\*/`, 'g'), (found) => (found.startsWith('"') ? found : found.replace(/[^\n]/g, ' ')))
    .replace(new RegExp(String.raw`${string}|,(?=\s*[}\]])`, 'g'), (found) => (found === ',' ? ' ' : found))
}

function lineOf(message: string, text: string): number | null {
  const line = /line (\d+) column/.exec(message)?.[1]
  if (line !== undefined) return Number(line)
  const position = /at position (\d+)/.exec(message)?.[1]
  return position === undefined ? null : text.slice(0, Number(position)).split('\n').length
}

const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)

const isScalar = (value: unknown) => typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'

const isServer = (value: unknown) => isObject(value) && (typeof value.command === 'string' || typeof value.url === 'string')
