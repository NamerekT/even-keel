import { existsSync, realpathSync } from 'node:fs'
import { join, sep } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { forReview } from './agent.fixture.js'
import { Elsewhere, type JoinOptions } from './elsewhere.fixture.js'
import { Harness, PROJECT_ID } from './service.fixture.js'
import { scaled } from '../../test/slow-runner.js'

interface PoolRow {
  id: string
  own: boolean
  enabled: boolean
}

/** PR mode of a task that runs on a machine elsewhere (BTN-1965). */
describe('PR mode on a machine elsewhere end to end', { timeout: scaled(180_000) }, () => {
  let run: Harness
  let elsewhere: Elsewhere

  beforeEach(() => {
    run = new Harness()
    run.forge = true
    run.project.pullRequests = true
    run.pulls.access.set('jane', 'write')
    elsewhere = new Elsewhere(run)
  })

  afterEach(async () => {
    await elsewhere.stop()
    await run.stop()
  })

  const calls = (kind: 'launch' | 'resume') => run.agent.calls.filter((call) => call.kind === kind && call.task === 'ABC-1')
  const inside = (cwd: string, root: string) => cwd.startsWith(root + sep) || cwd.startsWith(`${root}/`)
  // A command's own process.cwd() is the real path: macOS's temp folder /var/folders is /private/var/folders.
  const there = (cwd: string) => inside(cwd, elsewhere.checkout) || (existsSync(elsewhere.checkout) && inside(cwd, realpathSync(elsewhere.checkout)))

  it("pushes the task's branch on its machine, opens the pull request on the hub, brings the review there and cleans up there after the merge", async () => {
    const commands: string[] = []
    const join_: JoinOptions = {
      transport: (transport) => ({
        ...transport,
        open: (hello, sink) => transport.open(hello, { ...sink, frame: (frame) => {
          if (frame.kind === 'command') commands.push(frame.command.type)
          sink.frame(frame)
        } }),
      }),
    }
    run.board.add('ABC-1')
    run.agent.script('ABC-1', forReview('one.txt'), forReview('one.txt', 'renamed\n', 'Fix review'))
    await run.start(() => elsewhere.prepare())
    const machine = await elsewhere.join(join_)
    await run.post('machines/connect', { project: PROJECT_ID, machine, clone: true })
    let rows: PoolRow[] = []
    await run.until(() => {
      void run.answer<{ machines: PoolRow[] }>('machines/pool', { project: PROJECT_ID }).then((answer) => (rows = answer.machines))
      return rows.some((row) => row.id === machine && row.enabled)
    }, 'the machine connected', { step: 500 })
    await run.post('machines/enable', { project: PROJECT_ID, machine: rows.find((row) => row.own)!.id, enabled: false })
    await run.startChain(PROJECT_ID)

    await run.until(() => run.pulls.of('ABC-1') !== undefined, 'the pull request of ABC-1 opened', { limitMs: 10 * 60_000 })
    expect(calls('launch').map((call) => there(call.cwd))).toEqual([true])
    expect(commands).toContain('port.pushPull')
    const pull = run.pulls.of('ABC-1')!
    expect(pull).toMatchObject({ branch: 'abc-1/task', base: 'main', title: '[ABC-1] Work', body: 'What the task did.' })

    run.pulls.review(pull.number, 'jane', 'REQUEST_CHANGES', 'Please rename it')
    await run.until(() => calls('resume').length === 1, 'the review delivered on the machine', { limitMs: 10 * 60_000 })
    expect(calls('resume')[0]!.prompt).toContain('Please rename it')
    expect(there(calls('resume')[0]!.cwd)).toBe(true)
    await run.until(() => run.gitIn(run.remote, 'log', '-1', '--format=%s', 'abc-1/task') === '[ABC-1] Fix review', 'the fix pushed to the same pull request')
    expect(run.pulls.creates).toBe(1)

    await run.pulls.merge(pull.number)
    const worktree = join(elsewhere.checkout, '.claude', 'worktrees', 'abc-1')
    await run.until(() => run.board.status('ABC-1') === 'Done' && !existsSync(worktree), 'ABC-1 done and its worktree on the machine removed', { limitMs: 10 * 60_000 })
  })
})
