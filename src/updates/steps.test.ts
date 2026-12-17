import { describe, expect, it } from 'vitest'
import type { UpdateStep } from './model.js'
import { rollbackOf, runSteps, stepsOf, StepError } from './steps.js'

describe('stepsOf', () => {
  it('stops the service before the code moves, and waits for its answer last', () => {
    expect(stepsOf({ mode: 'update', install: 'ci' })).toEqual(['stop', 'fetch', 'checkout', 'install', 'build', 'start', 'answer'])
  })

  it('follows the hub building its commit before the stop, a changed lock building it again after the install', () => {
    expect(stepsOf({ mode: 'follow', install: null })).toEqual(['fetch', 'checkout', 'build', 'stop', 'install', 'build', 'start', 'answer'])
  })

  it('rolls a follow back with the service still up while it has not stopped', () => {
    expect(rollbackOf('follow', 'fetch', false, false)).toEqual([])
    expect(rollbackOf('follow', 'checkout', false, false)).toEqual(['restore', 'build'])
    expect(rollbackOf('follow', 'build', false, false)).toEqual(['restore', 'build'])
    const back = ['stop', 'restore', 'install', 'build', 'start', 'answer']
    for (const step of ['stop', 'install', 'build', 'start', 'answer'] as const) expect(rollbackOf('follow', step, false, true)).toEqual(back)
  })

  it('restarts the service as it is, a package too, and starts it again only if the stop failed', () => {
    const npm = { name: 'even-keel', prefix: '/usr/local' }
    expect(stepsOf({ mode: 'restart', install: null })).toEqual(['stop', 'start', 'answer'])
    expect(stepsOf({ mode: 'restart', install: null, package: npm })).toEqual(['stop', 'start', 'answer'])
    expect(rollbackOf('restart', 'stop')).toEqual(['start', 'answer'])
    expect(rollbackOf('restart', 'start', true)).toEqual([])
    expect(rollbackOf('restart', 'answer')).toEqual([])
  })

  it('reverts to a tag the checkout already has, without a fetch', () => {
    expect(stepsOf({ mode: 'revert', install: 'ci' })).toEqual(['stop', 'checkout', 'install', 'build', 'start', 'answer'])
  })

  it('rebuilds with the service stopped only while dependencies are installed', () => {
    expect(stepsOf({ mode: 'rebuild', install: 'install' })).toEqual(['settle', 'stop', 'install', 'build', 'start', 'answer'])
    expect(stepsOf({ mode: 'rebuild', install: null })).toEqual(['build', 'settle', 'stop', 'start', 'answer'])
  })

  it('installs a package of npm with the service stopped, with nothing to fetch or build', () => {
    const npm = { name: 'even-keel', prefix: '/usr/local' }
    expect(stepsOf({ mode: 'update', install: 'ci', package: npm })).toEqual(['stop', 'install', 'start', 'answer'])
    expect(stepsOf({ mode: 'revert', install: 'ci', package: npm })).toEqual(['stop', 'install', 'start', 'answer'])
  })
})

describe('rollbackOf', () => {
  it('only starts the service again while the code has not moved', () => {
    expect(rollbackOf('update', 'stop')).toEqual(['start', 'answer'])
    expect(rollbackOf('update', 'fetch')).toEqual(['start', 'answer'])
  })

  it('brings back the commit that ran before, with its dependencies and build', () => {
    const back = ['stop', 'restore', 'install', 'build', 'start', 'answer']
    for (const step of ['checkout', 'install', 'build', 'start', 'answer'] as const) expect(rollbackOf('update', step)).toEqual(back)
    expect(rollbackOf('revert', 'build')).toEqual(back)
  })

  it('brings back the version of a package that ran before', () => {
    expect(rollbackOf('update', 'stop', true)).toEqual(['start', 'answer'])
    expect(rollbackOf('update', 'install', true)).toEqual(['stop', 'restore', 'start', 'answer'])
    expect(rollbackOf('revert', 'answer', true)).toEqual(['stop', 'restore', 'start', 'answer'])
  })

  it('restores the running revision if the rebuilt service cannot start or answer', () => {
    expect(rollbackOf('rebuild', 'build')).toEqual(['start'])
    expect(rollbackOf('rebuild', 'install')).toEqual(['start'])
    const back = ['stop', 'restore', 'install', 'build', 'start', 'answer']
    expect(rollbackOf('rebuild', 'start')).toEqual(back)
    expect(rollbackOf('rebuild', 'answer')).toEqual(back)
  })
})

/** Steps that record their calls and fail where told. */
function stub(failing: Partial<Record<string, string>> = {}) {
  const calls: string[] = []
  const act = async (step: UpdateStep, rollback: boolean) => {
    const name = `${rollback ? 'back:' : ''}${step}`
    calls.push(name)
    const output = failing[name]
    if (output !== undefined) throw new StepError(output)
  }
  return { calls, act }
}

describe('runSteps', () => {
  const plan = { mode: 'update' as const, install: 'ci' as const }

  it('runs every step and rolls nothing back when all go through', async () => {
    const { calls, act } = stub()
    expect(await runSteps(plan, act)).toEqual({ failed: null, rollback: null })
    expect(calls).toEqual(stepsOf(plan))
  })

  for (const step of stepsOf(plan)) {
    it(`rolls back after a failed ${step}`, async () => {
      const { calls, act } = stub({ [step]: `${step} broke` })
      const outcome = await runSteps(plan, act)
      expect(outcome).toEqual({ failed: { step, output: `${step} broke` }, rollback: { failed: null } })
      const done = stepsOf(plan).slice(0, stepsOf(plan).indexOf(step) + 1)
      expect(calls).toEqual([...done, ...rollbackOf('update', step).map((name) => `back:${name}`)])
    })
  }

  it('tells a follow’s rollback whether the failure came before or after the stop', async () => {
    const follow = { mode: 'follow' as const, install: null }
    const before = stub({ build: 'tsc' })
    expect(await runSteps(follow, before.act)).toEqual({ failed: { step: 'build', output: 'tsc' }, rollback: { failed: null } })
    expect(before.calls).toEqual(['fetch', 'checkout', 'build', 'back:restore', 'back:build'])
    const fetch = stub({ fetch: 'offline' })
    expect(await runSteps(follow, fetch.act)).toEqual({ failed: { step: 'fetch', output: 'offline' }, rollback: null })
    const after = stub({ install: 'EPERM' })
    await runSteps(follow, after.act)
    expect(after.calls.slice(5)).toEqual(['back:stop', 'back:restore', 'back:install', 'back:build', 'back:start', 'back:answer'])
  })

  it('goes on past a failed stop of the rollback: the service may be down already', async () => {
    const { calls, act } = stub({ build: 'tsc', 'back:stop': 'not running' })
    expect(await runSteps(plan, act)).toEqual({ failed: { step: 'build', output: 'tsc' }, rollback: { failed: null } })
    expect(calls.at(-1)).toBe('back:answer')
  })

  it('stops the rollback at its first other failure and names it', async () => {
    const { calls, act } = stub({ answer: 'no answer in 120 s', 'back:install': 'EPERM' })
    expect(await runSteps(plan, act)).toEqual({
      failed: { step: 'answer', output: 'no answer in 120 s' },
      rollback: { failed: { step: 'install', output: 'EPERM' } },
    })
    expect(calls.at(-1)).toBe('back:install')
  })

  it('keeps the message of an error that is not a step’s', async () => {
    const act = async (step: UpdateStep) => {
      if (step === 'fetch') throw new Error('spawn git ENOENT')
    }
    expect((await runSteps(plan, act)).failed).toEqual({ step: 'fetch', output: 'spawn git ENOENT' })
  })

  it('records whether the restored hub answered', async () => {
    const { act } = stub({ answer: 'no answer', 'back:answer': 'still down' })
    expect(await runSteps({ mode: 'rebuild', install: null }, act)).toEqual({
      failed: { step: 'answer', output: 'no answer' }, rollback: { failed: { step: 'answer', output: 'still down' } },
    })
  })
})
