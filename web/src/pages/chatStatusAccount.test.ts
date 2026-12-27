import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AccountView } from '../../../src/account/model.js'
import type { SignInCard, SignInPhase } from '../../../src/sessions/signins.js'
import type { EvenKeelState, SessionView } from '../../../src/state.js'
import { withSignIn } from '../live/fakeSignIn.js'
import { fakeAccount, FAKE_LIMITS } from '../live/fakeAccounts.js'
import { session } from '../live/fakeSessions.js'
import { ChatStatus, useStatusFacts } from './ChatStatus.js'

const { live } = vi.hoisted(() => ({ live: { state: undefined as unknown, session: async () => null } }))
vi.mock('../live/context.js', () => ({ useLive: () => live }))
vi.mock('../layout/useNow.js', () => ({ useNow: () => new Date(), useSharedNow: () => new Date() }))

const SIGNED_OUT = { loggedIn: false, authMethod: 'none', email: null, orgName: null, subscriptionType: null }

/** The hub's accounts with its `global` folder signed out; `last` — the e-mail it was last signed in as. */
function signedOut(last: string | undefined): AccountView {
  const view = fakeAccount(null, false, FAKE_LIMITS)
  return {
    ...view,
    accounts: view.accounts.map((entry) => (entry.key !== 'global' ? entry : { ...entry, name: null, needsLogin: true, status: SIGNED_OUT, ...(last !== undefined && { lastEmail: last }) })),
  }
}

const view: SessionView = { ...session('ABC-5', 100_000, 'error'), account: null, folder: 'global' }

function card(phase: SignInPhase, machine?: string): SignInCard {
  return { sessionId: view.sessionId, phase, at: '2026-12-13T10:00:00.000Z', account: 'global', agent: 'claude', ...(machine !== undefined && { machine }) }
}

function Footer({ listed }: { listed: SessionView }) {
  const facts = useStatusFacts(listed.sessionId, null, listed)
  return createElement(ChatStatus, { facts, scale: null, edits: null, session: listed, starting: false, quiet: false })
}

const chip = (listed: SessionView = view) => /<span class="(account-tag[^"]*)"[^>]*><span class="account-tag__name">([^<]*)</.exec(renderToStaticMarkup(createElement(Footer, { listed })))?.slice(1)

const elsewhere = { machineNames: { hub: 'Example hub', desk: 'Example desktop' }, ownMachine: 'hub' }
const desk = { machine: 'desk', name: 'Example desktop', online: true, login: null, missing: [], accounts: [{ key: 'global', agent: 'claude', email: 'sam.roe@example.com', signedIn: false }] }

describe("the footer's account chip of a session whose folder is signed out (BTN-2116)", () => {
  beforeEach(() => {
    live.state = { account: signedOut('john.doe@example.com'), taskSessions: {} }
  })

  it.each(['out', 'waiting'] as const)('is red and named by the last e-mail while the card is %s', (phase) => {
    live.state = { ...(live.state as object), signIns: [card(phase)] }
    expect(chip()).toEqual(['account-tag account-tag--out', 'john.doe@example.com'])
  })

  it('names the folder itself when it was never signed in', () => {
    live.state = { account: signedOut(undefined), signIns: [card('out')], taskSessions: {} }
    expect(chip()).toEqual(['account-tag account-tag--out', '~/.claude'])
  })

  it("takes the card's folder from its own machine, not the hub's of the same key", () => {
    live.state = { ...(live.state as object), ...elsewhere, machineSignIns: [desk], signIns: [card('out', 'desk')] }
    expect(chip()).toEqual(['account-tag account-tag--out', 'sam.roe@example.com'])
  })

  it('stays, not red, with no refusal yet, its machine told by the run', () => {
    expect(chip()).toEqual(['account-tag', 'john.doe@example.com'])
    live.state = { ...(live.state as object), ...elsewhere, machineSignIns: [desk], taskSessions: { 'ABC-5': [{ sessionId: view.sessionId, machine: 'desk' }] } }
    expect(chip()).toEqual(['account-tag', 'sam.roe@example.com'])
  })

  it('is on the fake as live: its session tells no e-mail', () => {
    const base = { account: fakeAccount(null, false, FAKE_LIMITS), sessions: [session('ABC-5', 100_000, 'working')], taskSessions: {} } as unknown as EvenKeelState
    for (const phase of ['out', 'waiting'] as const) {
      const state = withSignIn(base, phase)
      live.state = state
      expect(state.sessions[0]!.account).toBeNull()
      expect(chip(state.sessions[0])?.[0]).toBe('account-tag account-tag--out')
    }
  })
})

describe("the footer's account chip of a session on a machine elsewhere, in a folder on a long token (BTN-2570)", () => {
  const folder = { key: 'token', agent: 'claude', email: null, signedIn: true, longToken: true as const }
  const state = (patch: object) => {
    const view = fakeAccount(null, false, FAKE_LIMITS)
    const accounts = view.accounts.map((entry) => (entry.key === 'global' ? { ...entry, name: 'Work' } : entry))
    return { ...elsewhere, account: { ...view, accounts }, taskSessions: {}, machineSignIns: [{ ...desk, accounts: [{ ...folder, ...patch }] }] }
  }
  const listed: SessionView = { ...view, folder: 'token' }

  function ChatFooter({ account }: { account: string }) {
    const facts = useStatusFacts(listed.sessionId, account, listed, 'desk')
    return createElement(ChatStatus, { facts, scale: null, edits: null, session: listed, starting: false, quiet: false })
  }

  const chat = () => renderToStaticMarkup(createElement(ChatFooter, { account: 'token' }))

  it.each([{ hubKeys: ['global'] }, { linked: 'global' }])("names a project chat's chip after the hub's account, the folder and the token in its tip (%o)", (known) => {
    live.state = state(known)
    const html = chat()
    expect(html).toContain('>Work</span>')
    expect(html).toContain('Account: token')
    expect(html).toContain('long token')
    expect(html).toMatch(/class="account-tag" style="/)
  })

  it('names a task session the same', () => {
    live.state = { ...state({ hubKeys: ['global'] }), taskSessions: { 'ABC-5': [{ sessionId: view.sessionId, machine: 'desk' }] } }
    expect(chip(listed)).toEqual(['account-tag', 'Work'])
  })

  it("is named by the agent, as the machine's page names it, while nothing is known of its account", () => {
    live.state = state({})
    expect(chat()).toContain('>Claude Code</span>')
  })
})
