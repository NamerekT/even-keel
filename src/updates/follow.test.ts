import { describe, expect, it } from 'vitest'
import type { VersionRefusal } from '../link/protocol.js'
import type { ServiceControl } from './control.js'
import { HubFollower, type FollowOptions } from './follow.js'
import type { Checkout, UpdateRecord } from './model.js'
import type { UpdatePlan } from './runner.js'

const HUB = 'c0ffee0000000000000000000000000000000000'
const OLD = 'beef000000000000000000000000000000000000'
const REFUSAL: VersionRefusal = { refused: 'version', api: 12, evenKeel: '0.4.0', commit: HUB }
const CONTROL: ServiceControl = { kind: 'systemd', name: 'even-keel.service', stop: ['systemctl', '--user', 'stop', 'even-keel.service'], start: ['systemctl', '--user', 'start', 'even-keel.service'] }
const CLEAN: Checkout = { commit: OLD, branch: 'dev', tags: [], dirty: false }

function follower(options: Partial<FollowOptions> = {}) {
  const plans: UpdatePlan[] = []
  const log: string[] = []
  const made = new HubFollower({
    root: '/srv/even-keel',
    home: '/srv/even-keel',
    stateDir: '/srv/even-keel/state',
    source: 'git',
    current: '0.4.0',
    control: async () => CONTROL,
    checkout: async () => CLEAN,
    record: () => null,
    launch: (plan) => void plans.push(plan),
    log: (line) => void log.push(line),
    ...options,
  })
  return { made, plans, log }
}

const failedAt = (tag: string): UpdateRecord => ({
  mode: 'follow',
  from: { version: '0.4.0', commit: OLD, branch: 'dev', tag: null, storage: null },
  to: { version: '0.4.0', tag },
  startedAt: '2026-11-17T10:00:00.000Z',
  finishedAt: '2026-11-17T10:02:00.000Z',
  failed: { step: 'build', output: 'tsc exited with code 2' },
  rollback: { failed: null },
  seen: false,
})

describe('HubFollower', () => {
  it('moves a clean checkout to the hub\'s commit, building for a machine and waiting for the hub\'s contact', async () => {
    const { made, plans } = follower()
    await made.refused(REFUSAL)
    expect(plans).toHaveLength(1)
    expect(plans[0]).toMatchObject({
      mode: 'follow',
      install: null,
      target: { version: '0.4.0', tag: HUB },
      from: { version: '0.4.0', commit: OLD, branch: 'dev' },
      service: { stop: CONTROL.stop, start: CONTROL.start },
      machine: { contact: expect.stringContaining('machine-link.json') },
    })
    expect(plans[0]?.package).toBeUndefined()
    expect(made.view()).toBeUndefined()
  })

  it('names the keep-warm route of the machine for its update process to ask ahead of the stop (BTN-1888)', async () => {
    const { made, plans } = follower({ warm: () => 'http://127.0.0.1:7357/api/updates/warm' })
    await made.refused(REFUSAL)
    expect(plans[0]?.machine).toEqual({ contact: expect.stringContaining('machine-link.json'), warm: 'http://127.0.0.1:7357/api/updates/warm' })
  })

  it('launches once, however many refusals come while the update runs', async () => {
    const { made, plans } = follower()
    await Promise.all([made.refused(REFUSAL), made.refused(REFUSAL)])
    await made.refused(REFUSAL)
    expect(plans).toHaveLength(1)
  })

  it('does not try a commit again that it failed at, and tries the hub\'s next one', async () => {
    const { made, plans, log } = follower({ record: () => failedAt(HUB) })
    await made.refused(REFUSAL)
    await made.refused(REFUSAL)
    expect(plans).toEqual([])
    expect(made.view()).toEqual({ to: HUB, stuck: 'failed' })
    expect(log.filter((line) => line.includes('failed'))).toHaveLength(1)

    const next = 'abc0000000000000000000000000000000000000'
    await made.refused({ ...REFUSAL, commit: next })
    expect(plans.map((plan) => plan.target?.tag)).toEqual([next])
  })

  it('leaves a checkout with changes in tracked files alone', async () => {
    const { made, plans } = follower({ checkout: async () => ({ ...CLEAN, dirty: true }) })
    await made.refused(REFUSAL)
    expect(plans).toEqual([])
    expect(made.view()).toEqual({ to: HUB, stuck: 'dirty' })
  })

  it('only tells what to install without a service manager or a commit to move to', async () => {
    const without = follower({ control: async () => null })
    await without.made.refused(REFUSAL)
    expect(without.plans).toEqual([])
    expect(without.made.view()).toEqual({ to: HUB, stuck: 'manual' })

    const npmHub = follower()
    await npmHub.made.refused({ refused: 'version', api: 12, evenKeel: '0.4.1' })
    expect(npmHub.plans).toEqual([])
    expect(npmHub.made.view()).toEqual({ to: '0.4.1', stuck: 'manual' })
  })

  it('installs the hub\'s version into the global prefix a package is in', async () => {
    const { made, plans } = follower({ source: 'npm', current: '0.4.0', root: '/usr/lib/node_modules/even-keel', home: '/home/example/.even-keel', platform: 'linux' })
    await made.refused({ refused: 'version', api: 12, evenKeel: '0.4.1' })
    expect(plans).toHaveLength(1)
    expect(plans[0]).toMatchObject({ mode: 'follow', package: { name: 'even-keel', prefix: '/usr' }, target: { version: '0.4.1', tag: 'v0.4.1' }, from: { version: '0.4.0' } })
  })

  it('tells to install by hand a package outside a global install, or when the hub runs the same version', async () => {
    const local = follower({ source: 'npm', root: '/home/example/app/node_modules/even-keel', platform: 'linux' })
    await local.made.refused({ refused: 'version', api: 12, evenKeel: '0.4.1' })
    expect(local.plans).toEqual([])
    expect(local.made.view()).toEqual({ to: '0.4.1', stuck: 'manual' })

    const same = follower({ source: 'npm', root: '/usr/lib/node_modules/even-keel', platform: 'linux' })
    await same.made.refused({ refused: 'version', api: 12, evenKeel: '0.4.0', commit: HUB })
    expect(same.plans).toEqual([])
    expect(same.made.view()).toEqual({ to: '0.4.0', stuck: 'manual' })
  })

  it('leaves a container to Docker, naming the hub\'s version as the image tag to put in .env', async () => {
    const boxed = follower({ source: 'npm', container: true, root: '/usr/local/lib/node_modules/even-keel', platform: 'linux' })
    await boxed.made.refused({ refused: 'version', api: 12, evenKeel: '0.4.1', commit: HUB })
    expect(boxed.plans).toEqual([])
    expect(boxed.made.view()).toEqual({ to: '0.4.1', stuck: 'manual' })
    expect(boxed.log.join('\n')).toMatch(/container.*EVEN_KEEL_IMAGE_TAG=0\.4\.1.*docker compose pull/)
  })

  it('names a launch that did not start as a failure', async () => {
    const { made } = follower({ launch: () => { throw new Error('dist/src/updates/run.js is missing: run npm run build') } })
    await made.refused(REFUSAL)
    expect(made.view()).toEqual({ to: HUB, stuck: 'failed' })
  })
})

describe('HubFollower.finish', () => {
  const at = (more: Partial<Checkout> = {}) => async () => ({ ...CLEAN, commit: HUB, ...more })

  it('builds the commit the checkout is on, which an ask alone takes for arrived (BTN-2439)', async () => {
    const { made, plans } = follower({ checkout: at() })
    expect(made.unfinished).toBe(false)
    await made.finish(HUB)
    expect(plans.map((plan) => [plan.mode, plan.target?.tag, plan.from])).toEqual([['follow', HUB, { version: '0.4.0', commit: HUB, branch: 'dev', tag: null, storage: null }]])
    expect(made.unfinished).toBe(true)
    // The hub sees the unfinished build and asks as well: one update is under way.
    expect(await made.asked({ evenKeel: '0.4.0', commit: HUB }, false)).toBeNull()
    expect(plans).toHaveLength(1)
  })

  it('leaves a build that failed there to the person, whose "Update" tries it again', async () => {
    const { made, plans } = follower({ checkout: at(), record: () => failedAt(HUB) })
    await made.finish(HUB)
    expect(plans).toEqual([])
    expect([made.unfinished, made.view()]).toEqual([true, { to: HUB, stuck: 'failed' }])
    expect(await made.asked({ evenKeel: '0.4.0', commit: HUB }, true)).toBeNull()
    expect(plans).toHaveLength(1)
  })

  it('leaves a checkout with changes alone and tells of it', async () => {
    const { made, plans } = follower({ checkout: at({ dirty: true }) })
    await made.finish(HUB)
    expect(plans).toEqual([])
    expect([made.unfinished, made.view()]).toEqual([true, { to: HUB, stuck: 'dirty' }])
  })

  it('only logs what to run where nothing starts the service, such as a developer\'s own run', async () => {
    const { made, plans, log } = follower({ checkout: at(), control: async () => null })
    await made.finish(HUB)
    expect(plans).toEqual([])
    expect([made.unfinished, made.view()]).toEqual([false, undefined])
    expect(log.join('\n')).toContain('npm run build:machine')
  })
})

describe('HubFollower.asked', () => {
  it('moves a checkout to the commit the hub of the same API asks for', async () => {
    const { made, plans } = follower()
    expect(await made.asked({ evenKeel: '0.4.0', commit: HUB }, false)).toBeNull()
    expect(plans.map((plan) => [plan.mode, plan.target?.tag])).toEqual([['follow', HUB]])
  })

  it('does nothing where it already runs the hub\'s build', async () => {
    const checkout = follower({ checkout: async () => ({ ...CLEAN, commit: HUB }) })
    expect(await checkout.made.asked({ evenKeel: '0.4.0', commit: HUB }, false)).toBeNull()
    expect(checkout.plans).toEqual([])
    expect(checkout.made.view()).toBeUndefined()

    const npm = follower({ source: 'npm', root: '/usr/lib/node_modules/even-keel', platform: 'linux' })
    expect(await npm.made.asked({ evenKeel: '0.4.0' }, false)).toBeNull()
    expect(npm.plans).toEqual([])
  })

  it('answers what keeps it where it is', async () => {
    const dirty = follower({ checkout: async () => ({ ...CLEAN, dirty: true }) })
    expect(await dirty.made.asked({ evenKeel: '0.4.0', commit: HUB }, false)).toEqual({ to: HUB, stuck: 'dirty' })

    const failed = follower({ record: () => failedAt(HUB) })
    expect(await failed.made.asked({ evenKeel: '0.4.0', commit: HUB }, false)).toEqual({ to: HUB, stuck: 'failed' })
    expect(failed.plans).toEqual([])
  })

  it('tries a target it failed at again when the person asks for it', async () => {
    const { made, plans } = follower({ record: () => failedAt(HUB) })
    expect(await made.asked({ evenKeel: '0.4.0', commit: HUB }, true)).toBeNull()
    expect(plans.map((plan) => plan.target?.tag)).toEqual([HUB])
  })

  it('installs the hub\'s version of a package of the same API', async () => {
    const { made, plans } = follower({ source: 'npm', root: '/usr/lib/node_modules/even-keel', platform: 'linux' })
    expect(await made.asked({ evenKeel: '0.4.1', commit: HUB }, false)).toBeNull()
    expect(plans[0]).toMatchObject({ package: { prefix: '/usr' }, target: { version: '0.4.1', tag: 'v0.4.1' } })
  })

  it('launches the update only once the commands under way on the machine are done (BTN-1925)', async () => {
    const steps: string[] = []
    let finish = (_all: boolean) => {}
    const { made, plans } = follower({
      quiet: () => {
        steps.push('quiet')
        return new Promise<boolean>((resolve) => (finish = resolve))
      },
      launch: (plan) => void plans.push(plan),
    })
    const answer = made.asked({ evenKeel: '0.4.0', commit: HUB }, false)
    await Promise.resolve()
    await new Promise((resolve) => setImmediate(resolve))
    expect(steps).toEqual(['quiet'])
    expect(plans).toEqual([])
    finish(true)
    expect(await answer).toBeNull()
    expect(plans).toHaveLength(1)
  })

  it('takes commands again when its update does not start, and does not quiet down for an update it does not make', async () => {
    const steps: string[] = []
    const quiet = async () => {
      steps.push('quiet')
      return true
    }
    const resume = () => void steps.push('resume')
    const broken = follower({ quiet, resume, launch: () => { throw new Error('dist/src/updates/run.js is missing') } })
    expect(await broken.made.asked({ evenKeel: '0.4.0', commit: HUB }, false)).toEqual({ to: HUB, stuck: 'failed' })
    expect(steps).toEqual(['quiet', 'resume'])

    steps.length = 0
    let late = (_error: Error) => {}
    const later = follower({ quiet, resume, launch: (_plan, onError) => void (late = onError) })
    expect(await later.made.asked({ evenKeel: '0.4.0', commit: HUB }, false)).toBeNull()
    late(new Error('spawn EACCES'))
    expect(steps).toEqual(['quiet', 'resume'])

    steps.length = 0
    const dirty = follower({ quiet, resume, checkout: async () => ({ ...CLEAN, dirty: true }) })
    await dirty.made.asked({ evenKeel: '0.4.0', commit: HUB }, false)
    expect(steps).toEqual([])
  })

  it('takes commands again when the update process ends and this one still runs: its build failed ahead of the stop (BTN-2439)', async () => {
    const steps: string[] = []
    let end = () => {}
    const { made, plans } = follower({
      quiet: async () => {
        steps.push('quiet')
        return true
      },
      resume: () => void steps.push('resume'),
      launch: (plan, _onError, onEnd) => {
        plans.push(plan)
        end = onEnd
      },
    })
    const hub = { evenKeel: '0.4.0', commit: HUB }
    expect(await made.asked(hub, false)).toBeNull()
    end()
    expect(steps).toEqual(['quiet', 'resume'])
    expect(made.view()).toEqual({ to: HUB, stuck: 'failed' })
    // Not tried again by itself, even when the process died without a record; the person's "Update" does.
    expect(await made.asked(hub, false)).toEqual({ to: HUB, stuck: 'failed' })
    expect(plans).toHaveLength(1)
    expect(await made.asked(hub, true)).toBeNull()
    expect(plans).toHaveLength(2)
  })

  it('takes one update per process, the refusal\'s and the hub\'s together', async () => {
    const { made, plans } = follower()
    await made.refused(REFUSAL)
    expect(await made.asked({ evenKeel: '0.4.0', commit: 'abc0000000000000000000000000000000000000' }, true)).toBeNull()
    expect(plans).toHaveLength(1)
  })
})
