import { claudeCall, resultOf } from '../../src/copilot/transcript.js'
import { addCall, patchedFiles, type AgentResult } from './agent-call.js'
import type { Batch } from './parse.js'

/**
 * The tool calls of a Copilot CLI events file (BTN-2671). A response asks for them in the `toolRequests` of its
 * `assistant.message`, joined to its usage by `apiCallId`; `tool.execution_start` and `tool.execution_complete` give
 * their times and answers by `toolCallId`. A plugin's skill is named there without its plugin, which `skill.invoked`
 * tells.
 */
type Json = Record<string, unknown>

interface Asked {
  id: string
  tool: string
  args: unknown
  server: string | null
  serverTool: string | null
  messageId: string | null
  task: string | null
  cwd: string | null
  at: string
  result?: AgentResult
}

export class CopilotCalls {
  private readonly responses = new Map<string, string>()
  private readonly calls = new Map<string, Asked>()
  private readonly plugins = new Map<string, string>()

  /** The usage of the response `apiCallId` is written under `messageId`. */
  responded(apiCallId: unknown, messageId: string): void {
    if (typeof apiCallId === 'string') this.responses.set(apiCallId, messageId)
  }

  push(type: unknown, data: Json, at: string, task: string | null, cwd: string | null): void {
    if (type === 'assistant.message') {
      const messageId = this.responses.get(str(data.apiCallId) ?? '') ?? null
      for (const each of Array.isArray(data.toolRequests) ? data.toolRequests : []) {
        const request = record(each)
        const id = str(request?.toolCallId)
        const tool = str(request?.name)
        if (id === null || tool === null || this.calls.has(id)) continue
        const server = str(request!.mcpServerName)
        const serverTool = str(request!.mcpToolName)
        this.calls.set(id, { id, tool, args: request!.arguments, server, serverTool, messageId, task, cwd, at })
      }
    } else if (type === 'tool.execution_start') {
      const call = this.calls.get(str(data.toolCallId) ?? '')
      if (call !== undefined) call.at = at
    } else if (type === 'tool.execution_complete') {
      const call = this.calls.get(str(data.toolCallId) ?? '')
      if (call !== undefined) call.result = resultFor(data, at)
    } else if (type === 'skill.invoked') {
      const name = str(data.name)
      const plugin = str(data.pluginName)
      if (name !== null && plugin !== null) this.plugins.set(name, plugin)
    }
  }

  finish(batch: Batch, sessionId: string): void {
    for (const call of this.calls.values()) {
      const at = new Date(call.at).toISOString()
      for (const { id, name, input } of this.rowsOf(call)) {
        const result = call.result === undefined || id === call.id ? call.result : { ...call.result, chars: 0 }
        addCall(batch, { id, sessionId, messageId: call.messageId, task: call.task, name, input, cwd: call.cwd ?? undefined, at }, result)
      }
    }
  }

  private rowsOf(call: Asked): { id: string; name: string; input: Json }[] {
    if (call.tool === 'apply_patch') return patchedFiles(call.id, call.args)
    const args = record(call.args) ?? {}
    if (call.server !== null && call.serverTool !== null) return [{ id: call.id, name: `mcp__${call.server}__${call.serverTool}`, input: args }]
    const { name, input } = claudeCall(call.tool, args)
    const plugin = name === 'Skill' ? this.plugins.get(str(input.skill) ?? '') : undefined
    return [{ id: call.id, name, input: plugin === undefined ? input : { ...input, skill: `${plugin}:${input.skill}` } }]
  }
}

// A refused call has an error of code `denied` and no result; a shell's non-zero exit code comes with `success: true`.
function resultFor(data: Json, at: string): AgentResult {
  const error = record(data.error)
  const exit = record(data.shellExecution)?.exitCode
  const failed = data.success === false || (typeof exit === 'number' && exit !== 0)
  const answered = str(error?.message) ?? str(record(data.result)?.content) ?? ''
  return { at: new Date(at).toISOString(), chars: answered.length, failed, denied: error?.code === 'denied', text: resultOf(data) }
}

function record(value: unknown): Json | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Json) : undefined
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null
}
