import { existsSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { englishOf } from '../notice/notice.js'
import { forReview } from './agent.fixture.js'
import { OWNER } from './forge.fixture.js'
import { Harness, PROJECT_ID } from './service.fixture.js'
import { scaled } from '../../test/slow-runner.js'

/** The address of the bench's remote, as `service.fixture.ts` sets it up. */
const FORGE_URL = 'http://127.0.0.1:9/john/example.git'

describe('PR mode end to end: opening and closing', { timeout: scaled(60_000) }, () => {
  let run: Harness

  beforeEach(() => {
    run = new Harness()
    run.forge = true
    run.project.pullRequests = true
  })

  afterEach(async () => {
    await run.stop()
  })

  const chain = () => run.service.dispatcher.state.active.find((each) => each.project === PROJECT_ID)
  const calls = (kind: 'launch' | 'resume' | 'stop', task?: string) => run.agent.calls.filter((call) => call.kind === kind && (task === undefined || call.task === task))
  const worktree = (task: string) => join(run.repo, '.claude', 'worktrees', task.toLowerCase())
  const branches = (repo: string) => run.gitIn(repo, 'branch', '--format=%(refname:short)').split('\n').filter(Boolean)
  const cleanedUp = (task: string) => {
    const branch = `${task.toLowerCase()}/task`
    return !existsSync(worktree(task)) && !branches(run.repo).includes(branch) && !branches(run.remote).includes(branch)
  }

  it('opens the pull request on the mark and, once it is merged, moves the task to Done and removes the worktree and both branches', async () => {
    run.board.add('ABC-1')
    run.agent.script('ABC-1', forReview('one.txt'))
    await run.start()
    await run.startChain(PROJECT_ID)

    await run.until(() => run.pulls.of('ABC-1') !== undefined, 'the pull request of ABC-1 opened')
    const pull = run.pulls.of('ABC-1')!
    expect(pull).toMatchObject({ branch: 'abc-1/task', base: 'main', title: '[ABC-1] Work', body: 'What the task did.' })
    expect(branches(run.remote)).toContain('abc-1/task')
    expect(run.board.status('ABC-1')).not.toBe('Done')

    await run.pulls.merge(pull.number)
    await run.until(() => run.board.status('ABC-1') === 'Done' && cleanedUp('ABC-1'), 'ABC-1 done and cleaned up')
    expect(run.gitIn(run.remote, 'log', '-1', '--format=%s', 'main')).toBe(`Merge pull request #${pull.number}`)
  })

  it('skips the task of a pull request closed unmerged and removes its worktree and branches, the task left open', async () => {
    run.board.add('ABC-1')
    run.agent.script('ABC-1', forReview('one.txt'))
    await run.start()
    await run.startChain(PROJECT_ID)
    await run.until(() => run.pulls.of('ABC-1') !== undefined, 'the pull request of ABC-1 opened')

    run.pulls.close(run.pulls.of('ABC-1')!.number)
    await run.until(() => cleanedUp('ABC-1') && (run.service.dispatcher.state.skipped[PROJECT_ID] ?? []).includes('ABC-1'), 'ABC-1 cleaned up and skipped')
    expect(run.board.status('ABC-1')).toBe('Todo')
    expect(run.log.some((line) => line.includes('ABC-1') && line.includes('is closed unmerged with 0 remark(s), the task is skipped'))).toBe(true)
  })

  it('moves a task with nothing beyond main and a clean worktree to Done without a pull request', async () => {
    run.board.add('ABC-1')
    run.board.add('ABC-2', 'ABC-1')
    run.agent.script('ABC-1', forReview(null))
    run.agent.script('ABC-2', forReview('two.txt'))
    await run.start()
    await run.startChain(PROJECT_ID)

    await run.until(() => run.pulls.of('ABC-2') !== undefined, 'the pull request of ABC-2 opened')
    expect(run.board.status('ABC-1')).toBe('Done')
    expect(run.pulls.of('ABC-1')).toBeUndefined()
    expect(cleanedUp('ABC-1')).toBe(true)
  })

  it('pauses with review.notReady while the project has no remote and goes on by itself once one is added', async () => {
    run.board.add('ABC-1')
    run.agent.script('ABC-1', forReview('one.txt'))
    await run.start()
    // The first start made the Forgejo profile from the remote; the project comes back without it.
    await run.restart(() => void run.git('remote', 'remove', 'origin'))
    await run.startChain(PROJECT_ID)

    await run.until(() => chain()?.paused === true, 'the chain paused')
    expect(chain()).toMatchObject({ paused: true, error: { code: 'review.notReady', cause: { code: 'review.noRemote' } } })
    await run.pass(120_000)
    expect(calls('launch')).toEqual([])

    run.git('remote', 'add', 'origin', FORGE_URL)
    await run.until(() => run.pulls.of('ABC-1') !== undefined, 'the pull request of ABC-1 opened')
    expect(calls('launch').map((call) => call.task)).toEqual(['ABC-1'])
  })

  it('pauses with review.notOpened on a token without the right to open, and Resume opens it in the same session once access is fixed', async () => {
    run.board.add('ABC-1')
    run.agent.script('ABC-1', forReview('one.txt'))
    run.pulls.refuse = 403
    await run.start()
    await run.startChain(PROJECT_ID)

    await run.until(() => chain()?.paused === true, 'the chain paused on the refusal')
    expect(chain()).toMatchObject({ paused: true, error: { code: 'review.notOpened', params: { task: 'ABC-1' }, cause: { code: 'review.denied' } } })
    await run.pass(180_000)
    expect(run.pulls.creates).toBe(1)

    run.pulls.refuse = null
    await run.post('chain/resume', { project: PROJECT_ID })
    await run.until(() => run.pulls.of('ABC-1') !== undefined, 'the pull request of ABC-1 opened after Resume')
    expect(run.pulls.creates).toBe(2)
    expect(calls('launch', 'ABC-1')).toHaveLength(1)
    expect(calls('resume', 'ABC-1')).toEqual([])
  })

  it('refuses an external description through a junction and retries the corrected note after restart and Resume', async () => {
    run.board.add('ABC-1')
    const outside = join(run.dir, 'outside-note')
    mkdirSync(outside)
    writeFileSync(join(outside, 'pull.md'), 'Private title\n\nPrivate body')
    run.agent.script('ABC-1', async (context) => {
      await forReview('one.txt')(context)
      symlinkSync(outside, join(context.cwd, '.temp', 'note-link'), 'junction')
      return { pullRequest: '.temp/note-link/pull.md' }
    })
    await run.start()
    await run.startChain(PROJECT_ID)
    await run.until(() => chain()?.paused === true, 'the chain paused on the external note')
    expect(chain()).toMatchObject({ current: { task: 'ABC-1' }, error: { code: 'review.notOpened', cause: { code: 'review.noNote', params: { reason: 'outside' } } } })
    // The pause names what to do about the note, not access (BTN-1148).
    expect(englishOf(chain()!.error!)).not.toContain('fix access')
    expect(englishOf(chain()!.error!)).toContain('answer its session from the chat')
    expect(run.pulls.creates).toBe(0)

    await run.restart()
    await run.post('chain/resume', { project: PROJECT_ID })
    await run.until(() => chain()?.paused === true, 'the external note refused after restart')
    expect(chain()?.error).toMatchObject({ cause: { code: 'review.noNote', params: { reason: 'outside' } } })
    expect(run.pulls.creates).toBe(0)

    const link = join(worktree('ABC-1'), '.temp', 'note-link')
    rmSync(link)
    mkdirSync(link)
    writeFileSync(join(link, 'pull.md'), 'Safe title\n\nSafe body')
    await run.post('chain/resume', { project: PROJECT_ID })
    await run.until(() => run.pulls.of('ABC-1') !== undefined, 'the corrected description opened')
    expect(run.pulls.of('ABC-1')).toMatchObject({ title: 'Safe title', body: 'Safe body' })
    expect(calls('launch', 'ABC-1')).toHaveLength(1)
    expect(calls('resume', 'ABC-1')).toEqual([])
  })

  it('lets the task go as on Done once its pull request is merged while the chain waits on a refused push (BTN-715)', async () => {
    run.board.add('ABC-1')
    run.agent.script('ABC-1', forReview('one.txt'), forReview('one.txt', 'fixed\n', 'Fix review'))
    await run.start()
    await run.startChain(PROJECT_ID)
    await run.until(() => run.service.dispatcher.state.reviews[PROJECT_ID]?.some((pull) => pull.task === 'ABC-1') === true, 'the pull request of ABC-1 opened')
    const pull = run.pulls.of('ABC-1')!.number

    // The forge refuses the session's next push.
    const hook = join(run.remote, 'hooks', 'pre-receive')
    writeFileSync(hook, '#!/bin/sh\necho "push refused by the bench"\nexit 1\n', { mode: 0o755 })
    run.pulls.comment(pull, OWNER, 'Please fix it')
    await run.until(() => chain()?.error?.code === 'review.notOpened', 'the chain paused on the refused push')
    expect(chain()).toMatchObject({ paused: true, current: { task: 'ABC-1' }, error: { cause: { code: 'review.pushFailed' } } })

    rmSync(hook)
    await run.pulls.merge(pull)
    await run.until(() => run.board.status('ABC-1') === 'Done' && chain() === undefined && cleanedUp('ABC-1'), 'ABC-1 let go, done and cleaned up')
    expect(run.log.some((line) => line.includes('ABC-1') && line.includes('its pull request is merged'))).toBe(true)
  })

  it('tells the session to merge its branch moved on the forge when the push is refused as behind, and its next mark goes to the same pull request (BTN-716)', async () => {
    run.board.add('ABC-1')
    run.agent.script('ABC-1', forReview('one.txt'), forReview('one.txt', 'fixed\n', 'Fix review'), async (turn) => {
      await turn.git('pull', '--no-rebase', '--no-edit', 'origin', 'abc-1/task')
      return forReview(null)(turn)
    })
    await run.start()
    await run.startChain(PROJECT_ID)
    await run.until(() => run.pulls.of('ABC-1') !== undefined, 'the pull request of ABC-1 opened')
    const pull = run.pulls.of('ABC-1')!.number

    // The branch moves on the forge meanwhile, as when its conflict is resolved there.
    const tree = run.gitIn(run.remote, 'rev-parse', 'abc-1/task^{tree}')
    const identity = ['-c', 'user.name=John Doe', '-c', 'user.email=john@example.com']
    const forged = run.gitIn(run.remote, ...identity, 'commit-tree', tree, '-p', 'abc-1/task', '-m', 'Merge branch main into abc-1/task')
    run.gitIn(run.remote, 'update-ref', 'refs/heads/abc-1/task', forged)
    run.pulls.comment(pull, OWNER, 'Please fix it')

    await run.until(() => calls('resume', 'ABC-1').length === 2, 'the session told of the branch on the forge')
    expect(calls('resume', 'ABC-1')[1]?.prompt).toContain('git pull --no-rebase origin abc-1/task')
    await run.until(() => run.gitIn(run.remote, 'log', '--format=%s', 'abc-1/task').includes('[ABC-1] Fix review'), 'the merged branch pushed')
    expect(run.gitIn(run.remote, 'merge-base', forged, 'abc-1/task')).toBe(forged)
    expect(chain()?.paused ?? false).toBe(false)
    expect(run.pulls.creates).toBe(1)
    expect(run.service.dispatcher.state.reviews[PROJECT_ID]).toMatchObject([{ task: 'ABC-1', number: pull }])
  })
})
