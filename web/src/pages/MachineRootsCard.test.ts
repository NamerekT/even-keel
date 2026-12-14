// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { t } from '../i18n/index.js'
import { rootItems } from './MachineRootsCard.js'
import { RootSelect } from './RootSelect.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

let mounted: Root | undefined
afterEach(async () => {
  await act(async () => mounted?.unmount())
  mounted = undefined
  document.body.innerHTML = ''
})

async function render(element: ReturnType<typeof createElement>): Promise<HTMLElement> {
  const host = document.createElement('div')
  document.body.append(host)
  mounted = createRoot(host)
  await act(async () => mounted!.render(element))
  return host
}

describe('the ⋯ of a folder of projects (BTN-2126)', () => {
  const text = t.machinePage.roots
  const actions = { label: (project: string) => project.toUpperCase(), makeMain: vi.fn(), remove: vi.fn() }
  const items = (root: Partial<Parameters<typeof rootItems>[0]>) => rootItems({ folder: '/srv/work', projects: [], holds: [], ...root }, actions)
  const problems = (root: Parameters<typeof items>[0]) => Object.fromEntries(items(root).map((item) => [item.label, 'problem' in item ? item.problem : undefined]))

  it('offers both on a folder that holds nothing', () => {
    expect(problems({})).toEqual({ [text.makeMain]: undefined, [text.remove]: undefined })
  })

  it('keeps the main folder until another is main, and does not offer to make it main again', () => {
    expect(problems({ main: true })).toEqual({ [text.remove]: text.removeMain })
  })

  it('names the projects that hold a folder, and not those that lie in another one too', () => {
    expect(problems({ projects: ['abc', 'xyz'], holds: ['xyz'] })).toEqual({ [text.makeMain]: undefined, [text.remove]: text.removeHolds('XYZ') })
    expect(problems({ projects: ['abc'] })[text.remove]).toBeUndefined()
  })

  it('does not make main a folder off its disk, but lets it be removed', () => {
    expect(problems({ missing: true })).toEqual({ [text.makeMain]: text.missingMain, [text.remove]: undefined })
  })
})

describe('the pick of a folder of projects before the name (BTN-2126)', () => {
  const select = (roots: { folder: string; missing?: true }[]) => render(createElement(RootSelect, { place: { root: '/srv/main', roots }, picked: undefined, onChange: vi.fn() }))

  it('is the folder in words while the machine has one on its disk', async () => {
    const host = await select([{ folder: '/srv/main' }, { folder: '/mnt/usb', missing: true }])
    expect(host.querySelector('.project-add__dir')?.textContent).toBe('/srv/main/')
    expect(host.querySelector('.project-add__root')).toBeNull()
  })

  it('is a select with the main one picked when there are several', async () => {
    const host = await select([{ folder: '/mnt/work' }, { folder: '/srv/main' }])
    expect(host.querySelector('.project-add__dir')).toBeNull()
    expect(host.querySelector('.project-add__root')?.textContent).toContain('/srv/main')
  })
})
