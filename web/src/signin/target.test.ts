import { describe, expect, it } from 'vitest'
import type { AccountEntry } from '../../../src/account/model.js'
import { fullSignInTarget, HUB_PLACE, ownsLogin, signInOf, withoutSignIn, withSignIn } from './target.js'

const search = (text: string) => new URLSearchParams(text)

describe('the address of the sign-in window', () => {
  it('is closed without the agent parameter, the add dialog of /tools not being it (BTN-629)', () => {
    expect(signInOf(search(''))).toBeNull()
    expect(signInOf(search('projects=A&add=huly%40even-keel'))).toBeNull()
  })

  it('opens over the page keeping its own parameters, and holds what the button told', () => {
    const open = withSignIn('?step=agent&projects=none', { on: 'machine-1', agent: 'claude', folder: 'ann', account: 'ann.lee@example.com', sign: 'token' })
    expect(open).toContain('step=agent&projects=none')
    expect(signInOf(search(open))).toEqual({ on: 'machine-1', agent: 'claude', folder: 'ann', account: 'ann.lee@example.com', sign: 'token' })
  })

  it('is open with nothing told: everything is asked', () => {
    expect(signInOf(search(withSignIn('', {})))).toEqual({})
  })

  it('drops what another target had, and closes back to the page', () => {
    const open = withSignIn('?step=agent', { on: HUB_PLACE, agent: 'codex', way: 'apiKey' })
    expect(signInOf(search(withSignIn(open, { on: HUB_PLACE, agent: 'claude' })))).toEqual({ on: HUB_PLACE, agent: 'claude' })
    expect(withoutSignIn(open)).toBe('?step=agent')
    expect(withoutSignIn(withSignIn('', { agent: 'codex' }))).toBe('')
  })

  it('takes no other word for the sign of a Claude subscription', () => {
    expect(signInOf(search('signAgent=claude&signBy=other'))).toEqual({ agent: 'claude' })
  })
})

describe('ownsLogin', () => {
  it('is the sign-in of its agent, place and folder, or of a new one', () => {
    const login = { agent: 'claude', target: null }
    expect(ownsLogin({ agent: 'claude' }, login)).toBe(true)
    expect(ownsLogin({ on: HUB_PLACE, agent: 'claude' }, login)).toBe(true)
    expect(ownsLogin({ agent: 'codex' }, login)).toBe(false)
    expect(ownsLogin({ on: 'machine-1', agent: 'claude' }, login)).toBe(false)
    expect(ownsLogin({ on: 'machine-1', agent: 'claude' }, login, 'machine-1')).toBe(true)
    expect(ownsLogin({ agent: 'claude', folder: 'ann' }, { agent: 'claude', target: 'ann' })).toBe(true)
    expect(ownsLogin({ agent: 'claude', folder: 'ann' }, { agent: 'claude', target: 'bob' })).toBe(false)
  })
})

describe('"Sign in fully" (BTN-1266)', () => {
  const folder = (key: string, patch: Partial<AccountEntry> = {}) =>
    ({ key, agent: 'claude', apiKey: false, status: null, lastEmail: 'john.doe@example.com', ...patch }) as AccountEntry

  it("signs in again in the hub's folder of the e-mail, else in a new one", () => {
    const accounts = [folder('token', { longToken: { until: null } }), folder('john')]
    expect(fullSignInTarget('JOHN.DOE@example.com', accounts)).toEqual({ on: HUB_PLACE, agent: 'claude', sign: 'full', folder: 'john', account: 'JOHN.DOE@example.com' })
    expect(fullSignInTarget(null, accounts)).toEqual({ on: HUB_PLACE, agent: 'claude', sign: 'full' })
    expect(fullSignInTarget('jane.roe@example.com', accounts)).toEqual({ on: HUB_PLACE, agent: 'claude', sign: 'full' })
  })
})
