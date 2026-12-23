import { describe, expect, it } from 'vitest'
import { opencodeTtl } from './cache.js'
import { foldSession, type MessageRow } from './transcript.js'
import { opencode } from './adapter.js'

const T0 = Date.parse('2026-12-01T13:00:00.000Z')

function step(id: string, offset: number, providerID: string, modelID: string, tokens: Record<string, unknown> = { input: 10, cache: { read: 9000, write: 0 } }): MessageRow {
  return { id, at: T0 + offset * 1000, data: JSON.stringify({ role: 'assistant', providerID, modelID, tokens }) }
}

const prompt: MessageRow = { id: 'msg_00', at: T0, data: JSON.stringify({ role: 'user' }) }

describe('opencodeTtl', () => {
  it('gives a Claude model five minutes on any provider', () => {
    expect(opencodeTtl('github-copilot/claude-haiku-4.5')).toBe('5m')
    expect(opencodeTtl('anthropic/claude-opus-5-5')).toBe('5m')
    expect(opencodeTtl('anthropic/some-future-model')).toBe('5m')
    expect(opencodeTtl('opencode/claude-sonnet-5-5')).toBe('5m')
  })

  it('gives an OpenAI model half an hour', () => {
    expect(opencodeTtl('openai/gpt-6.1-sol')).toBe('30m')
    expect(opencodeTtl('github-copilot/gpt-6-luna')).toBe('30m')
  })

  it('knows nothing of Zen, DeepSeek or a bare model', () => {
    expect(opencodeTtl('opencode/big-pickle')).toBeNull()
    expect(opencodeTtl('opencode/deepseek-v4.1-flash')).toBeNull()
    expect(opencodeTtl('claude-haiku-4.5')).toBeNull()
    expect(opencodeTtl(null)).toBeNull()
  })
})

describe('the cache of an OpenCode session', () => {
  it('is always lost with other MCP tools', () => {
    expect(foldSession([prompt], []).toolsBreakCache).toBe(true)
  })

  it('lives the lifetime of the last call\'s model, counted from that call', () => {
    const summary = foldSession([prompt, step('msg_01', 2, 'github-copilot', 'claude-haiku-4.5'), step('msg_02', 5, 'github-copilot', 'claude-haiku-4.5')], [])
    expect(summary.cache).toEqual({ ttl: '5m', until: '2026-12-01T13:05:05.000Z' })
  })

  it('follows a change of model mid-session', () => {
    const summary = foldSession([prompt, step('msg_01', 2, 'github-copilot', 'claude-haiku-4.5'), step('msg_02', 5, 'openai', 'gpt-6.1-sol')], [])
    expect(summary.cache).toEqual({ ttl: '30m', until: '2026-12-01T13:30:05.000Z' })
  })

  it('is unknown on Zen and before any call', () => {
    expect(foldSession([prompt, step('msg_01', 2, 'opencode', 'big-pickle')], []).cache).toBeNull()
    expect(foldSession([prompt], []).cache).toBeNull()
  })

  it('is counted from the last step that made a request, not one without tokens', () => {
    const summary = foldSession([prompt, step('msg_01', 2, 'anthropic', 'claude-opus-5-5'), step('msg_02', 90, 'anthropic', 'claude-opus-5-5', {})], [])
    expect(summary.cache?.until).toBe('2026-12-01T13:05:02.000Z')
  })
})

describe('OpenCode warmMs', () => {
  const agent = opencode.setup({ env: () => ({}), timeoutMs: 1000, workDir: '/unused', checkedCli: () => false, log: () => {}, onCliChange: () => {} })

  it('keeps a Claude session warm 4 minutes and an OpenAI one 25', () => {
    expect(agent.warmMs?.({ ttl: '5m', until: '' }, false)).toBe(4 * 60_000)
    expect(agent.warmMs?.({ ttl: '30m', until: '' }, false)).toBe(25 * 60_000)
  })

  it('keeps an unknown provider\'s session warm 55 minutes, as before', () => {
    expect(agent.warmMs?.(null, false)).toBe(55 * 60_000)
  })
})
