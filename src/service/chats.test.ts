import { describe, expect, it } from 'vitest'
import { cardAsked } from './chats.js'

describe('the open cards of a chat', () => {
  const cards = (...chats: Array<string | null>) => ({ cards: () => chats.map((chat) => ({ chat })) })
  const asked = cardAsked({ secretRequests: cards('asks-secret', null), machineLink: { consents: cards(null, 'asks-consent') } })

  it('counts a secret request and a browser card, of that chat only (BTN-2399)', () => {
    expect(['asks-secret', 'asks-consent', 'quiet'].filter(asked)).toEqual(['asks-secret', 'asks-consent'])
  })
})
