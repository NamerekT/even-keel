import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { loginBlockNotice, type AccountEntry, type AccountView } from '../../../src/account/model.js'
import { say, t } from '../i18n/index.js'
import { fakeAccount, FAKE_LIMITS } from '../live/fakeAccounts.js'
import { accountAnchor, accountOfAnchor, AccountProblem, AccountProblems, problemTone } from './accountProblems.js'
import { MachineEndBand } from './MachineEndBand.js'
import type { MachineRows } from './machineRows.js'

vi.mock('../signin/open.js', () => ({ useOpenSignIn: () => () => {}, useFreshAccounts: () => [] }))
vi.mock('../live/context.js', () => ({ useLive: () => ({ state: null, command: vi.fn() }) }))
beforeAll(() => vi.stubGlobal('localStorage', { getItem: () => null }))

const NOW = new Date()
const send = async () => true

function view(mode: string): AccountView {
  return fakeAccount(mode, false, FAKE_LIMITS)
}

function summary(account: AccountView, page = false): string {
  const band = createElement(AccountProblems, { view: account, now: NOW, page })
  return renderToStaticMarkup(page ? createElement(MemoryRouter, null, band) : band)
}

function patch(account: AccountView, key: string, change: Partial<AccountEntry>): AccountView {
  return { ...account, accounts: account.accounts.map((entry) => (entry.key === key ? { ...entry, ...change } : entry)) }
}

describe('problemTone', () => {
  it('calls a sign-in the account needs an error', () => {
    const account = view('expired')
    expect(problemTone(account.accounts.find((entry) => entry.needsLogin)!, account, NOW)).toBe('error')
  })

  it('calls a folder being removed and a sign-in ending within a day warnings', () => {
    const removing = view('removing')
    expect(problemTone(removing.accounts.find((entry) => entry.removing)!, removing, NOW)).toBe('warn')
    const ending = patch(view('expired'), 'global', { needsLogin: false, loginExpiresAt: new Date(NOW.getTime() + 3_600_000).toISOString() })
    expect(problemTone(ending.accounts.find((entry) => entry.key === 'global')!, ending, NOW)).toBe('warn')
  })

  it('warns of a sign-in a day before the early end of its window, not before; only needsLogin makes it an error', () => {
    const at = (hours: number) => {
      const account = patch(view('expired'), 'global', { needsLogin: false, loginExpiresAt: new Date(NOW.getTime() + hours * 3_600_000).toISOString() })
      return problemTone(account.accounts.find((entry) => entry.key === 'global')!, account, NOW)
    }
    expect(at(4 * 24 + 1)).toBeNull()
    expect(at(4 * 24 - 1)).toBe('warn')
    expect(at(2 * 24)).toBe('warn')
    expect(at(-1)).toBe('warn')
  })

  it('finds nothing in an account that works', () => {
    const account = view('cli')
    expect(account.accounts.map((entry) => problemTone(entry, account, NOW))).toEqual(account.accounts.map(() => null))
  })
})

describe('AccountProblems', () => {
  it('is absent while no account has a problem', () => {
    const html = summary(view('cli'))
    expect(html).not.toContain('ui-band')
    expect(html.replace(/<[^>]*>/g, '')).toBe('')
  })

  it('names the one account with problems in a red band, without saying what is wrong', () => {
    const html = summary(view('expired'))
    expect(html).toContain('ui-band--error')
    expect(html).toMatch(/Account .*has problems/)
    expect(html).not.toContain('Sign in')
  })

  it('is yellow while every problem is a warning', () => {
    expect(summary(view('removing'))).toContain('ui-band--warn')
  })

  it('lists several accounts in one band, red when one of them has an error', () => {
    const account = patch(view('removing'), 'global', { needsLogin: true })
    const html = summary(account)
    expect(html.match(/ui-band--/g)).toHaveLength(1)
    expect(html).toContain('ui-band--error')
    expect(html).toContain('Accounts with problems')
  })

  it('names the agent only where an account of another agent has the same name', () => {
    const base = view('codex')
    const [first, second] = [base.accounts.find((entry) => entry.agent === 'claude')!, base.accounts.find((entry) => entry.agent === 'codex')!]
    const twins = patch(patch(base, first.key, { name: 'Work', needsLogin: true }), second.key, { name: 'Work', needsLogin: true })
    expect(summary(twins)).toContain('Codex › Work')
    const single = patch(base, first.key, { name: 'Work', needsLogin: true })
    expect(summary(single)).not.toContain('›')
  })

  it('writes each account\'s folder after its name, the shared one as the person knows it (BTN-2588)', () => {
    const account = patch(patch(view('removing'), 'global', { name: 'Home', needsLogin: true }), 'jane.roe', { name: 'jane.roe', needsLogin: true })
    const text = summary(account).replace(/<[^>]*>/g, '')
    expect(text).toContain('Home (~/.claude)')
    expect(text).toContain('jane.roe (jane.roe)')
  })

  it('links each name to its row: an anchor on the page, a button in the drawer', () => {
    const account = view('expired')
    const key = account.accounts.find((entry) => entry.needsLogin)!.key
    expect(summary(account, true)).toContain(`href="/#${accountAnchor(key)}"`)
    expect(summary(account)).toContain('<button')
  })
})

describe('the last week of a sign-in (BTN-2622)', () => {
  /** The account whose sign-in's window starts in `days` and an hour: the window is three days before its late end. */
  function ending(days: number): { account: AccountView; entry: AccountEntry } {
    const loginExpiresAt = new Date(NOW.getTime() + (days + 3) * 86_400_000 + 3_600_000).toISOString()
    const account = patch(view('expired'), 'global', { needsLogin: false, loginExpiresAt })
    return { account, entry: account.accounts.find((each) => each.key === 'global')! }
  }
  const hubRow = (days: number) => {
    const { account, entry } = ending(days)
    return renderToStaticMarkup(createElement(AccountProblem, { entry, view: account, now: NOW, send, sending: false }))
  }
  const machineRow = (days: number) => {
    const { account, entry } = ending(days)
    const machine = { card: { id: 'machine-1', name: 'Example laptop' }, folders: new Map([[entry.key, 'global']]), online: true, busy: false }
    return renderToStaticMarkup(createElement(MachineEndBand, { entry, view: account, machine: machine as unknown as MachineRows, now: NOW }))
  }

  it.each([['the hub', hubRow], ['a machine', machineRow]])('shows the time left and "Renew" on %s\'s row, with no warning yet', (_, row) => {
    for (const days of [1, 5, 6]) {
      const html = row(days)
      expect(html).toContain('ui-band--note')
      expect(html).toContain(t.account.expiry(t.account.days(days)))
      expect(html).toContain(`aria-label="${t.account.renewFull}"`)
    }
    expect(row(7)).not.toContain('ui-band')
  })

  it('leaves the account without a problem until a day before the end', () => {
    const { account, entry } = ending(5)
    expect(problemTone(entry, account, NOW)).toBeNull()
    expect(summary(account)).not.toContain('ui-band')
    expect(hubRow(0)).toContain('ui-band--warn')
  })
})

describe("a machine's row of an expired OpenCode Go key (BTN-2626)", () => {
  const row = (change: Partial<AccountEntry> = {}) => {
    const account = view('go')
    const entry = { ...account.accounts.find((each) => each.key === 'go-expired')!, ...change }
    const machine = { card: { id: 'machine-1', name: 'Example laptop' }, folders: new Map([[entry.key, 'go']]), online: true, busy: false }
    return renderToStaticMarkup(createElement(MachineEndBand, { entry, view: account, machine: machine as unknown as MachineRows, now: NOW }))
  }

  it("says so in red with \"Replace key\", as the hub's row does", () => {
    const html = row()
    expect(html).toContain('ui-band--error')
    expect(html).toContain('OpenCode Go key expired')
    expect(html).toContain(`>${t.account.replaceKey.key}</button>`)
    expect(html).not.toContain(t.account.login)
  })

  it('has no button where the key is not replaced from Even Keel', () => {
    const html = row({ keyReplaceable: false })
    expect(html).toContain('ui-band--error')
    expect(html).not.toContain('<button')
  })
})

describe('accountOfAnchor', () => {
  it('reads the account back from the address, encoded or not', () => {
    expect(accountOfAnchor(`#${accountAnchor('jane.roe')}`)).toBe('jane.roe')
    expect(accountOfAnchor(`#${encodeURIComponent(accountAnchor('my key'))}`)).toBe('my key')
  })

  it('ignores any other hash', () => {
    expect(accountOfAnchor('')).toBeNull()
    expect(accountOfAnchor('#account-')).toBeNull()
    expect(accountOfAnchor('#models')).toBeNull()
    expect(accountOfAnchor('#%E0%A4%A')).toBeNull()
  })
})

describe('AccountProblem', () => {
  it('shows the problem with its fix and without the agent and connection path', () => {
    const account = view('expired')
    const entry = account.accounts.find((each) => each.needsLogin)!
    const html = renderToStaticMarkup(createElement(AccountProblem, { entry, view: account, now: NOW, send, sending: false }))
    expect(html).toContain('ui-band--error')
    expect(html).toContain('<button')
    expect(html).not.toContain('›')
  })

  it('says an account\'s plan was refused, in red, with no sign-in to fix it (BTN-2013)', () => {
    const account = view('planLapsed')
    const entry = account.accounts.find((each) => each.planLapsed !== undefined)!
    expect(problemTone(entry, account, NOW)).toBe('error')
    const html = renderToStaticMarkup(createElement(AccountProblem, { entry, view: account, now: NOW, send, sending: false }))
    expect(html).toContain('ui-band--error')
    expect(html).toContain('Renew it on claude.ai')
    expect(html).toContain('href="https://claude.ai/settings/billing"')
    expect(html).not.toContain('Sign in')
  })

  /** A signed-in folder of the demo whose limits read `code`. */
  function runOut(code: 'usage.chatGptExpired' | 'usage.copilotSignIn', change: Partial<AccountEntry> = {}) {
    const demo = view('copilot')
    const usage = { state: 'off' as const, reason: { code, params: {} }, since: null }
    const account = patch(demo, 'copilot', { usage, ...change })
    return { account, entry: account.accounts.find((each) => each.key === 'copilot')! }
  }
  const hubRow = ({ account, entry }: ReturnType<typeof runOut>) =>
    renderToStaticMarkup(createElement(AccountProblem, { entry, view: account, now: NOW, send, sending: false }))
  const machineRow = ({ account, entry }: ReturnType<typeof runOut>) => {
    const machine = { card: { id: 'machine-1', name: 'Example laptop' }, folders: new Map([[entry.key, 'copilot']]), online: true, busy: false }
    return renderToStaticMarkup(createElement(MachineEndBand, { entry, view: account, machine: machine as unknown as MachineRows, now: NOW }))
  }

  it.each([['the hub', hubRow], ['a machine', machineRow]])('says on %s\'s row why a sign-in that reads signed in does not work, with "Sign in" (BTN-2625)', (_, row) => {
    for (const [code, tone] of [['usage.chatGptExpired', 'warn'], ['usage.copilotSignIn', 'error']] as const) {
      const broken = runOut(code)
      expect(problemTone(broken.entry, broken.account, NOW)).toBe(tone)
      const html = row(broken)
      expect(html).toContain(`ui-band--${tone}`)
      expect(html).toContain(say({ code, params: {} }).replaceAll("'", '&#x27;'))
      expect(html).toContain(`>${t.account.login}</button>`)
    }
  })

  it.each([['the hub', hubRow], ['a machine', machineRow]])('takes a new token on %s\'s row where a token is what GitHub refused (BTN-2625)', (_, row) => {
    const html = row(runOut('usage.copilotSignIn', { apiKey: true, keyReplaceable: true }))
    expect(html).toContain(`>${t.account.replaceKey.token}</button>`)
    expect(html).not.toContain(`>${t.account.login}</button>`)
  })

  it('is absent for an account that works', () => {
    const account = view('copilot')
    const entry = account.accounts.find((each) => each.key === 'copilot')!
    const html = renderToStaticMarkup(createElement(AccountProblem, { entry, view: account, now: NOW, send, sending: false }))
    expect(html).not.toContain('ui-band')
    expect(html.replace(/<[^>]*>/g, '')).toBe('')
  })

  describe('a greyed "Sign in" (BTN-2265)', () => {
    const block = { chains: ['ABC'], sessions: [{ name: 'ABC-5', status: 'busy' as const, waitingFor: null }] }
    const busy = say(loginBlockNotice({ chains: [], sessions: block.sessions }))
    const running = say(loginBlockNotice(block))

    /** The band's own text of the `global` account: what is read with no tip open. */
    function read(change: Partial<AccountEntry>, loginBlock: AccountView['loginBlock'] = block): string {
      const account = { ...patch(view('expired'), 'global', change), loginBlock }
      const entry = account.accounts.find((each) => each.key === 'global')!
      const html = renderToStaticMarkup(createElement(AccountProblem, { entry, view: account, now: NOW, send, sending: false }))
      return html.replace(/<(div|span) id="[^"]*" hidden="">[^<]*<\/\1>/g, ' ').replace(/<[^>]*>/g, ' ')
    }
    const times = (text: string, part: string) => text.split(part).length - 1

    it('says in the line of a lost sign-in which sessions hold it', () => {
      expect(read({})).toContain(`${t.account.needsLogin}. ${busy}`)
    })

    it('says nothing more where nothing holds the sign-in', () => {
      const text = read({}, null)
      expect(text).toContain(t.account.needsLogin)
      expect(text).not.toContain(busy)
    })

    it('says which chain holds the sign-in of a folder that is not signed out', () => {
      const chatGpt = { agent: 'codex', needsLogin: false, loginExpiresAt: null, usage: { state: 'off' as const, reason: { code: 'usage.chatGptRevoked' as const, params: {} }, since: null } }
      expect(read(chatGpt)).toContain(`${t.account.signInRevoked}. ${running}`)
    })

    it('says it once where two lines ask for the same sign-in', () => {
      const text = read({ formerEmail: 'jane.roe@example.com', needsLogin: false, loginExpiresAt: null, agent: 'codex', usage: { state: 'off', reason: { code: 'usage.chatGptRevoked', params: {} }, since: null } })
      expect(text).toContain(t.account.signInRevoked)
      expect(times(text, running)).toBe(1)
    })

    it('leaves a greyed "Renew" to its tip', () => {
      const text = read({ needsLogin: false, loginExpiresAt: new Date(NOW.getTime() + 3_600_000).toISOString() })
      expect(text).toContain(t.account.renew)
      expect(text).not.toContain(running)
    })
  })
})
