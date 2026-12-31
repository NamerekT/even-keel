// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { setLanguage, t } from '../i18n/index.js'
import { MachineFilterProvider } from '../layout/MachineFilter.js'
import { LiveProvider, useLive } from '../live/context.js'
import { createFakeSource } from '../live/fake.js'
import { SettingsPanel } from './SettingsPanel.js'
import { openTab, projectScope } from './settingsStore.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

let root: Root | undefined
afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.innerHTML = ''
})

function Panel() {
  const { state } = useLive()
  if (state === null) return null
  const project = state.projects[0]!
  return createElement(SettingsPanel, { project, form: state.config.projects[project]!, config: state.config, configError: null, tasks: [], onClose: () => {} })
}

const until = async (ready: () => boolean) => {
  for (let waited = 0; waited < 2000 && !ready(); waited += 50) await act(async () => new Promise((resolve) => setTimeout(resolve, 50)))
}

async function drawn(variant: string, tab: string | null, address = '/') {
  setLanguage('en')
  const source = createFakeSource(`?delay=0&machines=${variant}`)
  const host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  await act(async () => root!.render(createElement(MemoryRouter, { initialEntries: [address] }, createElement(LiveProvider, { source, children: createElement(MachineFilterProvider, null, createElement(Panel)) }))))
  const state = source.snapshot().state!
  const project = state.projects[0]!
  if (tab !== null) await act(async () => openTab(projectScope(project), tab))
  return { host, repo: state.config.projects[project]!.repo }
}

describe('the settings of a project the hub has no folder of (BTN-2466)', () => {
  it('names the main machine and its folder on the tab "Repository", the path on the hub only once asked for', async () => {
    const { host, repo } = await drawn('homeAway', 'repo')
    await until(() => host.querySelector('.ui-command') !== null)
    expect(host.querySelector('.settings__form .pool__link')!.textContent).toBe('Example laptop')
    expect(host.querySelector('.settings__form .ui-command__text')!.textContent).toContain('/home/example/projects/')
    const shown = () => [...host.querySelectorAll('input')].some((input) => input.value === repo)
    expect(shown()).toBe(false)
    const toggle = [...host.querySelectorAll('button')].find((button) => button.textContent!.includes(t.settings.repoAway.open))!
    await act(async () => toggle.click())
    expect(shown()).toBe(true)
  })

  it('shows no path in the hub\'s row and asks for the folder at its switch, leaving it off (BTN-2726)', async () => {
    const { host, repo } = await drawn('homeAway', 'machines')
    await until(() => host.querySelector('.pool__row') !== null)
    const own = [...host.querySelectorAll('.pool__row')].find((row) => row.textContent!.includes(t.pool.own))!
    expect(own.textContent).toContain(t.pool.noFolder('Example laptop'))
    expect(own.textContent).not.toContain(repo)
    const control = own.querySelector<HTMLElement>('[role="switch"]')!
    await act(async () => control.click())
    const open = () => document.querySelector<HTMLDialogElement>('dialog.connect-machine:not([data-window-leaving])')
    await until(() => open()?.querySelector('.git-server input') != null)
    expect(open()!.textContent).toContain(t.pool.source.noRemote('Example laptop'))
    expect(control.getAttribute('aria-checked')).toBe('false')
    await act(async () => open()!.querySelector<HTMLButtonElement>('.panel__close')!.click())
    expect(open()).toBeNull()
    expect(control.getAttribute('aria-checked')).toBe('false')
  })

  it('shows no path in the hub\'s own view of the settings', async () => {
    const { host, repo } = await drawn('homeAway', null, '/?machine=pc')
    await until(() => host.querySelector('.pool__folder, .pool__muted') !== null)
    expect(host.textContent).toContain(t.pool.noFolder('Example laptop'))
    expect(host.textContent).not.toContain(repo)
  })

  it('keeps the plain field of a project the hub has', async () => {
    const { host, repo } = await drawn('pooled', 'repo')
    // Nothing on the page tells the pool is read: long enough for the source without a delay.
    await act(async () => new Promise((resolve) => setTimeout(resolve, 100)))
    expect([...host.querySelectorAll('input')].some((input) => input.value === repo)).toBe(true)
    expect(host.textContent).not.toContain(t.settings.repoAway.open)
  })
})
