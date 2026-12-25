import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { installExample, keyedServer } from './keyed-server.fixture.js'
import { Harness, PROJECT_ID } from './service.fixture.js'
import { scaled } from '../../test/slow-runner.js'

describe('a project added through the wizard, by the hub and its own machine', { timeout: scaled(120_000) }, () => {
  let run: Harness
  let parent: string

  beforeEach(() => {
    run = new Harness()
    parent = mkdtempSync(join(tmpdir(), 'even-keel-add-'))
  })

  afterEach(async () => {
    await run.stop()
    rmSync(parent, { recursive: true, force: true })
  })

  it("gets the tasks package on before the own machine's brief names it (EKR-199)", async () => {
    await run.start()
    await run.post('project/add', {
      repo: join(parent, 'notes'), branch: '', key: 'NEW', name: 'New', tracker: 'builtin', trackerProject: '',
      profile: null, slot: 0, milestones: [], provider: null, git: false,
    })
    const added = () => Object.entries(run.service.configStore.current.keys).find(([, key]) => key === 'NEW')?.[0]
    await run.until(() => added() !== undefined, 'the project written')
    const project = added()!
    await run.until(() => run.service.packages.bringsServer(project, 'tasks') || run.log.some((line) => line.includes('not turned on')), 'the tasks package turned on or refused')
    expect(run.log.filter((line) => line.includes('not turned on'))).toEqual([])
    expect(run.service.packages.bringsServer(project, 'tasks')).toBe(true)
  })

  it.each([
    { key: 'the hub has the key', set: true, step: 'done' },
    { key: 'the hub lacks the key', set: false, step: 'failed' },
  ])('checks a package on by default whose server the hub runs by the keys of the hub: $key, the step is $step (BTN-2465)', async ({ set, step }) => {
    const { http, url } = await keyedServer('token-1')
    try {
      await run.start()
      if (set) await installExample(run, url)
      else {
        await run.post('packages/server', { name: 'example', server: { type: 'http', url, headers: { Authorization: 'Bearer ${EXAMPLE_TOKEN}' } }, project: PROJECT_ID })
        await run.until(() => run.service.packages.view().packages.some((each) => each.name === 'example' && each.installed), 'the keyed server installed on the hub')
      }
      await run.post('packages/default', { name: 'example', on: true })
      await run.post('project/add', {
        repo: join(parent, 'notes'), branch: '', key: 'NEW', name: 'New', tracker: 'builtin', trackerProject: '',
        profile: null, slot: 0, milestones: [], provider: null, git: false,
      })
      const job = () => run.service.getState().jobs?.find((each) => each.kind === 'project')
      await run.until(() => job() !== undefined && (job()!.done || job()!.failure !== null), 'the job over')
      expect(job()!.steps.find((each) => each.id === 'packages')?.state).toBe(step)
      expect(job()!.failure?.params).toEqual(set ? undefined : { packages: ['example'] })
    } finally {
      http.close()
    }
  })
})
