import { createHash } from 'node:crypto'
import { patchCalls } from '../../src/copilot/transcript.js'
import { describeTool, trackedEdits } from '../../src/sessions/entry.js'
import { parsedFiles } from '../../src/sessions/shell-edit.js'
import { cleanText } from './compact.js'
import { commandLine, errorKindOf, type Batch } from './parse.js'

/**
 * A tool call of a Codex, OpenCode or Copilot session as a row of `tool_calls` (BTN-2671). The collectors name it as
 * Claude Code does where Claude Code has the tool (`Read`, `Edit`, `Write`, `mcp__<server>__<tool>`; a shell is `Shell`),
 * so what reads the table knows it; its brief, command and error text are built and cut as a Claude call's are.
 */
export interface AgentCall {
  id: string
  sessionId: string
  messageId: string | null
  task: string | null
  name: string
  input: Record<string, unknown>
  cwd: string | undefined
  at: string | null
}

export interface AgentResult {
  at: string | null
  chars: number
  failed: boolean
  denied?: boolean
  /** What the call answered; kept only for a failed one. */
  text: string
}

export const SHELL = 'Shell'
const ERROR_TEXT_LIMIT = 500
const SHORTEST_UNIQUE_ID = 16

export function addCall(batch: Batch, call: AgentCall, result?: AgentResult): void {
  const { sessionId, name, input, cwd } = call
  const toolUseId = rowId(sessionId, call.id)
  const command = typeof input.command === 'string' ? input.command : undefined
  batch.calls.set(toolUseId, {
    toolUseId,
    sessionId,
    messageId: call.messageId,
    task: call.task,
    name,
    inputHash: createHash('sha1').update(JSON.stringify(input)).digest('hex'),
    brief: cleanText(describeTool(name, input, cwd)),
    command: commandLine(command),
    at: call.at,
  })
  if (name === SHELL && command !== undefined) {
    const files = trackedEdits(parsedFiles(command, cwd), cwd)
    if (files.length > 0) batch.shellEdits.set(toolUseId, { toolUseId, files })
  }
  if (result === undefined) return
  batch.results.set(toolUseId, {
    toolUseId,
    resultAt: result.at,
    resultChars: result.chars,
    isError: result.failed,
    errorKind: !result.failed ? null : result.denied === true ? 'denied' : errorKindOf(result.text),
    errorText: result.failed ? cleanText(result.text.slice(0, ERROR_TEXT_LIMIT)) : null,
  })
}

/** The calls of a patch, one for each file it adds, changes or deletes: ids after the first end with `:<n>`. */
export function patchedFiles(id: string, patch: unknown): { id: string; name: string; input: Record<string, unknown> }[] {
  return patchCalls(patch).map(({ name, input }, index) => ({ id: index === 0 ? id : `${id}:${index + 1}`, name, input }))
}

// Some providers number their calls from zero in every session (`functions.bash:0`): such an id is not a key by itself.
function rowId(sessionId: string, id: string): string {
  return id.length < SHORTEST_UNIQUE_ID ? `${sessionId}:${id}` : id
}
