import type { ToolRow } from '../../src/opencode/db.js'
import { claudeCall } from '../../src/opencode/transcript.js'
import { addCall, patchedFiles, type AgentResult } from './agent-call.js'
import type { Batch, ParseContext } from './parse.js'
import { taskOf } from './task.js'

/**
 * The tool calls of an OpenCode database (BTN-2671). An MCP tool of a plugin package is `plugin_<plugin>_<server>_<tool>`
 * there, and `<server>.<tool>` in a program of OpenCode 2; a skill of a package is named without its plugin, which the
 * folder it was loaded from tells.
 */
type Json = Record<string, unknown>

const PACKAGE_TOOL = /^(plugin_[^_.]+_[^_.]+)[_.](.+)$/
const SERVER_TOOL = /^([^.]+)\.(.+)$/
const PACKAGE_SKILL = /[\\/]packages[\\/]([^\\/@]+)@[^\\/]+[\\/][^\\/]+[\\/]plugin[\\/]skills[\\/]/
const REFUSED = /rejected permission to use|rule which prevents you from using/
const PATCHES = new Set(['apply_patch', 'patch'])

/** The calls of the sessions `batch` holds: a session without a response has no row, and none of its calls. */
export function addOpenCodeCalls(batch: Batch, rows: ToolRow[], context: ParseContext): void {
  for (const row of rows) {
    const sessionId = row.parent ?? row.session
    const { tool, callID, state } = row.call
    if (!batch.sessions.has(sessionId) || typeof tool !== 'string' || typeof callID !== 'string') continue
    const messageId = `opencode:${row.message}`
    const time = record(state.time)
    const at = iso(time?.start) ?? iso(row.at)
    const task = taskOf({ launch: context.launches.get(sessionId)?.task, branch: null, cwd: row.cwd })
    const result = resultOf(state, iso(time?.end))
    for (const { id, name, input } of rowsOf(tool, callID, record(state.input) ?? {}, row.skillDir)) {
      addCall(
        batch,
        { id, sessionId, messageId: batch.messages.has(messageId) ? messageId : null, task, name, input, cwd: row.cwd ?? undefined, at },
        result === undefined || id === callID ? result : { ...result, chars: 0 },
      )
    }
  }
}

function rowsOf(tool: string, id: string, input: Json, skillDir: string | null): { id: string; name: string; input: Json }[] {
  if (PATCHES.has(tool)) return patchedFiles(id, input.patchText ?? input.patch)
  const mcp = PACKAGE_TOOL.exec(tool) ?? SERVER_TOOL.exec(tool)
  if (mcp !== null) return [{ id, name: `mcp__${mcp[1]}__${mcp[2]}`, input }]
  const call = claudeCall(tool, input)
  const plugin = call.name === 'Skill' ? PACKAGE_SKILL.exec(skillDir ?? '')?.[1] : undefined
  return [{ id, name: call.name, input: plugin === undefined ? call.input : { ...call.input, skill: `${plugin}:${String(call.input.skill)}` } }]
}

/** `undefined` — the call has not ended. A shell's non-zero exit code comes with a completed call. */
function resultOf(state: Json, at: string | null): AgentResult | undefined {
  if (state.status !== 'completed' && state.status !== 'error') return undefined
  const error = typeof state.error === 'string' ? state.error : ''
  const exit = typeof state.exitCode === 'number' ? state.exitCode : 0
  const failed = state.status === 'error' || exit !== 0
  const head = typeof state.outputHead === 'string' ? state.outputHead : ''
  const chars = typeof state.output === 'number' && state.output > 0 ? state.output : error.length
  return { at, chars, failed, denied: REFUSED.test(error), text: exit !== 0 ? `Exit code ${exit}\n${head}` : error }
}

function iso(ms: unknown): string | null {
  return typeof ms === 'number' && Number.isFinite(ms) ? new Date(ms).toISOString() : null
}

function record(value: unknown): Json | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Json) : undefined
}
