import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Harness } from './service.fixture.js'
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
})
