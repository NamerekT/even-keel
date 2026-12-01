// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { EvenKeelState } from '../../../src/state.js'
import { t } from '../i18n/index.js'
import { GitInstall } from './SetupGit.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

const live = vi.hoisted(() => ({ command: vi.fn(async (_name: string, _body?: Record<string, unknown>) => {}) }))
vi.mock('../live/context.js', () => ({ useLive: () => ({ command: live.command, state: undefined }) }))

let root: Root
afterEach(async () => {
  await act(async () => root?.unmount())
  document.body.innerHTML = ''
  live.command.mockClear()
})

async function show(git: EvenKeelState['git']) {
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  const state = { git, platform: 'darwin' } as unknown as EvenKeelState
  await act(async () => root.render(createElement(GitInstall, { state })))
  return { host, rerender: () => act(async () => root.render(createElement(GitInstall, { state: { ...state } }))) }
}

describe('the Git step (BTN-1990)', () => {
  it('reads git again on entry, so a git removed since the service started is not shown as installed', async () => {
    const { host } = await show({ version: '2.39.5', name: 'John Doe', email: 'john@example.com' })
    expect(host.textContent).toContain(t.setup.git.installed('2.39.5'))
    expect(live.command).toHaveBeenCalledExactlyOnceWith('git/check')
  })

  it('reads it once per entry, not on every new state', async () => {
    const { rerender } = await show({ version: '2.39.5', name: null, email: null })
    await rerender()
    expect(live.command).toHaveBeenCalledOnce()
  })

  it('keeps a failed read off the step', async () => {
    live.command.mockRejectedValueOnce(new Error('offline'))
    const { host } = await show({ version: null, name: null, email: null })
    expect(host.querySelector('.notice--error')).toBeNull()
  })
})
