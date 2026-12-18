import { expect, it } from 'vitest'
import { betasHash, emptyRequestRows, noteRequest } from './requests.js'

const BETAS = ['claude-code-20250219', 'effort-2025-11-24']

const requestLine = (id: string, at: string, extra: Record<string, unknown> = {}) => ({
  type: 'api-request',
  sessionId: 's1',
  id,
  timestamp: at,
  version: '2.1.352',
  querySource: 'repl_main_thread',
  shapeHash: 'h1',
  params: {
    model: 'claude-opus-5-5',
    betas: BETAS,
    max_tokens: 128000,
    thinking: { type: 'adaptive', display: 'updates' },
    context_management: { edits: [{ type: 'clear_thinking_20251015', keep: 'all' }] },
    output_config: { effort: 'high' },
  },
  thread: { type: 'create' },
  keep: 0,
  tail: ['4930f827'],
  account: 'a1b2',
  cacheControl: [
    { path: ['system', 1], value: { type: 'ephemeral', ttl: '1h', scope: 'global' } },
    { path: ['messages', 4, 'content', 0], value: { type: 'ephemeral' } },
  ],
  requestDigest: 'da89',
  ...extra,
})

it('keeps the narrow parameters of a request and its betas once by their hash', () => {
  const rows = emptyRequestRows()
  noteRequest(rows, requestLine('r1', '2026-12-17T22:57:47.582Z'))
  noteRequest(rows, requestLine('r2', '2026-12-17T22:57:53.153Z', {
    base: 'r1', thread: { type: 'continue', previous_message_id: 'msg_1' },
  }))
  expect([...rows.requestBetas.values()]).toEqual([{ hash: betasHash(BETAS), betas: BETAS }])
  expect([...rows.apiRequests.values()]).toEqual([
    {
      id: 'r1', sessionId: 's1', agentId: '', at: '2026-12-17T22:57:47.582Z', version: '2.1.352', querySource: 'repl_main_thread',
      shapeHash: 'h1', model: 'claude-opus-5-5', maxTokens: 128000, thinking: 'adaptive', thinkingDisplay: 'updates', effort: 'high',
      betasHash: betasHash(BETAS), contextEdits: ['clear_thinking_20251015'], cachePlaces: ['system.1:1h:global', 'messages.4.content.0:5m'],
      thread: 'create', base: null, previousMessageId: null,
    },
    expect.objectContaining({ id: 'r2', thread: 'continue', base: 'r1', previousMessageId: 'msg_1' }),
  ])
})

it('keeps a request without its parameters as nulls and empty lists', () => {
  const rows = emptyRequestRows()
  noteRequest(rows, { type: 'api-request', sessionId: 's1', id: 'r1', timestamp: '2026-12-17T22:57:47.582Z' })
  expect(rows.requestBetas.size).toBe(0)
  expect([...rows.apiRequests.values()]).toEqual([expect.objectContaining({
    model: null, maxTokens: null, thinking: null, effort: null, betasHash: null, contextEdits: [], cachePlaces: [], thread: null,
  })])
})

it('skips other lines and a request without its id or session', () => {
  const rows = emptyRequestRows()
  noteRequest(rows, { ...requestLine('r1', '2026-12-17T22:57:47.582Z'), type: 'api-request-shape' })
  noteRequest(rows, { ...requestLine('', '2026-12-17T22:57:47.582Z') })
  noteRequest(rows, { ...requestLine('r2', '2026-12-17T22:57:47.582Z'), sessionId: undefined })
  expect(rows.apiRequests.size).toBe(0)
})
