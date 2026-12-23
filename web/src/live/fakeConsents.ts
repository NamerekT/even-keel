import type { ConsentCard } from '../../../src/browser/consents.js'
import type { EvenKeelState } from '../../../src/state.js'
import { waitingChatId } from './fakeChats.js'

const PROJECT = 'ABC'

/**
 * `?consent=open|press|send|long|secret|file` (BTN-2209): what a session's browser waits for a yes to, over ABC-5's field and
 * the waiting chat's; `long` — a button and an address as long as they come; `secret` — a kept secret to type (BTN-2210).
 */
export function withConsents(state: EvenKeelState, mode: string | null): EvenKeelState {
  const base = { project: PROJECT, tab: 'main', site: 'docs.example.com', address: 'https://docs.example.com/guide/install', since: new Date(Date.now() - 40_000).toISOString() }
  const card: Omit<ConsentCard, 'id' | 'task' | 'chat'> =
    mode === 'press'
      ? { ...base, kind: 'press', site: 'shop.example.com', label: 'Pay now', address: 'https://shop.example.com/checkout' }
      : mode === 'send'
        ? { ...base, kind: 'send', site: 'forms.example.com', method: 'POST', address: 'https://forms.example.com/api/requests' }
        : mode === 'long'
          ? { ...base, kind: 'press', site: 'customer-portal.staging.shop.example.com', label: 'Delete the workspace, all of its members and every invoice of the last twelve months', address: `https://customer-portal.staging.shop.example.com/${'workspaces/'.repeat(9)}settings`, tab: 'a-tab-with-a-rather-long-name' }
          : mode === 'secret'
            ? { ...base, kind: 'secret', site: 'shop.example.com:8443', secret: 'SHOP_PASSWORD', origin: 'https://shop.example.com:8443', address: 'https://shop.example.com:8443/login' }
            : mode === 'file'
              ? { ...base, kind: 'file', site: 'forms.example.com', files: ['report-2026-12.pdf', 'chart.png'], address: 'https://forms.example.com/requests/new' }
              : { ...base, kind: 'open' }
  return {
    ...state,
    browserConsents: [
      { ...card, id: 'consent-1', task: 'ABC-5', chat: null },
      { ...card, id: 'consent-2', task: null, chat: waitingChatId(PROJECT) },
    ],
  }
}

export function fakeConsentCommand(state: EvenKeelState, name: string, body: Record<string, unknown>): EvenKeelState | null {
  if (name !== 'consent/answer') return null
  return { ...state, browserConsents: (state.browserConsents ?? []).filter((card) => card.id !== body.id) }
}
