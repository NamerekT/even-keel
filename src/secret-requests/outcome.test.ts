import { describe, expect, it } from 'vitest'
import { TranscriptFold } from '../sessions/transcript.js'
import { outcomesText, outcomeText, secretLineOf, type SecretOutcome } from './outcome.js'

const TOOL = 'mcp__plugin_secrets_secrets__secret_request'
const OUTCOMES: SecretOutcome[] = ['given', 'declined', 'unattended', 'waiting']

describe('secretLineOf (BTN-2075)', () => {
  it("reads back every answer the server gives, by any agent's name of the tool", () => {
    for (const tool of [TOOL, 'secrets.secret_request', 'secrets_secret_request']) {
      for (const outcome of OUTCOMES) expect(secretLineOf(tool, { name: 'photos-api-key' }, outcomeText('photos-api-key', outcome))).toEqual({ name: 'photos-api-key', outcome })
    }
  })

  it('takes a running call for waiting, and a refused one or another tool for none', () => {
    expect(secretLineOf(TOOL, { name: 'a' })).toEqual({ name: 'a', outcome: 'waiting' })
    expect(secretLineOf(TOOL, { name: 'a' }, 'name is required')).toBeUndefined()
    expect(secretLineOf('mcp__x__other_request', { name: 'a' }, outcomeText('a', 'given'))).toBeUndefined()
    expect(secretLineOf(TOOL, {}, outcomeText('a', 'given'))).toBeUndefined()
  })

  it('reads back a request of several fields: one outcome for all, or the given ones and the declined ones (BTN-2155)', () => {
    const names = ['mail-login', 'mail-password']
    const input = { fields: names.map((name) => ({ name })) }
    for (const outcome of OUTCOMES) {
      expect(secretLineOf(TOOL, input, outcomesText(names.map((name) => ({ name, outcome }))))).toEqual({ name: 'mail-login, mail-password', outcome })
    }
    expect(secretLineOf(TOOL, input)).toEqual({ name: 'mail-login, mail-password', outcome: 'waiting' })
    const mixed = outcomesText([{ name: 'mail-login', outcome: 'given' }, { name: 'mail-password', outcome: 'declined' }])
    expect(mixed.split('\n')).toHaveLength(2)
    expect(secretLineOf(TOOL, input, mixed)).toEqual({ name: 'mail-login', outcome: 'given', declined: 'mail-password' })
  })

  it('tells the model how to put a given secret into a command (BTN-2077)', () => {
    expect(outcomeText('photos-api-key', 'given')).toContain('node "$EVEN_KEEL_EXEC" exec -- ')
    expect(outcomeText('photos-api-key', 'given')).toContain('{{secret:photos-api-key}}')
  })

  it("names no wrapper for a package's key, which only the package's server takes, and reads it back as given", () => {
    const text = outcomeText('photos-api-key', 'given', true)
    expect(text).not.toContain('EVEN_KEEL_EXEC')
    expect(secretLineOf(TOOL, { name: 'photos-api-key' }, text)).toEqual({ name: 'photos-api-key', outcome: 'given' })
  })

  it("marks the chat's tool line waiting, then given, in a whole transcript only", () => {
    const at = '2026-12-10T10:00:00.000Z'
    const call = { type: 'tool_use', id: 'toolu_1', name: TOOL, input: { name: 'photos-api-key', why: 'Upload photos', service: 'photos.example.com' } }
    const asked = JSON.stringify({ type: 'assistant', timestamp: at, message: { id: 'm1', role: 'assistant', content: [call] } })
    const answered = JSON.stringify({
      type: 'user',
      timestamp: '2026-12-10T10:01:00.000Z',
      message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: outcomeText('photos-api-key', 'given') }] },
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
