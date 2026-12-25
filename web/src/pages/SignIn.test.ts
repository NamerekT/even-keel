// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { textsOf } from '../../../desktop/src/texts.js'
import type { EvenKeelApp } from '../desktop/bridge.js'
import { sharedEn } from '../i18n/shared-en.js'
import { sharedRu } from '../i18n/shared-ru.js'
import { signInEn } from '../i18n/sign-in-en.js'
import { signInRu } from '../i18n/sign-in-ru.js'
import { t } from '../i18n/index.js'
import type { Refusal } from './passkey.js'
import { SignIn } from './SignIn.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

const outcome = vi.hoisted(() => ({ refused: 'cancelled' as Refusal }))
vi.mock('./passkey.js', async (original) => ({
  ...(await original<typeof import('./passkey.js')>()),
  passkeysWork: () => true,
  signInWithPasskey: async () => outcome.refused,
  addPasskey: async () => outcome.refused,
}))

let root: Root
let host: HTMLElement
beforeEach(async () => {
  outcome.refused = 'cancelled'
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  const post = async <T,>() => ({}) as T
  await act(async () => root.render(createElement(SignIn, { keySet: true, passkeyHere: true, camera: false, post, entered: () => {} })))
})
afterEach(async () => {
  await act(async () => root.unmount())
  document.body.innerHTML = ''
  delete window.evenKeelApp
})

const inApp = () => {
  window.evenKeelApp = { can: [] } as unknown as EvenKeelApp
}
const press = (label: string) =>
  act(async () => [...host.querySelectorAll('button')].find((each) => each.textContent === label)!.click())
const shown = () => host.textContent ?? ''

describe('SignIn', () => {
  it('points to an invitation in the app when no passkey was picked, and says it once', async () => {
    inApp()
    await press(t.signIn.passkey)
    expect(shown()).toContain(t.signIn.cancelledInApp)
    expect(shown()).not.toContain(t.signIn.cancelled)
    expect(shown()).not.toContain(t.signIn.noKeyAsk)
    expect(shown().split(t.signIn.noKeyAskLink)).toHaveLength(2)
    expect(host.querySelector('.notice--error')).toBeNull()
  })

  it('keeps the short words in a browser', async () => {
    await press(t.signIn.passkey)
    expect(host.querySelector('.notice--error')?.textContent).toBe(t.signIn.cancelled)
    expect(shown()).not.toContain(t.signIn.cancelledInApp)
    expect(shown()).toContain(t.signIn.noKeyAsk)
  })

  it('keeps the refusal without a dialog in the app', async () => {
    inApp()
    outcome.refused = 'unsupported'
    await press(t.signIn.passkey)
    expect(host.querySelector('.notice--error')?.textContent).toBe(t.signIn.unsupported)
    expect(shown()).not.toContain(t.signIn.cancelledInApp)
  })

  it('keeps the short words in the app when a passkey is being added', async () => {
    inApp()
    const field = host.querySelector('input')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, 'owner-key')
      field.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await press(t.signIn.enter)
    await press(t.signIn.offerAdd)
    expect(host.querySelector('.notice--error')?.textContent).toBe(t.signIn.cancelled)
    expect(shown()).not.toContain(t.signIn.cancelledInApp)
  })

  it.each([
    ['en', signInEn, sharedEn],
    ['ru', signInRu, sharedRu],
  ] as const)('names the way by the labels of the page and of the app: %s', (language, words, shared) => {
    expect(words.cancelledInApp).toContain(shared.signIn)
    expect(words.cancelledInApp).toContain(words.invite)
    expect(words.cancelledInApp).toContain(textsOf(language).changeAddress)
  })
})
