type Json = Record<string, unknown>

/** A tool part in the shape of 1.x, as `db-v2.ts` makes it. */
export interface ToolCall {
  type: string
  tool: unknown
  callID: unknown
  state: Json
}

/** The runtime's own search over the tools' list, which a program calls like a tool. */
const SEARCH = 'search'

/**
 * OpenCode 2 gives the model no MCP tool: it calls them in a program, the input of its one tool `execute`, and names
 * the calls (`<server>.<tool>`, status, input) in the part's `state.metadata.toolCalls` once the program is over
 * (BTN-2402, seen on 2.6.7; while it runs the list is absent). Each becomes a call of its own, as 1.x writes them, so
 * whatever knows a tool by its name knows it here too: the question's card, the handoff note, the browser's steps.
 *
 * The first call keeps the program's id with its output and posted mail; a program of one call its time too, since the
 * calls have none. The program's error is told on the calls that failed. The program stays as a line of its own when it
 * called nothing, and after its calls when it failed by itself.
 */
export function nestedCalls(program: ToolCall, stored: string | null): ToolCall[] {
  const calls = stored === null ? [] : callsOf(stored)
  if (calls.length === 0) return [program]
  const { state } = program
  const broken = state.status === 'error' && !calls.some((call) => call.status === 'error')
  const nested = calls.map(({ tool, status, input }, index): ToolCall => {
    const holds = index === 0 && !broken
    return {
      type: 'tool',
      tool,
      callID: holds ? program.callID : `${String(program.callID)}:${index + 1}`,
      state: {
        status: status === 'interrupted' ? 'error' : status,
        input: record(input),
        ...(status === 'interrupted' ? { error: 'Interrupted: the program ended before the call did.' } : status === 'error' ? { error: state.error ?? '' } : {}),
        ...(holds ? { output: state.output, metadata: state.metadata } : {}),
        ...(calls.length === 1 && !broken ? { time: state.time } : {}),
      },
    }
  })
  return broken ? [...nested, program] : nested
}

function callsOf(stored: string): { tool: string; status: unknown; input: unknown }[] {
  const list: unknown = JSON.parse(stored)
  if (!Array.isArray(list)) return []
  return list.map(record).flatMap(({ tool, status, input }) => (typeof tool === 'string' && tool !== SEARCH ? [{ tool, status, input }] : []))
}

function record(value: unknown): Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Json) : {}
}
