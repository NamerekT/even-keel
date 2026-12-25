import { describe, expect, it } from 'vitest'
import { dockerScreenOf } from './docker-screen.js'
import type { DockerView } from './docker.js'
import { textsOf } from './texts.js'

const texts = textsOf('en')
const screen = (view: DockerView) => dockerScreenOf(view, texts)
const acts = (view: DockerView) => screen(view).buttons.map(({ act }) => act)
const FOLDER = 'C:\\Users\\john\\even-keel-docker'
const options = (machines: number, ports = { page: 4747, machines: 4749 }): DockerView => ({ at: 'options', machines, folder: FOLDER, ports })

describe('dockerScreenOf', () => {
  it('offers the download only where there is no Docker, "Check again" always', () => {
    expect(acts({ at: 'docker', why: 'none' })).toEqual(['site', 'begin', 'back'])
    for (const why of ['stopped', 'denied', 'windows'] as const) expect(acts({ at: 'docker', why })).toEqual(['begin', 'back'])
  })

  it('counts machines only beside a hub with machines, up to the ends', () => {
    expect(screen(options(0)).form).toMatchObject({ choices: [{ on: true }, { on: false }], count: null, folder: { path: FOLDER } })
    expect(screen(options(1)).form).toMatchObject({ choices: [{ on: false }, { on: true }], count: { value: 1, less: false, more: true } })
    expect(screen(options(5)).form).toMatchObject({ count: { less: true, more: false } })
  })

  it('names another port only when the usual one is taken', () => {
    expect(screen(options(0)).form!.notes).toEqual([])
    expect(screen(options(0, { page: 4757, machines: 4759 })).form!.notes).toEqual([texts.docker.pagePort(4747, 4757), texts.docker.machinesPort(4749, 4759)])
  })

  it('starts what the folder has only when it is an Even Keel', () => {
    expect(acts({ at: 'existing', folder: FOLDER, hub: true })).toEqual(['existing', 'folder', 'back'])
    expect(acts({ at: 'existing', folder: FOLDER, hub: false })).toEqual(['folder', 'back'])
  })

  it('shows where the key is before the page is opened', () => {
    expect(screen({ at: 'done', url: 'http://localhost:4747', env: `${FOLDER}\\.env` })).toMatchObject({ path: `${FOLDER}\\.env`, buttons: [{ act: 'open' }, { act: 'file' }] })
    expect(acts({ at: 'done', url: 'http://localhost:4747', env: null })).toEqual(['open'])
  })

  it('marks the steps and offers to go on from the failed one', () => {
    const view: DockerView = { at: 'steps', steps: ['image', 'files', 'start'], now: 'files', failure: 'files', output: '' }
    expect(screen(view).steps.map(({ state }) => state)).toEqual(['done', 'failed', 'next'])
    expect(acts(view)).toEqual(['retry', 'back'])
  })

  it('speaks of a set-up only when something is downloaded', () => {
    const title = (steps: ('image' | 'files' | 'start')[]) => screen({ at: 'steps', steps, now: steps[0]!, failure: null, output: '' }).title
    expect(title(['image', 'files', 'start'])).toBe(texts.docker.title)
    expect(title(['start'])).toBe(texts.setup.opening)
  })
})
