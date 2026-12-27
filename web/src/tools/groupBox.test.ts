// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PackageView } from '../../../src/state.js'
import type { FoldedGroup } from './packageGroups.js'
import { GroupBox, rowId } from './PackagesParts.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

let root: Root
let host: HTMLDivElement

const pkg = (name: string, builtIn = false) => ({ name, kind: 'plugin', builtIn }) as PackageView
const group = (packages: string[], folded: string[]): FoldedGroup => ({
  kind: 'own',
  marketplace: 'even-keel',
  packages: packages.map((name) => pkg(name, name === 'bridge')),
  folded: folded.map((name) => pkg(name)),
})

function show(shown: FoldedGroup, open: string | null = null) {
  return act(async () =>
    root.render(
      createElement(GroupBox, {
        group: shown,
        scope: 'catalog',
        open,
        bare: shown.packages.every((each) => each.builtIn),
        column: 'Default',
        more: { label: (count: number) => `${count} more`, tip: 'why' },
        children: (each: PackageView) => createElement('li', { key: each.name, id: rowId('catalog', each.name), 'data-row': each.name }, createElement('button', { type: 'button' }, each.name)),
      }),
    ),
  )
}

const rows = () => [...host.querySelectorAll('[data-row]')].map((row) => row.getAttribute('data-row'))
const more = () => host.querySelector<HTMLButtonElement>('.packages__more')

beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  if (!('getAnimations' in HTMLElement.prototype)) Object.assign(HTMLElement.prototype, { getAnimations: () => [] })
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

describe('GroupBox (BTN-2263)', () => {
  it('shows the folded rows on a press, after the others, and moves the focus to the first of them', async () => {
    await show(group(['huly'], ['jira', 'linear']))
    expect(rows()).toEqual(['huly'])
    expect(more()!.textContent).toBe('2 more')
    expect(host.querySelector('.packages__group-count')!.textContent).toBe('3')

    await act(async () => more()!.click())
    expect(rows()).toEqual(['huly', 'jira', 'linear'])
    expect(more()).toBeNull()
    expect(document.activeElement!.textContent).toBe('jira')
  })

  it('unfolds where only built-in packages would stand, and stays so once one is installed', async () => {
    await show(group(['bridge'], ['jira', 'linear']))
    expect(rows()).toEqual(['bridge', 'jira', 'linear'])

    await show(group(['bridge', 'linear'], ['jira']))
    expect(rows()).toEqual(['bridge', 'linear', 'jira'])
  })

  it('unfolds for the open row that is folded, and does not fold it back when the row closes', async () => {
    await show(group(['huly'], ['jira', 'linear']), 'linear')
    expect(rows()).toEqual(['huly', 'jira', 'linear'])

    await show(group(['huly'], ['jira', 'linear']))
    expect(rows()).toEqual(['huly', 'jira', 'linear'])
  })
})
