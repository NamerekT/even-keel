import { packageServerName } from '../../src/codex/aside.js'
import { changeInput } from '../../src/codex/rollout.js'
import { addCall, patchedFiles, SHELL, type AgentResult } from './agent-call.js'
import type { Batch } from './parse.js'

/**
 * The tool calls of a Codex rollout (BTN-2671). The model asks for a call with a `response_item` written before the
 * `token_usage_record` of its response, and reads the answer in the matching `*_output` item. What the call did is an
 * `item_completed` event: a command, an MCP call or a file change, under the call's own id or, in a program of `exec`,
 * under one of its own. Such events become the calls, as the chat shows them; a call that left none stands for itself.
 */
type Json = Record<string, unknown>

interface Done {
  id: string
  name: string
  input: Json
  at: string
  endedAt: string
  failed: boolean
  denied: boolean
  text: string
  /** The characters the event itself holds, by which the answer of its call is split. */
  own: number
}

interface Asked {
  id: string
  name: string
  input: Json
  at: string
  cwd: string | null
  messageId: string | null
  output?: { at: string; text: string; chars: number }
  events: Map<string, Done>
}

const PROGRAM = 'exec'
const ASKS = new Set(['function_call', 'custom_tool_call', 'local_shell_call', 'tool_search_call', 'web_search_call'])
const ANSWERS = new Set(['function_call_output', 'custom_tool_call_output', 'local_shell_call_output', 'tool_search_output'])
const REFUSED = /^(Script failed|unsupported (custom tool )?call|aborted)/
const EXIT = /^(?:Exit code: |Process exited with code )(-?\d+)/m
const SHELLS = new Set(['exec_command', 'shell', 'shell_command', 'local_shell'])

export class RolloutCalls {
  private readonly calls: Asked[] = []
  private readonly byId = new Map<string, Asked>()
  private waiting: Asked[] = []
  private readonly loose: Done[] = []
  private searches = 0

  /** `payload` of a `response_item` or `event_msg` line, with the folder of its turn. */
  push(type: unknown, payload: Json, at: string, cwd: string | null): void {
    const kind = payload.type
    if (type === 'event_msg') {
      if (kind === 'task_started') this.waiting = []
      else if (kind === 'item_completed') this.completed(record(payload.item), payload, at, cwd)
    } else if (type === 'response_item' && typeof kind === 'string') {
      if (ASKS.has(kind)) this.asked(kind, payload, at, cwd)
      else if (ANSWERS.has(kind)) this.answer(payload, at)
    }
  }

  /** The response the calls since the last one belong to: its usage has just been written. */
  responded(messageId: string): void {
    for (const call of this.waiting) call.messageId = messageId
    this.waiting = []
  }

  finish(batch: Batch, sessionId: string, task: (cwd: string | null) => string | null): void {
    const add = (call: Omit<Asked, 'events' | 'output' | 'at'>, at: string, result?: AgentResult) =>
      addCall(batch, { id: call.id, sessionId, messageId: call.messageId, task: task(call.cwd), name: call.name, input: call.input, cwd: call.cwd ?? undefined, at }, result)
    for (const call of this.calls) {
      const events = [...call.events.values()]
      const shares = split(call.output?.chars, events.map((done) => done.own))
      events.forEach((done, index) =>
        add({ ...call, id: done.id, name: done.name, input: done.input }, done.at, resultOf(done, shares[index]!)),
      )
      const failed = call.name === PROGRAM && call.output !== undefined && REFUSED.test(call.output.text)
      if (events.length === 0) {
        for (const each of standIns(call)) add({ ...call, ...each }, call.at, each.result)
      } else if (failed && !events.some((done) => done.failed)) {
        add(call, call.at, { at: call.output!.at, chars: 0, failed: true, text: call.output!.text })
      }
    }
    for (const done of this.loose) add({ ...done, cwd: null, messageId: null }, done.at, resultOf(done, done.own))
  }

  private asked(kind: string, payload: Json, at: string, cwd: string | null): void {
    const search = kind === 'web_search_call'
    const id = str(payload.call_id) ?? str(payload.id) ?? (search ? `web:${this.searches++}` : null)
    if (id === null || this.byId.has(id)) return
    const { name, input } = askedCall(kind, payload)
    const call: Asked = { id, name, input, at, cwd, messageId: null, events: new Map() }
    this.calls.push(call)
    this.byId.set(id, call)
    this.waiting.push(call)
  }

  private answer(payload: Json, at: string): void {
    const call = this.byId.get(str(payload.call_id) ?? '')
    if (call === undefined) return
    const parts = textsOf(payload.output)
    call.output = { at, text: parts.join('\n'), chars: parts.reduce((sum, part) => sum + part.length, 0) }
  }

  private completed(item: Json | undefined, payload: Json, at: string, cwd: string | null): void {
    const id = str(item?.id)
    if (item === undefined || id === null) return
    const started = time(payload.started_at_ms) ?? at
    const events = eventsOf(item, id, started, time(payload.completed_at_ms) ?? at)
    if (events.length === 0) return
    const call = this.byId.get(id) ?? this.programAt(started)
    for (const done of events) {
      if (call === undefined) this.loose.push(done)
      else call.events.set(done.id, done)
    }
  }

  // The program that was running when the event began: the first still unanswered then.
  private programAt(at: string): Asked | undefined {
    const programs = this.calls.filter((call) => call.name === PROGRAM && call.at <= at)
    return programs.find((call) => call.output === undefined || call.output.at >= at) ?? programs.at(-1)
  }
}

function resultOf(done: Done, chars: number): AgentResult {
  return { at: done.endedAt, chars, failed: done.failed, denied: done.denied, text: done.text }
}

/** The characters the model read of a call's events: the answer it got, split by what each of them holds. */
function split(answer: number | undefined, own: number[]): number[] {
  if (answer === undefined) return own
  const sum = own.reduce((total, each) => total + each, 0)
  return own.map((each, index) => (sum > 0 ? Math.round((answer * each) / sum) : index === 0 ? answer : 0))
}

function eventsOf(item: Json, id: string, at: string, endedAt: string): Done[] {
  const declined = item.status === 'declined'
  const base = { id, at, endedAt, denied: declined }
  if (item.type === 'CommandExecution') {
    const command = commandOf(item.command)
    const output = [item.aggregated_output, item.stderr, item.stdout].find((value): value is string => typeof value === 'string' && value !== '') ?? ''
    const exit = typeof item.exit_code === 'number' ? item.exit_code : 0
    const failed = declined || item.status === 'failed' || exit !== 0
    return [{ ...base, name: SHELL, input: { command }, failed, text: failed && exit !== 0 ? `Exit code ${exit}\n${output}` : output, own: output.length }]
  }
  if (item.type === 'FileChange') {
    const failed = declined || item.status === 'failed'
    const text = str(failed ? item.stderr : item.stdout) ?? ''
    return Object.entries(record(item.changes) ?? {}).map(([path, change], index) => ({
      ...base,
      id: index === 0 ? id : `${id}:${index + 1}`,
      name: record(change)?.type === 'add' ? 'Write' : 'Edit',
      input: changeInput(path, record(change)),
      failed,
      text,
      own: index === 0 ? text.length : 0,
    }))
  }
  if (typeof item.server !== 'string' || typeof item.tool !== 'string') return []
  const result = record(item.result)
  const error = typeof item.error === 'string' ? item.error : str(record(item.error)?.message)
  const parts = result === undefined ? [error ?? ''] : textsOf(result.content)
  return [{
    ...base,
    name: `mcp__${packageServerName(item.server)}__${item.tool}`,
    input: record(item.arguments) ?? {},
    failed: declined || item.status === 'failed' || result?.isError === true,
    text: parts.join('\n'),
    own: parts.reduce((sum, part) => sum + part.length, 0),
  }]
}

/** The rows of a call that left no event: itself, or an edit per file of its patch. */
function standIns(call: Asked): { id: string; name: string; input: Json; result?: AgentResult }[] {
  const rows = call.name === 'apply_patch' ? patchedFiles(call.id, call.input.input) : [{ id: call.id, name: call.name, input: call.input }]
  const output = call.output
  if (output === undefined) return rows
  const exit = call.name === SHELL ? exitOf(output.text) : null
  const failed = REFUSED.test(output.text) || (exit !== null && exit !== 0)
  return rows.map((row, index) => ({ ...row, result: { at: output.at, chars: index === 0 ? output.chars : 0, failed, text: output.text } }))
}

/** A call as the model asked for it: a shell's under the name and argument the other agents' shells have. */
function askedCall(kind: string, payload: Json): { name: string; input: Json } {
  if (kind === 'web_search_call') return { name: 'WebSearch', input: { query: str(record(payload.action)?.query) ?? '' } }
  const raw = payload.arguments ?? payload.input
  const args = typeof raw === 'string' ? (record(parse(raw)) ?? { input: raw }) : (record(raw) ?? record(payload.action) ?? {})
  const name = kind === 'local_shell_call' ? 'local_shell' : kind === 'tool_search_call' ? 'tool_search' : (str(payload.name) ?? kind)
  const namespace = str(payload.namespace)
  if (namespace?.startsWith('mcp__') === true) return { name: `mcp__${packageServerName(namespace.slice('mcp__'.length))}__${name}`, input: args }
  if (SHELLS.has(name)) return { name: SHELL, input: { command: commandOf(args.cmd ?? args.command) } }
  return { name, input: args }
}

/** `["bash", "-lc", "git status"]`: the last element is the command the shell runs. */
function commandOf(command: unknown): string {
  if (typeof command === 'string') return command
  return Array.isArray(command) && typeof command.at(-1) === 'string' ? (command.at(-1) as string) : ''
}

// The header of a shell's answer names its exit code; older CLIs answer in JSON with it in `metadata`.
function exitOf(text: string): number | null {
  const code = record(record(parse(text))?.metadata)?.exit_code
  if (typeof code === 'number') return code
  const found = EXIT.exec(text.split('\n', 4).join('\n'))
  return found === null ? null : Number(found[1])
}

function textsOf(output: unknown): string[] {
  if (typeof output === 'string') return [output]
  if (!Array.isArray(output)) return []
  return output.map((block) => record(block)?.text).filter((text): text is string => typeof text === 'string')
}

function time(value: unknown): string | null {
  return typeof value === 'number' && Number.isFinite(value) ? new Date(value).toISOString() : null
}

function parse(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

function record(value: unknown): Json | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Json) : undefined
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null
}
