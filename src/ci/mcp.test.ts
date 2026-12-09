import { describe, expect, it } from 'vitest'
import { fail } from '../notice/notice.js'
import type { TasksScope } from '../taskmcp/calls.js'
import { CiMcp, isCiUrl, type CiPlace } from './mcp.js'
import type { CiJob, CiRun, CiSource } from './model.js'

const run = (id: number, commit: string, status: CiRun['status'] = 'success'): CiRun => ({
  id, number: id, title: `commit ${id}`, workflow: 'CI', commit, status, event: 'push', createdAt: '2026-12-09T10:00:00Z', startedAt: null, stoppedAt: null, url: '',
})

interface Fake extends CiPlace {
  asked: string[]
}

function place(remote: string, kind: CiPlace['view']['kind'], extra: Partial<CiSource> = {}): Fake {
  const asked: string[] = []
  const api: CiSource = {
    runs: async (limit, branch) => {
      asked.push(`runs ${limit} ${branch ?? '-'}`)
      return [run(2, 'bbbbbbbbbbbb', 'failure'), run(1, 'aaaaaaaaaaaa')]
    },
    jobs: async (asked0) => {
      asked.push(`jobs ${asked0.id}`)
      const job: CiJob = { id: 7, name: 'test', status: 'failure', startedAt: null, stoppedAt: null, steps: [{ name: 'npm test', status: 'failure', startedAt: null, stoppedAt: null }] }
      return [job]
    },
    log: async (job) => {
      asked.push(`log ${job.id}`)
      return Array.from({ length: 100 }, (_, index) => `line ${index + 1}`).join('\n')
    },
    ...extra,
  }
  return {
    asked,
    view: { kind, remote, repository: 'john/app', url: `https://example.com/john/app/actions` },
    api,
    rerun: async (asked0) => void asked.push(`rerun ${asked0.id}`),
    dispatch: async (workflow, ref) => void asked.push(`dispatch ${workflow} ${ref}`),
  }
}

const rerunnable = { rerun: async () => {} }
const dispatchable = { dispatch: async () => {} }

function server(places: CiPlace[]) {
  return new CiMcp({ shown: () => places, branchOf: () => 'dev' }, '0.0.0-test')
}

const fix: TasksScope = { project: 'p1', task: 'ABC-FIX' }
const chat: TasksScope = { project: 'p1', task: null }
const task: TasksScope = { project: 'p1', task: 'ABC-12' }

async function names(mcp: CiMcp, scope: TasksScope): Promise<string[]> {
  const reply = (await mcp.handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, scope)) as { result: { tools: { name: string }[] } }
  return reply.result.tools.map((tool) => tool.name)
}

async function call(mcp: CiMcp, scope: TasksScope, name: string, args: Record<string, unknown> = {}): Promise<{ text: string; error: boolean }> {
  const reply = (await mcp.handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, scope)) as { result: { content: { text: string }[]; isError?: boolean } }
  return { text: reply.result.content[0]!.text, error: reply.result.isError === true }
}

describe('CiMcp (BTN-2043)', () => {
  it('knows its address', () => {
    expect(isCiUrl('http://127.0.0.1:4748/ci')).toBe(true)
    expect(isCiUrl('http://127.0.0.1:4748/memory')).toBe(false)
    expect(isCiUrl('https://example.com/ci')).toBe(false)
  })

  it('lists for a fix reading and a rerun, for a chat a start too, for a task nothing', async () => {
    const mcp = server([place('origin', 'github', { ...rerunnable, ...dispatchable })])
    expect(await names(mcp, fix)).toEqual(['ci_runs', 'ci_jobs', 'ci_log', 'ci_rerun'])
    expect(await names(mcp, chat)).toEqual(['ci_runs', 'ci_jobs', 'ci_log', 'ci_rerun', 'ci_dispatch'])
    expect(await names(mcp, task)).toEqual([])
    expect(await call(mcp, task, 'ci_runs')).toEqual({ text: 'there is no tool ci_runs', error: true })
  })

  it('leaves out what no CI of the project can do: Forgejo has no rerun', async () => {
    const mcp = server([place('origin', 'forgejo', dispatchable)])
    expect(await names(mcp, fix)).toEqual(['ci_runs', 'ci_jobs', 'ci_log'])
    expect(await names(mcp, chat)).toEqual(['ci_runs', 'ci_jobs', 'ci_log', 'ci_dispatch'])
  })

  it("reads the runs of the project's branch, of another branch, or of a commit on any", async () => {
    const one = place('origin', 'github')
    const mcp = server([one])
    const { text } = await call(mcp, fix, 'ci_runs')
    expect(text).toContain('GitHub Actions, remote origin (john/app), branch dev')
    expect(text).toContain('run 2 #2 CI: failure, push, bbbbbbbbbb')
    await call(mcp, fix, 'ci_runs', { branch: 'feature', limit: 3 })
    const byCommit = await call(mcp, fix, 'ci_runs', { commit: 'AAAAAAA' })
    expect(byCommit.text).toContain('run 1 #1')
    expect(byCommit.text).not.toContain('run 2 ')
    expect(one.asked).toEqual(['runs 10 dev', 'runs 3 feature', 'runs 50 -'])
  })

  it("gives a run's jobs and a job's log tail of the asked length", async () => {
    const one = place('origin', 'github')
    const mcp = server([one])
    expect((await call(mcp, fix, 'ci_jobs', { run: '2' })).text).toBe('job 7 test: failure, failed at "npm test"')
    const log = (await call(mcp, fix, 'ci_log', { job: 7, lines: 3 })).text
    expect(log).toBe('line 98\nline 99\nline 100')
    expect((await call(mcp, fix, 'ci_log', { job: 7 })).text.split('\n')).toHaveLength(60)
    expect(one.asked).toEqual(['jobs 2', 'log 7', 'log 7'])
  })

  it("reruns through the watch and starts a workflow on the project's branch by default", async () => {
    const one = place('origin', 'github', { ...rerunnable, ...dispatchable })
    const mcp = server([one])
    expect((await call(mcp, fix, 'ci_rerun', { run: 2 })).text).toBe('Rerunning the failed jobs of run 2.')
    expect((await call(mcp, fix, 'ci_dispatch', { workflow: 'ci.yml' })).error).toBe(true)
    await call(mcp, chat, 'ci_dispatch', { workflow: 'ci.yml' })
    await call(mcp, chat, 'ci_dispatch', { workflow: 'ci.yml', ref: 'release/v0.4' })
    expect(one.asked).toEqual(['rerun 2', 'dispatch ci.yml dev', 'dispatch ci.yml release/v0.4'])
  })

  it('asks for the remote when the project has several CIs, and picks the one that can', async () => {
    const github = place('origin', 'github', rerunnable)
    const forgejo = place('forgejo', 'forgejo')
    const mcp = server([github, forgejo])
    expect((await call(mcp, fix, 'ci_jobs', { run: 2 })).text).toBe('this project has several CIs: name one by remote: origin (GitHub Actions), forgejo (Forgejo)')
    await call(mcp, fix, 'ci_jobs', { run: 2, remote: 'forgejo' })
    await call(mcp, fix, 'ci_rerun', { run: 2 })
    expect(forgejo.asked).toEqual(['jobs 2'])
    expect(github.asked).toEqual(['rerun 2'])
    expect((await call(mcp, fix, 'ci_runs')).text.split('\n\n')).toHaveLength(2)
    expect((await call(mcp, fix, 'ci_runs', { remote: 'upstream' })).text).toContain('no CI of this project is on remote upstream')
  })

  it('says briefly that it sees no CI of a project with none shown, and gives a CI error as its notice', async () => {
    expect((await call(server([]), fix, 'ci_runs')).text).toMatch(/^Even Keel sees no CI of this project/)
    const failing = place('origin', 'github', { runs: async () => { throw fail('ci.http', { ci: 'GitHub Actions', status: 502 }) } })
    expect(await call(server([failing]), chat, 'ci_runs')).toEqual({ text: 'GitHub Actions: the API answered HTTP 502', error: true })
  })
})
