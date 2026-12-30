// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AccountLogin } from '../../../src/account/model.js'
import { LoginSteps } from './accountParts.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
vi.mock('../live/context.js', () => ({ useLive: () => ({ state: null }) }))

const login = (patch: Partial<AccountLogin> = {}): AccountLogin => ({
  agent: 'claude',
  target: null,
  startedAt: '2026-10-24T10:00:00.000Z',
  urls: ['https://claude.example.com/oauth'],
  deviceCode: null,
  output: '',
  error: null,
  codeSent: false,
  ...patch,
})

let root: Root
afterEach(async () => {
  await act(async () => root?.unmount())
  document.body.innerHTML = ''
})

async function render(send: (name: string) => Promise<boolean>, opened: boolean) {
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => root.render(createElement(LoginSteps, { login: login(), device: false, sending: false, send })))
  if (opened) await act(async () => host.querySelector<HTMLAnchorElement>('.login-rows__link')!.click())
  return host
}

const codeField = (host: HTMLElement) => host.querySelector<HTMLInputElement>('.login-rows__code input')!

async function typeCode(host: HTMLElement, code: string) {
  await act(async () => {
    const input = codeField(host)
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, code)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

async function sendCode(host: HTMLElement, code = 'abc#123') {
  await typeCode(host, code)
  await act(async () => host.querySelector<HTMLFormElement>('.login-rows__code')!.requestSubmit())
}

const marked = (host: HTMLElement) => [...host.querySelectorAll('.login-rows__row')].findIndex((row) => row.classList.contains('login-rows__row--on'))

describe('LoginSteps', () => {
  it.each([true, false])('keeps the code step marked after a sent code, before the state says so (link opened here: %s)', async (opened) => {
    const send = vi.fn(async () => true)
    const host = await render(send, opened)
    await sendCode(host)
    expect(send).toHaveBeenCalledWith('account/code', { code: 'abc#123' })
    expect(codeField(host).value).toBe('')
    expect(marked(host)).toBe(2)
  })

  const problem = (host: HTMLElement) => host.querySelector('.login-rows__code [role="alert"]')?.textContent ?? null

  it.each([
    ['abc123', 'Copy all of it'],
    ['http://localhost:5555/callback?code=abc', 'localhost address'],
  ])('keeps %o in the field and names what is wrong under it, then takes a whole code', async (pasted, words) => {
    const send = vi.fn(async () => true)
    const host = await render(send, true)
    await sendCode(host, pasted)
    expect(send).not.toHaveBeenCalled()
    expect(problem(host)).toContain(words)
    expect(codeField(host).value).toBe(pasted)
    await sendCode(host)
    expect(send).toHaveBeenCalledWith('account/code', { code: 'abc#123' })
    expect(problem(host)).toBeNull()
  })

  it('takes the problem away once the field is edited', async () => {
    const host = await render(vi.fn(async () => true), false)
    await sendCode(host, 'abc123')
    await typeCode(host, 'abc123#')
    expect(problem(host)).toBeNull()
  })

  it('leaves another agent\'s code to its CLI', async () => {
    const send = vi.fn(async () => true)
    const host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    await act(async () => root.render(createElement(LoginSteps, { login: login({ agent: 'copilot' }), device: false, sending: false, send })))
    await sendCode(host, 'abc123')
    expect(send).toHaveBeenCalledWith('account/code', { code: 'abc123' })
  })

  it('forgets the sent code when a new sign-in comes into the same rows', async () => {
    const send = vi.fn(async () => true)
    const host = await render(send, false)
    await sendCode(host)
    const next = login({ startedAt: '2026-10-24T10:05:00.000Z' })
    await act(async () => root.render(createElement(LoginSteps, { login: next, device: false, sending: false, send })))
    expect(marked(host)).toBe(0)
  })

  it('starts at the first step when a new sign-in comes after the link was opened', async () => {
    const send = vi.fn(async () => true)
    const host = await render(send, true)
    expect(marked(host)).toBe(1)
    const next = login({ startedAt: '2026-10-24T10:05:00.000Z' })
    await act(async () => root.render(createElement(LoginSteps, { login: next, device: false, sending: false, send })))
    expect(marked(host)).toBe(0)
  })

  it.each([
    [null, 'Sign in with the account you need'],
    [{ name: 'Work', email: 'john.doe@example.com' }, 'Sign in as john.doe@example.com'],
    [{ name: 'Work', email: null }, 'Sign in with the account “Work”'],
  ])('names whose account to sign in with: %o', async (who, label) => {
    const host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    await act(async () => root.render(createElement(LoginSteps, { login: login(), who, device: false, sending: false, send: async () => true })))
    expect(host.querySelectorAll('.login-rows__label')[1]!.textContent).toBe(label)
  })

  const CLI_OWN = 'http://localhost:54321/callback'
  const links = (host: HTMLElement) =>
    [...host.querySelectorAll('.login-rows__links > *')].map((each) => [each.tagName, each.textContent, each.hasAttribute('disabled')])

  async function mount(patch: Partial<AccountLogin>) {
    const host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    const show = (next: Partial<AccountLogin>) =>
      act(async () => root.render(createElement(LoginSteps, { login: login(next), device: false, sending: false, send: async () => true })))
    await show(patch)
    return { host, show }
  }

  it('holds the place of the other link, disabled, until the CLI prints it', async () => {
    const { host, show } = await mount({ localUrl: CLI_OWN, urls: [] })
    expect(links(host)).toEqual([['A', 'On this computer ↗', false], ['BUTTON', 'From another device ↗', true]])
    await show({ localUrl: CLI_OWN })
    expect(links(host)).toEqual([['A', 'On this computer ↗', false], ['A', 'From another device ↗', false]])
  })

  it('stops holding the place of a link the CLI never printed, and still takes a late one', async () => {
    vi.useFakeTimers()
    try {
      const { host, show } = await mount({ localUrl: CLI_OWN, urls: [] })
      await act(async () => vi.advanceTimersByTime(10_000))
      expect(links(host)).toHaveLength(2)
      await act(async () => vi.advanceTimersByTime(5_000))
      expect(links(host)).toEqual([['A', 'On this computer ↗', false]])
      await show({ localUrl: CLI_OWN })
      expect(links(host)).toHaveLength(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('falls back to the earlier step when the code was not taken', async () => {
    const host = await render(vi.fn(async () => false), true)
    await sendCode(host)
    expect(marked(host)).toBe(2)
    await act(async () => {
      const input = host.querySelector<HTMLInputElement>('.login-rows__code input')!
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(marked(host)).toBe(1)
  })
})
