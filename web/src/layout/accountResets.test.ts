import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AccountEntry } from '../../../src/account/model.js'
import type { ActiveChain } from '../../../src/chain/model.js'
import type { EvenKeelState } from '../../../src/state.js'
import { resetTexts } from '../i18n/reset-texts.js'
import { fakeAccount, FAKE_LIMITS } from '../live/fakeAccounts.js'
import { LimitResetBand, resetHoldShown } from '../pages/LimitResetBand.js'
import { LastResetsLink } from './AccountResets.js'
import { AccountGroups, MenuMeters } from './accountRows.js'
import { noticeId } from './NoticeButtons.js'

const live = vi.hoisted(() => ({ state: null as unknown }))
vi.mock('./AddAccountDialog.js', () => ({ useOpenAdd: () => () => {} }))
vi.mock('../live/context.js', () => ({ useLive: () => ({ state: live.state, command: vi.fn() }) }))
vi.mock('../ui/ProjectLabel.js', () => ({ useProjectLabel: () => (id: string) => id }))
beforeAll(() => vi.stubGlobal('localStorage', { getItem: () => null }))
beforeEach(() => { live.state = null })

const now = new Date()
const texts = resetTexts()
const render = (element: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(createElement(MemoryRouter, null, element))

/** The first account's row of `?account=<mode>`. */
function firstRow(mode: string): string {
  const html = render(createElement(AccountGroups, { view: fakeAccount(mode, false, FAKE_LIMITS), now, send: async () => true, sending: false, spend: null, tokens: null }))
  return html.split('<div class="account-grid">')[1]!
}

describe("an account row's limit resets (BTN-981)", () => {
  it('say their count and first end in one grey line, with no icon in the narrow cell while the end is far', () => {
    const row = firstRow('resets')
    expect(row).toContain(texts.count(2))
    expect(row).toContain('limit-resets__line')
    expect(row).not.toContain('limit-resets__line--near')
    expect(row).not.toContain('limit-resets__icon')
  })

  it('turn blue and take the icon in the narrow cell once the first ends soon', () => {
    const row = firstRow('resets-soon')
    expect(row).toContain('limit-resets__line--near')
    expect(row).toContain('limit-resets__icon')
  })

  it('stay grey without a date', () => {
    const row = firstRow('resets-unknown')
    expect(row).toContain(`>${texts.count(2)}</span>`)
    expect(row).not.toContain('--near')
  })

  it('are not there without a reset, and the menu leaves them to its own item', () => {
    expect(firstRow('model-weeks')).not.toContain('limit-resets')
    const entry = fakeAccount('resets', false, FAKE_LIMITS).accounts[0]!
    expect(render(createElement(MenuMeters, { entry, now }))).not.toContain(texts.count(2))
  })
})

describe("the header's icon of the last day", () => {
  const icon = (mode: string) => {
    const { accounts } = fakeAccount(mode, false, FAKE_LIMITS)
    return render(createElement(LastResetsLink, { accounts, now }))
  }

  it('leads to the accounts and names every account by its short name', () => {
    const html = icon('resets-last')
    expect(html).toContain('href="/accounts"')
    expect(html).toContain(texts.inline.full)
    expect(html).toContain(texts.inline.fable)
    expect(html).not.toContain('@')
  })

  it('is absent while the nearest reset has more than a day', () => {
    expect(icon('resets-soon')).toBe('')
  })
})

describe("the project page's banner of a wait a reset would end", () => {
  const until = new Date(now.getTime() + 3_600_000).toISOString()
  const account = {
    key: 'global', agent: 'claude', name: null, status: { email: 'john.doe@example.com' },
    limits: {
      fiveHour: null, sevenDay: { usedPercentage: 100, resetsAt: until }, updatedAt: now.toISOString(), source: 'usage',
      resets: { available: 1, applicable: null, list: [{ clears: ['fiveHour', 'sevenDay', 'model'], expiresAt: null }], updatedAt: now.toISOString() },
    },
  } as unknown as AccountEntry
  const state = (over: Record<string, unknown> = {}) => ({
    chain: { active: [{ project: 'P', current: null, paused: false, error: null, limitUntil: until } as unknown as ActiveChain] },
    sessions: [], account: { accounts: [account], active: 'global' }, config: { shared: {}, projects: {} }, ...over,
  }) as unknown as EvenKeelState

  it('names the account, its reset and the provider’s site, with both buttons', () => {
    const shown = state()
    const html = render(createElement(LimitResetBand, { state: shown, project: 'P', hold: resetHoldShown(shown, 'P')! }))
    expect(html).toContain(texts.use('john.doe', texts.inline.full))
    expect(html).toContain('href="https://claude.ai/settings/usage"')
    expect(html.match(/<button/g)).toHaveLength(2)
  })

  it('is closed by "Got it" for this wait only', () => {
    const id = noticeId('limit.reset', 'P')
    const { stamp } = resetHoldShown(state(), 'P')!
    expect(resetHoldShown(state({ noticesDismissed: { [id]: stamp } }), 'P')).toBeNull()
    expect(resetHoldShown(state({ noticesDismissed: { [id]: 'global 1' } }), 'P')).not.toBeNull()
  })

  it('is off for every project once its kind is turned off', () => {
    expect(resetHoldShown(state({ config: { shared: { notices: { 'limit.reset': false } }, projects: {} } }), 'P')).toBeNull()
  })
})
