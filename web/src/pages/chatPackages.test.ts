import { describe, expect, it } from 'vitest'
import type { PackageCell, PackagesView, PackageView } from '../../../src/state.js'
import { t } from '../i18n/index.js'
import { chatPackageGroups, chatSwitches, fittingRows, goneChoices, heldOrder, inOrder, ownCount, pickedChoice, renewedChoice, toggled, withChoice } from './chatPackages.js'

const pkg = (name: string, over: Partial<PackageView> = {}): PackageView => ({
  name,
  kind: name.includes('@') ? 'plugin' : 'mcp',
  installed: true,
  version: '1.0.0',
  latest: null,
  fetched: null,
  installing: false,
  error: null,
  note: null,
  default: false,
  settings: {},
  servers: [],
  unpinned: [],
  scripts: null,
  extras: false,
  removed: false,
  builtIn: false,
  ...over,
})

const cell = (choice: PackageCell['choice'], enabled: boolean): PackageCell => ({ choice, enabled, own: {}, problems: [] })

const view = (packages: PackageView[], cells: Record<string, PackageCell>): PackagesView => ({
  gateway: null,
  packages,
  projects: { 'p-1': { cells, problems: [], blocked: false, tracker: null } },
  keys: [],
  available: [],
  marketplace: null,
  imports: {},
})

const rows = (packagesView: PackagesView, own: Record<string, boolean>) => chatPackageGroups(packagesView, 'p-1', own).flatMap((group) => group.rows)

describe('chatPackageGroups', () => {
  const catalog = view(
    [pkg('lint@example', { default: true }), pkg('db'), pkg('review@example'), pkg('checkpoint@even-keel', { builtIn: true, default: true })],
    { 'lint@example': cell(null, true), db: cell('on', true), 'review@example': cell('off', false), 'checkpoint@even-keel': cell(null, true) },
  )

  it('says where each package of the set comes from: Even Keel, the project or the chat', () => {
    const found = rows(catalog, { 'review@example': true, db: false })
    expect(found.map(({ name, own, enabled, source }) => ({ name, own, enabled, source }))).toEqual([
      { name: 'checkpoint@even-keel', own: 'inherit', enabled: true, source: 'builtIn' },
      { name: 'lint@example', own: 'inherit', enabled: true, source: 'evenKeel' },
      { name: 'review@example', own: 'on', enabled: true, source: 'chat' },
      { name: 'db', own: 'off', enabled: false, source: 'chat' },
    ])
  })

  it('keeps what the level above gives next to the chat’s own value', () => {
    const found = rows(catalog, { db: false })
    expect(found.find((each) => each.name === 'db')?.above).toEqual({ enabled: true, source: 'project' })
  })

  it('never lets a chat turn the built-in package off', () => {
    expect(rows(catalog, { 'checkpoint@even-keel': false }).find((each) => each.name === 'checkpoint@even-keel')).toMatchObject({ own: 'inherit', enabled: true, source: 'builtIn' })
  })

  it('names a package by its short name', () => {
    expect(rows(catalog, {}).find((each) => each.name === 'lint@example')?.label).toBe('lint')
  })

  it('leaves out a package not installed yet, and a group with nothing else: a chat installs nothing (BTN-2223)', () => {
    const offered = pkg('secrets@even-keel', { offered: true, installed: false, version: null })
    const off = view([offered, pkg('db')], { 'secrets@even-keel': cell(null, false), db: cell(null, false) })
    expect(chatPackageGroups(off, 'p-1', {}).map((group) => group.rows.map((each) => each.name))).toEqual([['db']])
    expect(goneChoices(off, 'p-1', { 'secrets@even-keel': true })).toEqual([{ name: 'secrets@even-keel', on: true }])
  })
})

describe('the switches of an open chat (BTN-2320)', () => {
  const server = (name: string, over: Partial<PackageView> = {}) => pkg(name, { servers: [name.split('@')[0]!], ...over })
  const catalog = view(
    [
      server('tasks@even-keel'),
      server('db'),
      server('browser@even-keel'),
      pkg('review@example'),
      server('figma@example', { installed: false, version: null }),
      pkg('agent-bridge@even-keel', { builtIn: true }),
    ],
    {
      'tasks@even-keel': cell(null, true),
      db: cell('on', true),
      'browser@even-keel': cell(null, false),
      'review@example': cell('on', true),
      'figma@example': cell('on', true),
      'agent-bridge@even-keel': cell(null, true),
    },
  )
  const labels = (own: Record<string, boolean>) => chatSwitches(catalog, 'p-1', own).map((row) => row.label)

  it('are the installed packages with an MCP server and the built-in one, what is on first, each part by name', () => {
    expect(labels({})).toEqual(['agent-bridge', 'db', 'tasks', 'browser'])
    expect(labels({ db: false, 'browser@even-keel': true })).toEqual(['agent-bridge', 'browser', 'tasks', 'db'])
  })

  it('stay where they were as the list opened, a package added since at the end', () => {
    const order = heldOrder(chatSwitches(catalog, 'p-1', {})).filter((name) => name !== 'db')
    expect(inOrder(chatSwitches(catalog, 'p-1', { 'tasks@even-keel': false, 'browser@even-keel': true }), order).map((row) => row.label)).toEqual(['agent-bridge', 'tasks', 'browser', 'db'])
  })

  it('write a value of the chat only where it differs from the project', () => {
    const row = (own: Record<string, boolean>, label: string) => chatSwitches(catalog, 'p-1', own).find((each) => each.label === label)!
    expect(toggled({}, row({}, 'browser'))).toEqual({ 'browser@even-keel': true })
    expect(toggled({ lint: true }, row({}, 'db'))).toEqual({ lint: true, db: false })
    expect(toggled({ db: false }, row({ db: false }, 'db'))).toEqual({})
  })
})

describe('chatSwitches of the same name', () => {
  const lines = (names: string[], cells: Record<string, PackageCell> = {}) => {
    const found = view(
      names.map((name) => pkg(name, { servers: ['mcp'] })),
      { ...Object.fromEntries(names.map((name) => [name, cell(null, false)])), ...cells },
    )
    return chatSwitches({ ...found, marketplace: { name: 'even-keel', dir: '', known: true } }, 'p-1', {}).map((row) => [row.label, row.origin])
  }

  it('name their source as the catalog’s group does, in its order; a name met once has none', () => {
    const expected = [
      ['db', null],
      ['github', 'Even Keel'],
      ['github', 'acme'],
      ['github', 'zeta'],
      ['github', t.packages.group.mcp],
    ]
    expect(lines(['github', 'github@zeta', 'db@acme', 'github@acme', 'github@even-keel'])).toEqual(expected)
    expect(lines(['github@even-keel', 'github@acme', 'db@acme', 'github@zeta', 'github'])).toEqual(expected)
  })

  it('name it where one of them is on and stands apart too', () => {
    expect(lines(['github@acme', 'db', 'github@zeta'], { 'github@zeta': cell('on', true) })).toEqual([
      ['github', 'zeta'],
      ['db', null],
      ['github', 'acme'],
    ])
  })

  it('count only the packages of the list', () => {
    const found = view([pkg('github@acme', { servers: ['github'] }), pkg('github@zeta')], { 'github@acme': cell(null, true), 'github@zeta': cell(null, true) })
    expect(chatSwitches(found, 'p-1', {}).map((row) => row.origin)).toEqual([null])
  })
})

describe('fittingRows', () => {
  it('cuts the list at the middle of a row, at most ten and a half', () => {
    expect(fittingRows(2000, 36)).toBe(10.5)
    expect(fittingRows(36 * 7.4, 36)).toBe(6.5)
    expect(fittingRows(36 * 7.6, 36)).toBe(7.5)
    expect(fittingRows(10, 36)).toBe(1.5)
  })
})

describe('goneChoices', () => {
  it('lists the chat’s own values of packages out of the catalog, removed or not of the project', () => {
    const catalog = view([pkg('old@example', { removed: true }), pkg('lint@example'), pkg('other')], { 'old@example': cell(null, false), 'lint@example': cell(null, false) })
    expect(goneChoices(catalog, 'p-1', { 'old@example': true, 'lint@example': true, ghost: false, other: true })).toEqual([
      { name: 'ghost', on: false },
      { name: 'old@example', on: true },
      { name: 'other', on: true },
    ])
  })
})

describe('withChoice', () => {
  it('sets on and off and drops the name for "as above"', () => {
    expect(withChoice({}, 'db', 'on')).toEqual({ db: true })
    expect(withChoice({ db: true }, 'db', 'off')).toEqual({ db: false })
    expect(withChoice({ db: true, lint: false }, 'db', 'inherit')).toEqual({ lint: false })
  })
})

describe('ownCount', () => {
  it('counts the chat’s own values', () => {
    expect(ownCount({})).toBe(0)
    expect(ownCount({ db: true, lint: false })).toBe(2)
  })
})

describe('pickedChoice', () => {
  const pick = { machine: null, account: { key: 'work' }, model: '', effort: '' }

  it('is none while no account is picked', () => {
    expect(pickedChoice({ ...pick, account: undefined }, {})).toBeUndefined()
  })

  it('sends the CLI’s model and effort as null and leaves out the hub’s machine and no packages of its own', () => {
    expect(pickedChoice(pick, {})).toEqual({ account: 'work', model: null, effort: null })
  })

  it('carries the machine, the model, the effort and the chat’s own packages picked', () => {
    expect(pickedChoice({ machine: 'pc', account: { key: 'work' }, model: 'opus', effort: 'high' }, { db: true })).toEqual({
      account: 'work',
      model: 'opus',
      effort: 'high',
      machine: 'pc',
      packages: { db: true },
    })
  })
})

describe('renewedChoice (BTN-2051)', () => {
  const pick = { machine: null, account: { key: 'work' }, model: 'opus', effort: '' }

  it('is none while no account is picked', () => {
    expect(renewedChoice({ ...pick, account: undefined }, { db: true })).toBeUndefined()
  })

  it('sends the packages picked for the new chat', () => {
    expect(renewedChoice(pick, { db: false })).toEqual({ account: 'work', model: 'opus', effort: null, packages: { db: false } })
  })

  it('sends no own packages as an empty choice, so the server does not keep the old chat’s', () => {
    expect(renewedChoice(pick, {})).toEqual({ account: 'work', model: 'opus', effort: null, packages: {} })
  })
})
