// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Notice } from '../../../src/notice/notice.js'
import { t } from '../i18n/index.js'
import { AddRefusal, WizardRefusal } from './WizardRefusal.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

const live = vi.hoisted(() => ({
  state: { git: { version: '2.47.1', name: 'John Doe', email: 'john@example.com' } },
  command: vi.fn(async (_name: string, _body?: Record<string, unknown>) => {}),
}))
vi.mock('../live/context.js', () => ({ useLive: () => live }))

const noIdentity: Notice = { code: 'git.noIdentity', params: {} }

let root: Root | undefined
let host: HTMLElement
afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.innerHTML = ''
  live.command.mockClear()
})

async function render(element: ReturnType<typeof createElement>) {
  if (root === undefined) {
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
  }
  await act(async () => root!.render(createElement(MemoryRouter, null, element)))
}

const buttons = () => [...host.querySelectorAll('button')].map((button) => button.textContent)

describe('a refusal under the project wizard (BTN-1861)', () => {
  it('gives Set them under a refusal of Add for git without a name and e-mail, and checks the fields again once they are saved', async () => {
    const onRecheck = vi.fn()
    await render(createElement(AddRefusal, { notice: noIdentity, onRecheck }))
    expect(host.textContent).toContain(t.fix.identity)
    onRecheck.mockClear()
    await act(async () => [...host.querySelectorAll('button')].find((button) => button.textContent === t.fix.identity)!.click())
    const dialog = document.querySelector('dialog')!
    await act(async () => dialog.querySelector<HTMLButtonElement>('button[type="submit"]')!.click())
    expect(live.command).toHaveBeenCalledWith('git/identity', { name: 'John Doe', email: 'john@example.com' })
    expect(onRecheck).toHaveBeenCalledOnce()
    expect(host.textContent).toBe('')
    await render(createElement(AddRefusal, { notice: { ...noIdentity }, onRecheck }))
    expect(host.textContent).toContain(t.fix.identity)
  })

  it('checks the fields again on each refusal of Add, not on each render', async () => {
    const onRecheck = vi.fn()
    await render(createElement(AddRefusal, { notice: null, onRecheck }))
    expect(onRecheck).not.toHaveBeenCalled()
    expect(host.textContent).toBe('')
    await render(createElement(AddRefusal, { notice: noIdentity, onRecheck }))
    await render(createElement(AddRefusal, { notice: noIdentity, onRecheck }))
    expect(onRecheck).toHaveBeenCalledOnce()
    await render(createElement(AddRefusal, { notice: { ...noIdentity }, onRecheck }))
    expect(onRecheck).toHaveBeenCalledTimes(2)
  })

  it('shows a refusal without a fix as its text alone', async () => {
    await render(createElement(WizardRefusal, { notice: { code: 'wizard.branchName', params: { value: 'a..b' } }, onFixed: () => {} }))
    expect(host.querySelector('.notice--error')).not.toBeNull()
    expect(buttons()).toEqual([])
  })
})
