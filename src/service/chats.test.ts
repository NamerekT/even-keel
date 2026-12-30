import { describe, expect, it } from 'vitest'
import type { AccountEntry } from '../account/model.js'
import { cardAsked, chatAccountsOf } from './chats.js'

describe("a machine's folders as the chats take them (BTN-2716)", () => {
  it('names why no chat starts in an extra free ChatGPT folder', () => {
    const free = (key: string, email: string) =>
      ({ key, agent: 'codex', status: { loggedIn: true, authMethod: 'chatgpt', email, orgName: null, subscriptionType: 'free' } }) as AccountEntry
    expect(chatAccountsOf({ accounts: [free('codex', 'john@example.com'), free('codex-2', 'jane@example.com')] })).toEqual([
      { key: 'codex', agent: 'codex', held: undefined },
      { key: 'codex-2', agent: 'codex', held: { code: 'account.extraFree', params: { account: 'john@example.com' } } },
    ])
    expect(chatAccountsOf(null)).toBeUndefined()
  })
})

describe('the open cards of a chat', () => {
  const cards = (...chats: Array<string | null>) => ({ cards: () => chats.map((chat) => ({ chat })) })
  const asked = cardAsked({ secretRequests: cards('asks-secret', null), machineLink: { consents: cards(null, 'asks-consent') } })

  it('counts a secret request and a browser card, of that chat only (BTN-2399)', () => {
    expect(['asks-secret', 'asks-consent', 'quiet'].filter(asked)).toEqual(['asks-secret', 'asks-consent'])
  })
})
