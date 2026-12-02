/**
 * The lines the Claude CLI writes for a slash command typed into it (BTN-2005): the command itself as `<command-name>`
 * with `<command-message>` and `<command-args>`, a built-in command's output and caveat as `<local-command-*>` blocks.
 * The skill a command runs comes as a separate meta line.
 */
const COMMAND_LINE = /^(?:\s*<(command-[a-z-]+)>[\s\S]*?<\/\1>)+\s*$/
const LOCAL_OUTPUT = /^(?:\s*<(local-command-[a-z-]+)>[\s\S]*?<\/\1>)+\s*$/

function tagOf(text: string, tag: string): string | undefined {
  return new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(text)?.[1]
}

/** A slash command's transcript line as the person typed it: `/<name> <args>`, or `/<name>` alone; `null` for any other text. */
export function typedCommand(text: string): string | null {
  if (!text.trimStart().startsWith('<command-') || !COMMAND_LINE.test(text)) return null
  const name = tagOf(text, 'command-name')?.trim()
  if (name === undefined || name === '') return null
  const command = name.startsWith('/') ? name : `/${name}`
  const args = tagOf(text, 'command-args')?.trim() ?? ''
  return args === '' ? command : `${command} ${args}`
}

/** A built-in command's output or caveat: nothing the person wrote. */
export function isLocalOutput(text: string): boolean {
  return text.trimStart().startsWith('<local-command-') && LOCAL_OUTPUT.test(text)
}

/** A prompt for the chat's feed: a command line as typed, a command's output as nothing, anything else as it is. */
export function cliPrompt(text: string): string {
  return isLocalOutput(text) ? '' : (typedCommand(text) ?? text)
}
