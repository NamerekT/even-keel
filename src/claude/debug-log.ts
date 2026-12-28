// What a `claude -p` turn prints under `ANTHROPIC_LOG=debug`: the API client logs each response with its headers onto
// stdout, beside the turn's JSON answer. It is the one place the CLI names the organization of a long token (BTN-2679).

/** A header's line of a logged response, quoted as the CLI on Bun or on Node prints it. */
const ORGANIZATION = /^\s*["']anthropic-organization-id["']: ["']([0-9a-f-]{36})["'],?\s*$/gim

/** The organization the responses named; `undefined` — none, or more than one. */
export function organizationIn(printed: string): string | undefined {
  const named = new Set([...printed.matchAll(ORGANIZATION)].map((match) => match[1]!.toLowerCase()))
  return named.size === 1 ? [...named][0] : undefined
}

/** The turn's JSON answer without the log, which holds the whole request; a log with no answer gives nothing. */
export function answerLine(printed: string): string {
  const answer = printed.split('\n').findLast((line) => line.startsWith('{"'))
  if (answer !== undefined) return answer.trim()
  return printed.includes('[log_') ? '' : printed.trim()
}
