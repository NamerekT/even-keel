import { describe, expect, it } from 'vitest'
import { BUILTIN } from '../../../src/builtin/model.js'
import type { Notice } from '../../../src/notice/notice.js'
import type { ProjectCheck } from '../../../src/state.js'
import { gapsOf, repoSpot } from './projectGaps.js'
import { EMPTY_FIELDS, type TrackerShape, type WizardFields } from './projectWizard.js'

const fields = (change: Partial<WizardFields>): WizardFields => ({ ...EMPTY_FIELDS, tracker: 'huly', target: 'D:/Projects/shop', ...change })

const passed: ProjectCheck = {
  repo: { root: 'D:/Projects/shop', current: 'main', suggested: null, branches: null, notice: null },
  entry: null,
  yields: [],
  tracker: { ok: true, missing: [], open: 3, openToAll: false, notice: null },
  trusted: true,
  platform: 'win32',
  user: 'svc',
  service: true,
}

const ready = fields({ profile: 'p-1', key: 'SHOP' })
const refusedRepo = (notice: Notice, more: Partial<ProjectCheck['repo']> = {}): ProjectCheck => ({ ...passed, repo: { ...passed.repo, notice, ...more } })
const taken: Notice = { code: 'wizard.repoTaken', params: { project: 'ABC' } }
const badBranch: Notice = { code: 'wizard.branchName', params: { value: 'a b' } }
const trackerDown = { ok: false, missing: [], open: null, openToAll: false, notice: null }

const spots = (entered: WizardFields, shape: TrackerShape, check: ProjectCheck | null, machine: { own: boolean } | null = null) =>
  gapsOf(entered, shape, check, machine).map((gap) => gap.spot)

describe('gapsOf', () => {
  it('lists every blank field in the order of the page, the folder on a machine inside the repository step', () => {
    const entered = fields({ target: '', place: 'slots', slots: '' })
    expect(spots(entered, 'place', null, { own: true })).toEqual(['target', 'machine', 'profile', 'key', 'slots'])
    expect(gapsOf(entered, 'place', null, { own: true }).every((gap) => gap.own)).toBe(true)
  })

  it("asks a chosen profile for the tracker's project, and the team on a tracker with teams", () => {
    expect(spots(fields({ profile: 'p-1' }), 'place', null)).toEqual(['project', 'key'])
    expect(spots(fields({ profile: 'p-1' }), 'alias', null)).toEqual(['project', 'key'])
    expect(spots(fields({ profile: 'p-1' }), 'within', null)).toEqual(['team', 'key'])
    expect(spots(fields({ profile: 'p-1' }), 'key', null)).toEqual(['project'])
    expect(spots(fields({ tracker: BUILTIN }), 'key', null)).toEqual(['project'])
  })

  it('leaves the disabled tracker project alone while no profile is chosen', () => {
    expect(spots(fields({}), 'key', null)).toEqual(['profile'])
  })

  it('puts the git server under the machines, in the repository step (BTN-2728)', () => {
    const entered = fields({ profile: 'p-1' })
    expect(gapsOf(entered, 'place', null, { own: true }, { own: true }).map((gap) => gap.spot)).toEqual(['machine', 'server', 'project', 'key'])
    expect(gapsOf(ready, 'key', passed, null, { own: false })).toEqual([{ spot: 'server', own: false }])
  })

  it('finds nothing once the fields are filled, whatever is still being checked', () => {
    expect(spots(ready, 'key', passed)).toEqual([])
    expect(spots(ready, 'key', null)).toEqual([])
    expect(spots(ready, 'key', { ...passed, tracker: null })).toEqual([])
  })

  it('names a pool size that is no whole number above zero instead of waiting for a check', () => {
    for (const slots of ['', ' ', '0', '1.5', '-2']) expect(spots({ ...ready, place: 'slots', slots }, 'key', null)).toEqual(['slots'])
    expect(spots({ ...ready, place: 'slots', slots: '3' }, 'key', null)).toEqual([])
    expect(spots({ ...ready, git: false, place: 'slots', slots: '' }, 'key', null)).toEqual([])
  })

  it('asks for the path behind "another folder"', () => {
    expect(spots({ ...ready, target: 'https://git.example.com/a/b.git', other: true }, 'key', null)).toEqual(['folder'])
    expect(spots({ ...ready, git: false, target: '', other: true }, 'key', null)).toEqual(['folder'])
  })

  it("points at the field the check refused, its words standing under it already", () => {
    expect(gapsOf(ready, 'key', refusedRepo(taken), null)).toEqual([{ spot: 'target', own: false }])
    expect(gapsOf(ready, 'key', refusedRepo(badBranch), null)).toEqual([{ spot: 'branch', own: false }])
    expect(gapsOf(ready, 'key', { ...passed, tracker: trackerDown }, null)).toEqual([{ spot: 'project', own: false }])
    expect(gapsOf(ready, 'key', passed, { own: false })).toEqual([{ spot: 'machine', own: false }])
  })

  it('puts an entry refusal at its field: the tracker before the key, the milestones last', () => {
    const entry = (code: 'wizard.keyTaken' | 'wizard.trackerShared' | 'wizard.entryFailed'): ProjectCheck => ({
      ...passed,
      tracker: null,
      entry: code === 'wizard.keyTaken' ? { code, params: { key: 'SHOP', project: 'ABC' } } : code === 'wizard.trackerShared' ? { code, params: { project: 'ABC' } } : { code, params: {} },
    })
    const entered = fields({ profile: 'p-1', key: 'SHOP', trackerProject: 'o/n' })
    expect(spots(entered, 'place', entry('wizard.keyTaken'))).toEqual(['key'])
    expect(spots(entered, 'place', entry('wizard.trackerShared'))).toEqual(['milestones'])
    expect(spots(entered, 'place', entry('wizard.entryFailed'))).toEqual(['project'])
    expect(spots(ready, 'key', entry('wizard.keyTaken'))).toEqual(['project'])
  })

  it('puts a refusing tracker above a blank key, which stands a step lower', () => {
    const entered = fields({ profile: 'p-1', trackerProject: 'o/n' })
    expect(spots(entered, 'place', { ...passed, tracker: trackerDown })).toEqual(['project', 'key'])
  })

  it('names one field once', () => {
    const entry: Notice = { code: 'wizard.entryFailed', params: {} }
    expect(spots(ready, 'key', { ...passed, entry, tracker: trackerDown })).toEqual(['project'])
  })
})

describe('repoSpot', () => {
  const address = fields({ target: 'https://git.example.com/a/b.git' })
  const clone = { read: { as: 'clone', host: 'git.example.com' }, place: { dir: 'D:/p', name: 'b', state: 'filled' } } as const

  it("is the one field for its own refusals, a clone's folder for what that folder is", () => {
    expect(repoSpot(fields({}), { notice: taken })).toBe('target')
    expect(repoSpot(address, { notice: { code: 'wizard.folderFilled', params: { path: 'D:/p/b' } }, ...clone })).toBe('folder')
    expect(repoSpot(address, { notice: taken, read: clone.read })).toBe('target')
  })

  it('is the branch field for a branch name git cannot take', () => {
    expect(repoSpot(fields({}), { notice: badBranch })).toBe('branch')
    expect(repoSpot(address, { notice: badBranch, ...clone })).toBe('branch')
  })

  it('is the folder where no other field is shown: a typed path, a project without git', () => {
    const relative: Notice = { code: 'wizard.relativePath', params: { path: 'x' } }
    const another = { ...address, other: true, repo: 'x' }
    expect(repoSpot(another, { notice: relative, read: clone.read })).toBe('folder')
    expect(repoSpot(fields({ git: false }), { notice: taken })).toBe('folder')
  })
})
