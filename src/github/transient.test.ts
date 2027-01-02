import { describe, expect, it } from 'vitest'
import { TrackerRateLimited } from '../tracker/rate-limit.js'
import { connectGithub } from './source.js'

/** A connection whose calls after the sign-in GitHub answers with `answer`. */
function connected(answer: () => Response | Promise<Response>) {
  let signedIn = false
  const fetchImpl = async () => {
    if (signedIn) return answer()
    signedIn = true
    return new Response(JSON.stringify({ data: { viewer: { login: 'octocat' } } }))
  }
  return connectGithub({ token: 'x', projects: { P1: { key: 'ABC', value: 'octo-org/abc' } } }, 1_000, fetchImpl, () => {})
}

/** What the adapter then throws on a read. */
async function refusal(answer: () => Response | Promise<Response>): Promise<{ error: unknown; passing: boolean }> {
  const source = await connected(answer)
  const error = await source.editor!.revision('ABC-1').then(
    () => null,
    (failed: unknown) => failed,
  )
  return { error, passing: source.editor!.transient!(error) }
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) => () => new Response(JSON.stringify(body), { status, headers })

describe('githubTransient', () => {
  it.each([
    ['a server failure', json(502, { message: 'Server Error' })],
    ["GraphQL's internal failure", json(200, { errors: [{ message: 'Something went wrong while executing your query on 2026-11-21. Please include `X` when reporting this issue.' }] })],
    ['a timeout', () => Promise.reject(new DOMException('The operation was aborted due to timeout', 'TimeoutError'))],
    ['a network cut', () => Promise.reject(new TypeError('fetch failed'))],
    [
      'a body that broke off',
      () =>
        new Response(
          new ReadableStream({
            pull: (controller) => controller.error(new TypeError('terminated')),
          }),
        ),
    ],
    ['the rate limit', json(429, { message: 'slow down' })],
  ])('asks again after %s', async (_what, answer) => {
    expect((await refusal(answer)).passing).toBe(true)
  })

  it.each([
    ['a wrong token', json(401, { message: 'Bad credentials' })],
    ['no access', json(403, { message: 'Resource not accessible by personal access token' })],
    ['an archived repository', json(200, { errors: [{ message: 'Repository was archived so is read-only.' }] })],
    ['an issue that is not there', json(200, { data: { repository: { issue: null } } })],
    ['an answer that is no JSON', () => new Response('<html>')],
  ])('stops on %s', async (_what, answer) => {
    const { error, passing } = await refusal(answer)
    expect(error).toBeInstanceOf(Error)
    expect(error).not.toBeInstanceOf(TrackerRateLimited)
    expect(passing).toBe(false)
  })

  it('is what the import from GitHub asks again by', async () => {
    const source = await connected(() => new Response('{}', { status: 502 }))
    const importing = await source.importSource!('P1')
    const error = await importing.tasks().catch((failed: unknown) => failed)
    expect(importing.transient!(error)).toBe(true)
  })
})
