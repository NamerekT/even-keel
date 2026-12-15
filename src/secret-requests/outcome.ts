/** What the model learns of a secret request: never the value. */
export type SecretOutcome = 'given' | 'declined' | 'unattended' | 'waiting'

/** One field's answer of a `secret_request` call. */
export interface SecretResult {
  name: string
  outcome: SecretOutcome
}

/**
 * A `secret_request` call as the chat's feed shows it: the secret's name (several fields — their names, comma-separated)
 * and how the call ended. A request answered in part (BTN-2155) names the given ones as `name` and the declined as `declined`.
 */
export interface SecretLine {
  name: string
  outcome: SecretOutcome
  declined?: string
}

/** The names of a request's fields as a notification and the page's chat name them. */
export const secretNames = (fields: readonly { name: string }[]): string => fields.map((field) => field.name).join(', ')

/** The tool's name; an agent names an MCP tool `mcp__…__secret_request`, `server_secret_request` or `server.secret_request`. */
export const SECRET_TOOL = 'secret_request'

const isSecretTool = (name: string): boolean => name === SECRET_TOOL || name.endsWith(`_${SECRET_TOOL}`) || name.endsWith(`.${SECRET_TOOL}`)

const OPENINGS: [string, SecretOutcome][] = [
  ['The user gave the secret ', 'given'],
  ['The user declined to give the secret ', 'declined'],
  ['Declined: the chain runs unattended', 'unattended'],
  ['Still waiting for the user to give the secret', 'waiting'],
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

const quoted = (names: string[]): string => names.map((name) => `"${name}"`).join(', ')

/**
 * The answer of a request of several fields (BTN-2155): "still waiting" and "unattended" are the whole request's, one line
 * naming every field; a given or declined request has a line for each field, so the model learns each name's outcome. One
 * field is `outcomeText`'s own text.
 */
export function outcomesText(results: readonly SecretResult[], forPackage = false): string {
  const [first] = results
  if (results.length === 1) return outcomeText(first!.name, first!.outcome, forPackage)
  const names = quoted(results.map((each) => each.name))
  if (results.every((each) => each.outcome === 'waiting')) return `Still waiting for the user to give the secrets ${names}. Call secret_request again with the same fields to keep waiting.`
  if (results.every((each) => each.outcome === 'unattended')) {
    return `Declined: the chain runs unattended and there is nobody to ask for the secrets ${names}. Go on without them, or say in your final message that they are needed.`
  }
  return results.map((each) => outcomeText(each.name, each.outcome, forPackage)).join('\n')
}

/** The names a call's input holds: `name`, or the `name` of each of `fields`. */
function inputNames(input: Record<string, unknown>): string[] {
  if (typeof input.name === 'string') return [input.name.trim()]
  if (!Array.isArray(input.fields)) return []
  return input.fields.flatMap((field) => (typeof field === 'object' && field !== null && typeof (field as { name?: unknown }).name === 'string' ? [(field as { name: string }).name.trim()] : []))
}

/**
 * The feed's line of a `secret_request` call (BTN-2075): `waiting` while it runs (no `result` yet), then by its answer.
 * `undefined` — another tool, or an answer that is none of the outcomes (a refused call: its line stays a plain call).
 */
export function secretLineOf(tool: string, input: Record<string, unknown>, result?: string): SecretLine | undefined {
  const asked = inputNames(input)
  if (!isSecretTool(tool) || asked.length === 0) return undefined
  if (result === undefined) return { name: asked.join(', '), outcome: 'waiting' }
  const given: string[] = []
  const declined: string[] = []
  const whole: string[] = []
  let outcome: SecretOutcome | undefined
  for (const line of result.split('\n')) {
    const found = OPENINGS.find(([opening]) => line.trimStart().startsWith(opening))?.[1]
    if (found === undefined) continue
    const names = [...line.matchAll(/"([^"]+)"/g)].map((match) => match[1]!)
    if (found === 'given') given.push(...names.slice(0, 1))
    else if (found === 'declined') declined.push(...names.slice(0, 1))
    else whole.push(...names)
    outcome ??= found
  }
  if (outcome === undefined) return undefined
  if (given.length > 0 && declined.length > 0) return { name: given.join(', '), outcome: 'given', declined: declined.join(', ') }
  const names = outcome === 'given' ? given : outcome === 'declined' ? declined : whole
  return { name: (names.length > 0 ? names : asked).join(', '), outcome }
}
