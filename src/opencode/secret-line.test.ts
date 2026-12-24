import { rmSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import { outcomesText, outcomeText } from '../secret-requests/outcome.js'
import { sessionRows } from './db.js'
import { SampleDatabase } from './db-v2.fixture.js'
import { foldSession } from './transcript.js'

const samples: SampleDatabase[] = []
afterEach(() => {
  for (const { dir } of samples.splice(0)) rmSync(dir, { recursive: true, force: true })
})

type Json = Record<string, unknown>

const T0 = Date.parse('2026-12-24T07:53:50.663Z')
const KEY = { name: 'photos-api-key', label: 'Photos API key', why: 'to read the album' }
const GIVEN = outcomeText({ name: KEY.name, outcome: 'given', scope: 'chat' })

function sample(schema: 'v1' | 'v2'): SampleDatabase {
  const db = new SampleDatabase(schema)
  samples.push(db)
  return db
}

/** The tool lines of the page's feed: the outputs are not asked for, as the page does not. */
async function toolLines(db: SampleDatabase, whole = true) {
  const rows = (await sessionRows(db.dir, 'ses_a'))!
  return foldSession(rows.messages, rows.parts, undefined, whole).feed.filter(({ kind }) => kind === 'tool')
}

describe('the line of a secret request on OpenCode 1.x (BTN-2404)', () => {
  const call = (state: Json) => ({ type: 'tool', tool: 'plugin_secrets_secrets_secret_request', callID: 'c1', state: { input: KEY, ...state } })
  const session = (...steps: Json[]) => {
    const db = sample('v1')
    db.session1('ses_a', T0)
    steps.forEach((step, index) => db.message1(`msg_${index}`, 'ses_a', T0 + index, { role: 'assistant' }, [step]))
    return db
  }

  it.each(['given', 'declined', 'unattended', 'waiting', 'kept'] as const)('says how the call ended: %s', async (outcome) => {
    const [line] = await toolLines(session(call({ status: 'completed', output: outcomeText({ name: KEY.name, outcome }) })))
    expect(line!.secret).toEqual({ name: KEY.name, outcome })
    expect(line!.result).toBeUndefined()
  })

  it('names every field of a long answer', async () => {
    const names = Array.from({ length: 8 }, (_, index) => `secret-${index + 1}`)
    const output = outcomesText(names.map((name) => ({ name, outcome: 'given', scope: 'project' })))
    const [line] = await toolLines(session(call({ status: 'completed', input: { fields: names.map((name) => ({ name })) }, output })))
    expect(line!.secret).toEqual({ name: names.join(', '), outcome: 'given' })
  })

  it('awaits the answer while the call runs, but not one a later step left behind', async () => {
    const running = call({ status: 'running' })
    expect((await toolLines(session(running)))[0]!.secret).toEqual({ name: KEY.name, outcome: 'waiting' })
    expect((await toolLines(session(running, { type: 'text', text: 'Going on.' })))[0]!.secret).toBeUndefined()
  })

  it('leaves a refused call and the short feed as they were', async () => {
    expect((await toolLines(session(call({ status: 'error', error: 'why is required' }))))[0]!.secret).toBeUndefined()
    expect((await toolLines(session(call({ status: 'completed', output: GIVEN })), false))[0]!.secret).toBeUndefined()
  })
})

describe('the line of a secret request inside the execute tool of OpenCode 2 (BTN-2404)', () => {
  const ask = (name: string, status = 'completed') => ({ tool: 'plugin_secrets_secrets.secret_request', status, input: { ...KEY, name } })
  const session = (text: string, toolCalls: Json[], metadata: Json = {}) => {
    const db = sample('v2')
    db.session2('ses_a', T0)
    db.message2('msg_1', 'ses_a', 'assistant', T0, { model: { providerID: 'opencode', id: 'big-pickle' } }, [
      { type: 'tool', id: 'call_1', name: 'execute', state: { status: 'completed', input: { code: '…' }, content: [{ type: 'text', text }], metadata: { toolCalls, ...metadata } }, time: { created: T0 } },
    ])
    return db
  }

  it('says how the call ended', async () => {
    const [line] = await toolLines(session(GIVEN, [ask(KEY.name)]))
    expect(line!.secret).toEqual({ name: KEY.name, outcome: 'given' })
    expect(line!.result).toBeUndefined()
  })

  it('keeps a call without an answer of its own a plain one: only the first holds the output', async () => {
    const lines = await toolLines(session(GIVEN, [ask(KEY.name), ask('mail-password')]))
    expect(lines.map(({ secret }) => secret?.outcome)).toEqual(['given', undefined])
  })

  it('leaves a refused call a plain one', async () => {
    const [line] = await toolLines(session('Error: why is required', [ask(KEY.name, 'error')], { error: true }))
    expect(line!.secret).toBeUndefined()
  })
})
