import { httpTransient } from '../tracker/transient.js'

export class GithubHttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

/** GitHub's words for an internal failure of a GraphQL query, answered with HTTP 200 (BTN-2826). */
const INTERNAL = /Something went wrong while executing your query/i

/** A refusal of GitHub that passes by itself: an import reads again, a copy into it goes on after a pause. */
export function githubTransient(error: unknown): boolean {
  for (let each = error, depth = 0; each instanceof Error && depth < 10; each = each.cause, depth += 1) {
    if (INTERNAL.test(each.message)) return true
  }
  return httpTransient(error, (each) => (each instanceof GithubHttpError ? each.status : undefined))
}
