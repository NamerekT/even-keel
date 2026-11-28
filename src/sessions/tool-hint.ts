/**
 * The line a resumed `--bg` session with packages gets after its message (BTN-1828). The CLI process a resume starts
 * may run its first turn before the packages' MCP servers connect and tell the model their tools are gone, and a copy
 * (`--fork-session`) was seen never announcing them again (CLI 2.1.331): `ToolSearch` still finds them.
 */
export const TOOL_HINT =
  '(Even Keel: this session was resumed, and the CLI may not have announced its MCP tools yet. If a tool you need, such as one of the `tasks` server, seems missing, look it up with ToolSearch before deciding it is not there.)'

const SUFFIX = `\n\n${TOOL_HINT}`

export function withToolHint(prompt: string): string {
  return `${prompt}${SUFFIX}`
}

/** The message as the user wrote it, for the chat's feed. */
export function withoutToolHint(text: string): string {
  return text.endsWith(SUFFIX) ? text.slice(0, -SUFFIX.length) : text
}
