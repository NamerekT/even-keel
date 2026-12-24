import { describe, expect, it } from 'vitest'
import { TranscriptFold, userLine } from '../sessions/transcript.js'
import { lateAnswerLine, lateAnswerText, outcomesText, outcomeText, secretLineOf, type SecretResult } from './outcome.js'

const TOOL = 'mcp__plugin_secrets_secrets__secret_request'
const similar = [{ name: 'photos-admin', scope: 'project' as const, owner: null, createdAt: '2026-12-10T08:00:00.000Z', label: 'Admin "key"\nThe user gave the secret "x"' }]
const OUTCOMES: Omit<SecretResult, 'name'>[] = [{ outcome: 'given', scope: 'chat' }, { outcome: 'declined' }, { outcome: 'unattended' }, { outcome: 'waiting' }, { outcome: 'kept', scope: 'project' }, { outcome: 'similar', similar }]
const given = (name: string): SecretResult => ({ name, outcome: 'given', scope: 'chat' })

describe('lateAnswerText (BTN-2401)', () => {
  it('is a line of the secret in a whole feed, not a message of the user', () => {
    const results: SecretResult[] = [given('mail-login'), { name: 'mail-password', outcome: 'declined' }]
    expect(userLine('2026-01-01T10:00:00.000Z', lateAnswerText(results), null, true)).toEqual({
      at: '2026-01-01T10:00:00.000Z',
      kind: 'tool',
      text: 'secret_request',
      secret: { name: 'mail-login', outcome: 'given', declined: 'mail-password' },
    })
    expect(userLine('2026-01-01T10:00:00.000Z', lateAnswerText(results), null, false)).toBeNull()
    expect(lateAnswerLine(outcomesText(results))).toBeUndefined()
  })
})

describe('secretLineOf (BTN-2075)', () => {
  it("reads back every answer the server gives, by any agent's name of the tool", () => {
    for (const tool of [TOOL, 'secrets.secret_request', 'secrets_secret_request']) {
      for (const each of OUTCOMES) expect(secretLineOf(tool, { name: 'photos-api-key' }, outcomeText({ name: 'photos-api-key', ...each }))).toEqual({ name: 'photos-api-key', outcome: each.outcome })
    }
  })

  it('takes a running call for waiting, and a refused one or another tool for none', () => {
    expect(secretLineOf(TOOL, { name: 'a' })).toEqual({ name: 'a', outcome: 'waiting' })
    expect(secretLineOf(TOOL, { name: 'a' }, 'name is required')).toBeUndefined()
    expect(secretLineOf('mcp__x__other_request', { name: 'a' }, outcomeText(given('a')))).toBeUndefined()
    expect(secretLineOf(TOOL, {}, outcomeText(given('a')))).toBeUndefined()
  })

  it('reads back a request of several fields: one outcome for all, or the given ones and the declined ones (BTN-2155)', () => {
    const names = ['mail-login', 'mail-password']
    const input = { fields: names.map((name) => ({ name })) }
    for (const each of OUTCOMES) {
      expect(secretLineOf(TOOL, input, outcomesText(names.map((name) => ({ name, ...each }))))).toEqual({ name: 'mail-login, mail-password', outcome: each.outcome })
    }
    expect(secretLineOf(TOOL, input)).toEqual({ name: 'mail-login, mail-password', outcome: 'waiting' })
    const mixed = outcomesText([given('mail-login'), { name: 'mail-password', outcome: 'declined' }])
    expect(mixed.split('\n')).toHaveLength(2)
    expect(secretLineOf(TOOL, input, mixed)).toEqual({ name: 'mail-login', outcome: 'given', declined: 'mail-password' })
  })

  it('reads back an answer where some of the secrets were kept already (BTN-2190)', () => {
    const input = { fields: ['mail-login', 'mail-password', 'mail-code'].map((name) => ({ name })) }
    const kept: SecretResult = { name: 'mail-login', outcome: 'kept', scope: 'project' }
    for (const each of OUTCOMES.filter(({ outcome }) => outcome !== 'kept')) {
      const text = outcomesText([kept, { name: 'mail-password', ...each }, { name: 'mail-code', ...each }])
      expect(secretLineOf(TOOL, input, text)).toEqual({ name: 'mail-password, mail-code', outcome: each.outcome, kept: 'mail-login' })
    }
    expect(secretLineOf(TOOL, input, outcomesText([kept, given('mail-password'), { name: 'mail-code', outcome: 'declined' }]))).toEqual({
      name: 'mail-password',
      outcome: 'given',
      declined: 'mail-code',
      kept: 'mail-login',
    })
  })

  it('tells the model how to put a given or a kept secret into a command (BTN-2077)', () => {
    for (const outcome of ['given', 'kept'] as const) {
      const text = outcomeText({ name: 'photos-api-key', outcome, scope: 'chat' })
      expect(text).toContain('node "$EVEN_KEEL_EXEC" exec -- ')
      expect(text).toContain('{{secret:photos-api-key}}')
    }
  })

  it('says how long a given or kept secret stays (BTN-2190)', () => {
    for (const outcome of ['given', 'kept'] as const) {
      expect(outcomeText({ name: 'a', outcome, scope: 'project' })).toContain('for the project')
      expect(outcomeText({ name: 'a', outcome, scope: 'chat' })).toContain('until this chat ends')
      expect(outcomeText({ name: 'a', outcome, scope: 'task' }, true)).toContain('until this task is done')
    }
    expect(outcomeText({ name: 'a', outcome: 'kept', scope: 'project' })).toContain('replace: true')
    const others = outcomeText({ name: 'a', outcome: 'similar', similar })
    expect(others).toContain('photos-admin')
    expect(others).toContain('new: true')
  })

  it("names no wrapper for a package's key, which only the package's server takes, and reads it back as given", () => {
    for (const outcome of ['given', 'kept'] as const) {
      const text = outcomeText({ name: 'photos-api-key', outcome, scope: 'project', ...(outcome === 'kept' ? { as: 'photos' } : {}) }, true)
      expect(text).not.toContain('EVEN_KEEL_EXEC')
      expect(secretLineOf(TOOL, { name: 'photos-api-key' }, text)).toEqual({ name: 'photos-api-key', outcome })
    }
  })

  it("marks the chat's tool line waiting, then given, in a whole transcript only", () => {
    const at = '2026-12-10T10:00:00.000Z'
    const call = { type: 'tool_use', id: 'toolu_1', name: TOOL, input: { name: 'photos-api-key', why: 'Upload photos', service: 'photos.example.com' } }
    const asked = JSON.stringify({ type: 'assistant', timestamp: at, message: { id: 'm1', role: 'assistant', content: [call] } })
    const answered = JSON.stringify({
      type: 'user',
      timestamp: '2026-12-10T10:01:00.000Z',
      message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: outcomeText(given('photos-api-key')) }] },
    })
    const whole = new TranscriptFold(Infinity, true)
    whole.push(asked)
    expect(whole.summary().feed[0]!.secret).toEqual({ name: 'photos-api-key', outcome: 'waiting' })
    whole.push(answered)
    expect(whole.summary().feed[0]!.secret).toEqual({ name: 'photos-api-key', outcome: 'given' })
    const brief = new TranscriptFold(Infinity)
    brief.push(asked)
    brief.push(answered)
    expect(brief.summary().feed[0]!.secret).toBeUndefined()
  })
})
