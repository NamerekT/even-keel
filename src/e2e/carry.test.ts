import { execFileSync } from 'node:child_process'
import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { commitAndMerge } from './agent.fixture.js'
import { CARRY, carryOf, FORWARD_REF, TICK } from './carry.fixture.js'
import { Harness, PROJECT_ID, RELEASE_BRANCH, RELEASE_ID } from './service.fixture.js'
import { scaled } from '../../test/slow-runner.js'

describe('a release project carried forward end to end', { timeout: scaled(90_000) }, () => {
  let run: Harness

  beforeEach(() => {
    run = new Harness()
    run.forge = true
    run.release = {}
  })

  afterEach(async () => {
    await run.stop()
  })

  const { view, launches, subjects, fixed, diverged, conflicting, clean } = carryOf(() => run)

  it('fast-forwards main to the release branch and pushes it', async () => {
    await run.start(fixed)

    await run.until(() => view()?.last !== undefined, 'the release branch carried')
    expect(view()).toMatchObject({ into: PROJECT_ID, behind: 0, hold: null, held: false, last: { commits: 1, push: null } })
    expect(run.git('rev-parse', 'main')).toBe(run.gitIn(run.releaseRepo, 'rev-parse', RELEASE_BRANCH))
    expect(subjects(run.remote)[0]).toBe('Release fix')

    // Its folder set to another repository in the project's settings: refused, there would be nothing to carry.
    const foreign = join(run.dir, 'foreign')
    execFileSync('git', ['init', '-q', '-b', RELEASE_BRANCH, foreign])
    const base = run.service.configStore.view().projects[RELEASE_ID]!
    const refused = await run.refused('project/settings', { project: RELEASE_ID, ...base, repo: foreign, base })
    expect(refused).toMatchObject({ code: 'config.mergeIntoForeign' })
    expect(run.service.configStore.current.projects[RELEASE_ID]).toBe(run.releaseRepo)
  })

  // EKR-221: a machine of the pool landed the release fix in the remote; the release project's folder never got it.
  it('carries a release fix that reached only the remote, the release folder staying behind', async () => {
    await run.start(() => {
      fixed()
      run.gitIn(run.releaseRepo, 'reset', '-q', '--hard', 'HEAD~1')
    })

    await run.until(() => view()?.last !== undefined, 'the release branch carried')
    expect(view()).toMatchObject({ behind: 0, held: false, last: { commits: 1, push: null } })
    expect(subjects(run.remote)[0]).toBe('Release fix')
    expect(subjects(run.releaseRepo, RELEASE_BRANCH)[0]).not.toBe('Release fix')
  })

  it('makes a merge commit when main has commits of its own and pushes it', async () => {
    await run.start(diverged)

    await run.until(() => view()?.last !== undefined, 'the release branch carried')
    expect(view()).toMatchObject({ behind: 0, held: false, last: { commits: 1, push: null } })
    const merge = `Merge branch '${RELEASE_BRANCH}' of REL into main`
    expect(subjects(run.repo)[0]).toBe(merge)
    expect(subjects(run.remote).slice(0, 3)).toEqual([merge, 'Main change', 'Release fix'])
  })

  it('holds a merge git refuses for want of an identity with its message until "Carry now"', async () => {
    await run.start(() => {
      diverged()
      // As the service's account with no git name and email: git guesses none and takes none from the environment.
      for (const name of ['GIT_AUTHOR_NAME', 'GIT_AUTHOR_EMAIL', 'GIT_COMMITTER_NAME', 'GIT_COMMITTER_EMAIL', 'EMAIL']) delete process.env[name]
      run.git('config', 'user.useConfigOnly', 'true')
      run.git('config', '--unset', 'user.email')
      run.git('config', '--unset', 'user.name')
    })

    await run.until(() => view()?.held === true, 'the carry held')
    expect(view()?.hold).toMatchObject({ code: 'forward.failed', params: { from: RELEASE_ID, into: PROJECT_ID } })
    expect(view()?.hold?.detail).toMatch(/email|identity/i)
    expect(clean(run.repo)).toBe(true)
    expect(subjects(run.repo)[0]).toBe('Main change')

    // A failure with no conflicted file asks for no session, and the identity set again does not lift the hold.
    run.git('config', 'user.email', 'john@example.com')
    run.git('config', 'user.name', 'John Doe')
    await run.pass(3 * TICK)
    expect(view()).toMatchObject({ held: true, behind: 1, hold: { code: 'forward.failed' } })
    expect(launches(CARRY)).toEqual([])

    await run.post('forward/carry', { project: RELEASE_ID })
    expect(view()).toMatchObject({ behind: 0, hold: null, held: false, last: { commits: 1, push: null } })
    expect(subjects(run.remote)[0]).toBe(`Merge branch '${RELEASE_BRANCH}' of REL into main`)
  })

  it('aborts a conflict, keeps main clean and holds the carry until it is merged by hand', async () => {
    await run.start(conflicting)

    await run.until(() => view()?.held === true, 'the conflict held')
    expect(view()?.hold).toMatchObject({ code: 'forward.conflict', params: { from: RELEASE_ID, into: PROJECT_ID, files: ['README.md'] } })
    // The lines of each side of the one conflicting line, counted before the abort (EKR-134).
    expect(view()?.conflict).toEqual([{ path: 'README.md', lines: 2 }])
    expect(clean(run.repo)).toBe(true)
    await run.pass(3 * TICK)
    expect(view()).toMatchObject({ held: true, behind: 1 })
    expect(launches(CARRY)).toEqual([])
    expect(subjects(run.repo)[0]).toBe('Main change')

    // The user resolves it in the main checkout; the next tick finds nothing behind.
    expect(() => run.git('merge', '--no-edit', FORWARD_REF)).toThrow()
    writeFileSync(join(run.repo, 'README.md'), '# Example (both)\n')
    run.git('add', 'README.md')
    run.git('commit', '-q', '--no-edit')
    await run.until(() => view()?.held === false, 'the hold lifted')
    expect(view()).toMatchObject({ behind: 0, hold: null })
    expect(view()?.last).toBeUndefined()
  })

  it('shows a refused push on the release project until every remote has the merge', async () => {
    const hook = join(run.remote, 'hooks', 'pre-receive')
    await run.start(() => {
      diverged()
      writeFileSync(hook, '#!/bin/sh\necho "push refused by the bench"\nexit 1\n', { mode: 0o755 })
    })

    await run.until(() => view()?.last !== undefined, 'the release branch carried')
    expect(view()).toMatchObject({ behind: 0, held: false, last: { commits: 1 } })
    expect(view()?.last?.push).not.toBeNull()
    expect(subjects(run.repo)[0]).toBe(`Merge branch '${RELEASE_BRANCH}' of REL into main`)
    expect(subjects(run.remote)[0]).toBe('Initial commit')
    await run.pass(2 * TICK)
    expect(view()?.last?.push).not.toBeNull()

    rmSync(hook)
    run.git('push', '-q', 'origin', 'main')
    await run.until(() => view()?.last?.push === null, 'the push warning lifted')
  })

  it('stays out of the checkout while a stopped chain’s task is still landing, "Carry now" too (EKR-277)', async () => {
    const gate = join(run.dir, 'gate.txt')
    const script = join(run.dir, 'check.js')
    writeFileSync(
      script,
      `const fs = require('fs')\nconst end = Date.now() + 60000\nconst wait = () => fs.existsSync(${JSON.stringify(gate)}) || Date.now() > end ? process.exit(0) : setTimeout(wait, 50)\nwait()\n`,
    )
    run.project.commands = { check: [[process.execPath, script].map((path) => `"${path.replaceAll('\\', '/')}"`).join(' ')] }
    run.board.add('ABC-1')
    // The remote's main moved meanwhile, so the landing merges it and checks the merge.
    run.agent.script('ABC-1', async (turn) => {
      const other = join(run.dir, 'other')
      run.gitIn(run.dir, 'clone', '-q', '-c', 'core.autocrlf=false', run.remote, other)
      writeFileSync(join(other, 'elsewhere.txt'), 'elsewhere\n')
      run.gitIn(other, 'add', 'elsewhere.txt')
      run.gitIn(other, '-c', 'user.name=John Doe', '-c', 'user.email=john@example.com', 'commit', '-q', '-m', 'Elsewhere')
      run.gitIn(other, 'push', '-q', 'origin', 'main')
      return commitAndMerge('one.txt')(turn)
    })
    await run.start()
    await run.startChain(PROJECT_ID)
    const underway = () => (run.service.dispatcher.landingFacts()[PROJECT_ID] ?? []).some((each) => each.underway === true)
    await run.until(underway, 'the landing of ABC-1 under way', { step: 5_000 })
    await run.post('chain/stopAfter', { project: PROJECT_ID, on: true })
    await run.until(() => run.service.dispatcher.state.active.length === 0, 'the chain stopped')

    fixed()
    // Called without moving the clock: a step waits up to 10 s of real time while the check's process runs.
    await run.service.forwards.tick()
    expect(view()).toMatchObject({ behind: 1, held: false, hold: { code: 'forward.busy' } })
    const now = run.service.forwards.carry(RELEASE_ID)
    await run.pass(1_000)
    expect(subjects(run.repo)).not.toContain('Release fix')

    writeFileSync(gate, 'go\n')
    await run.until(() => view()?.last !== undefined, 'the release branch carried once the landing is over')
    await now
    expect(view()).toMatchObject({ behind: 0, hold: null, held: false })
    expect(subjects(run.remote)).toEqual(expect.arrayContaining(['[ABC-1] Work', 'Elsewhere', 'Release fix']))
    expect(clean(run.repo)).toBe(true)
  })
})
