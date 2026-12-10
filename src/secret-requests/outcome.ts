/** What the model learns of a secret request: never the value. */
export type SecretOutcome = 'given' | 'declined' | 'unattended' | 'waiting'

/** A `secret_request` call as the chat's feed shows it: the secret's name and how the call ended. */
export interface SecretLine {
  name: string
  outcome: SecretOutcome
}

/** The tool's name; an agent names an MCP tool `mcp__…__secret_request`, `server_secret_request` or `server.secret_request`. */
export const SECRET_TOOL = 'secret_request'

const isSecretTool = (name: string): boolean => name === SECRET_TOOL || name.endsWith(`_${SECRET_TOOL}`) || name.endsWith(`.${SECRET_TOOL}`)

const OPENINGS: [string, SecretOutcome][] = [
  ['The user gave the secret ', 'given'],
  ['The user declined to give the secret ', 'declined'],
  ['Declined: the chain runs unattended', 'unattended'],
  ['Still waiting for the user to give the secret ', 'waiting'],
]

/**
 * The call's answer to the model; `secretLineOf` reads it back by its opening, so the two change together. A given
 * package's key (`forPackage`) goes only to its server, so the answer names no wrapper.
 */
export function outcomeText(name: string, outcome: SecretOutcome, forPackage = false): string {
  switch (outcome) {
    case 'given':
      if (forPackage) return `The user gave the secret "${name}". Even Keel keeps its value; it is not shown to you. The package's server gets it behind Even Keel's gateway.`
      return (
        `The user gave the secret "${name}". Even Keel keeps its value; it is not shown to you. ` +
        `To use it, run the command through Even Keel's wrapper with {{secret:${name}}} where the value goes: ` +
        `node "$EVEN_KEEL_EXEC" exec -- <command> <arguments with {{secret:${name}}}>. ` +
        'The wrapper puts the value into the arguments and masks it in the output; never try to read or print the value itself.'
      )
    case 'declined':
      return `The user declined to give the secret "${name}". Do not ask for it again unless the user says so.`
    case 'unattended':
      return `Declined: the chain runs unattended and there is nobody to ask for the secret "${name}". Go on without it, or say in your final message that it is needed.`
    case 'waiting':
      return `Still waiting for the user to give the secret "${name}". Call secret_request again with the same name to keep waiting.`
  }
}

/**
 * The feed's line of a `secret_request` call (BTN-2075): `waiting` while it runs (no `result` yet), then by its answer.
 * `undefined` — another tool, or an answer that is none of the outcomes (a refused call: its line stays a plain call).
 */
export function secretLineOf(tool: string, input: Record<string, unknown>, result?: string): SecretLine | undefined {
  if (!isSecretTool(tool) || typeof input.name !== 'string') return undefined
  const outcome = result === undefined ? 'waiting' : OPENINGS.find(([opening]) => result.trimStart().startsWith(opening))?.[1]
  return outcome === undefined ? undefined : { name: input.name.trim(), outcome }
}
