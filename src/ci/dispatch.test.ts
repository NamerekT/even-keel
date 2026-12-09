import { describe, expect, it } from 'vitest'
import { noticeOf } from '../notice/notice.js'
import { forgejoSource } from './forgejo.js'
import { githubActionsSource } from './github.js'
import { gitlabSource } from './gitlab.js'

function recorder(status = 204) {
  const asked: { url: string; method: string | undefined; body: unknown }[] = []
  const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
    asked.push({ url: String(input), method: init?.method, body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined })
    return new Response(null, { status })
  }) as typeof fetch
  return { asked, fetchImpl }
}

describe('dispatch (BTN-2043)', () => {
  it('starts a GitHub workflow by its file on a ref', async () => {
    const { asked, fetchImpl } = recorder()
    await githubActionsSource({ owner: 'octo-org', repo: 'app', token: 'fake-token' }, 1_000, fetchImpl).dispatch!('ci.yml', 'dev')
    expect(asked).toEqual([{ url: 'https://api.github.com/repos/octo-org/app/actions/workflows/ci.yml/dispatches', method: 'POST', body: { ref: 'dev' } }])
  })

  it('starts a Forgejo workflow by its file on a ref', async () => {
    const { asked, fetchImpl } = recorder()
    await forgejoSource({ web: 'https://forge.example.com', owner: 'john', repo: 'app', token: 'fake-token' }, 1_000, fetchImpl).dispatch!('test.yml', 'main')
    expect(asked).toEqual([{ url: 'https://forge.example.com/api/v1/repos/john/app/actions/workflows/test.yml/dispatches', method: 'POST', body: { ref: 'main' } }])
  })

  it('starts a GitLab pipeline of the ref, the workflow aside', async () => {
    const { asked, fetchImpl } = recorder(201)
    await gitlabSource({ web: 'https://gitlab.example.com', owner: 'group', repo: 'app', token: 'fake-token' }, 1_000, fetchImpl).dispatch!('anything', 'main')
    expect(asked).toEqual([{ url: 'https://gitlab.example.com/api/v4/projects/group%2Fapp/pipeline', method: 'POST', body: { ref: 'main' } }])
  })

  it('tells a token without the right to start a workflow by its own code', async () => {
    const { fetchImpl } = recorder(403)
    const error = await githubActionsSource({ owner: 'octo-org', repo: 'app', token: 'fake-token' }, 1_000, fetchImpl).dispatch!('ci.yml', 'main').catch((error: unknown) => error)
    expect(noticeOf(error)).toMatchObject({ code: 'ci.dispatchDenied', params: { ci: 'GitHub Actions', status: 403 } })
  })
})
