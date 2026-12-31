import { describe, expect, it } from 'vitest'
import { foldSession, type MessageRow, type PartRow } from './transcript.js'
import { resetTimeOf } from '../limits/reset.js'

const T0 = Date.parse('2026-10-22T10:00:00.000Z')
const CWD = '/work/demo'

function message(id: string, offset: number, data: Record<string, unknown>): MessageRow {
  return { id, at: T0 + offset * 1000, data: JSON.stringify(data) }
}

function part(id: string, owner: string, offset: number, data: Record<string, unknown>): PartRow {
  return { id, message: owner, at: T0 + offset * 1000, data: JSON.stringify(data) }
}

function step(tokens: Record<string, unknown>, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { role: 'assistant', path: { cwd: CWD, root: CWD }, providerID: 'opencode', modelID: 'big-pickle', tokens, ...extra }
}

const prompt = message('msg_01', 0, { role: 'user', model: { providerID: 'opencode', modelID: 'big-pickle' } })
const promptText = part('prt_01', 'msg_01', 0, { type: 'text', text: 'DEMO-1' })

describe('foldSession', () => {
  it('classifies a ChatGPT model refusal in stored steps and terminal errors', () => {
    const error = { name: 'APIError', data: { message: 'Request failed', responseBody: JSON.stringify({ error: { message: "The 'denied' model is not supported when using Codex with a ChatGPT account." } }) } }
    const row = message('msg_02', 2, step({}, { providerID: 'openai', modelID: 'denied', error }))
    expect(foldSession([prompt, row], [promptText]).apiError).toMatchObject({ kind: 'model', notice: { code: 'chain.modelUnavailable', params: { model: 'openai/denied', agent: 'OpenCode' } } })
    expect(foldSession([prompt], [promptText], 30, false, [{ at: T0 + 2000, error }]).apiError).toMatchObject({ kind: 'model' })
  })

  it('adds tool result pictures to the whole transcript without exposing their data', () => {
    const rows = [message('msg_02', 2, step({ input: 10 }))]
    const projected = [{ ...part('prt_02', 'msg_02', 2, {
      type: 'tool', tool: 'read', callID: 'c1',
      state: { status: 'completed', input: { filePath: `${CWD}/.temp/inbox/shot.png` } },
    }), images: 1 }]
    const whole = foldSession(rows, projected, Infinity, true)
    expect(whole.feed).toEqual([
      expect.objectContaining({ kind: 'tool', tool: 'c1' }),
      expect.objectContaining({ kind: 'image', tool: 'c1', images: 1, text: `${CWD}/.temp/inbox/shot.png` }),
    ])
    expect(whole.action?.kind).toBe('tool')
    expect(foldSession(rows, projected).feed.some((line) => line.kind === 'image')).toBe(false)
    const browser = [{ ...projected[0]!, data: JSON.stringify({ type: 'tool', tool: 'browser_screenshot', callID: 'c2', state: { status: 'completed' } }), images: 2 }]
    expect(foldSession(rows, browser, Infinity, true).feed[1]).toMatchObject({ kind: 'image', tool: 'c2', images: 2, text: '' })
  })

  it('starts the turn at the prompt and takes the model, the folder and the context of the last step', () => {
    const summary = foldSession(
      [
        prompt,
        message('msg_02', 2, step({ input: 1000, output: 50, reasoning: 10, cache: { read: 9000, write: 500 } })),
        message('msg_03', 4, step({ input: 200, output: 30, reasoning: 0, cache: { read: 10_000, write: 0 } })),
      ],
      [promptText],
    )
    expect(summary.turn).toEqual({ startedAt: '2026-10-22T10:00:00.000Z', tool: null })
    expect(summary.model).toBe('opencode/big-pickle')
    expect(summary.workdir).toBe(CWD)
    expect(summary.contextTokens).toBe(10_200)
    expect(summary.tokens).toEqual({ input: 1200, output: 90, cacheRead: 19_000, cacheWrite: 500 })
    expect(summary.feed[0]).toMatchObject({ kind: 'prompt', text: 'DEMO-1' })
  })

  it("names OpenCode's tools as Claude Code does and moves the stage by them", () => {
    const summary = foldSession(
      [prompt, message('msg_02', 2, step({ input: 10 })), message('msg_03', 4, step({ input: 10 }))],
      [
        promptText,
        part('prt_02', 'msg_02', 2, { type: 'tool', tool: 'read', callID: 'c1', state: { status: 'completed', input: { filePath: `${CWD}/src/app.ts` } } }),
        part('prt_03', 'msg_02', 3, {
          type: 'tool',
          tool: 'edit',
          callID: 'c2',
          state: { status: 'completed', input: { filePath: `${CWD}/src/app.ts`, oldString: 'a', newString: 'b' } },
        }),
        part('prt_04', 'msg_03', 4, { type: 'tool', tool: 'bash', callID: 'c3', state: { status: 'running', input: { command: 'git commit -m "x"' } } }),
      ],
    )
    expect(summary.feed.filter((line) => line.kind === 'tool').map((line) => line.text.split(' ')[0])).toEqual(['Read', 'Edit', 'Shell'])
    expect(summary.stage).toBe('commit')
    expect(summary.turn?.tool).toBe(summary.action?.text)
  })

  it("takes a call's time from its state's start and end, only in a whole transcript and only when both are there (BTN-1303)", () => {
    const tool = (id: string, time: Record<string, unknown> | undefined) =>
      part(id, 'msg_02', 2, { type: 'tool', tool: 'bash', callID: id, state: { status: 'completed', input: { command: 'npm test' }, ...(time === undefined ? {} : { time }) } })
    const parts = [promptText, tool('c1', { start: T0 + 2000, end: T0 + 97_000 }), tool('c2', { start: T0 + 3000 }), tool('c3', undefined)]
    const took = (whole: boolean) => foldSession([prompt, message('msg_02', 2, step({ input: 10 }))], parts, Infinity, whole).feed.filter((line) => line.kind === 'tool').map((line) => line.took)
    expect(took(true)).toEqual([95_000, undefined, undefined])
    expect(took(false)).toEqual([undefined, undefined, undefined])
  })

  it("keeps a finished shell call's end from its output's tail and exit code (BTN-1304)", () => {
    const tool = (id: string, command: string, state: Record<string, unknown>) =>
      part(id, 'msg_02', 2, { type: 'tool', tool: 'bash', callID: id, state: { input: { command }, ...state } })
    const parts = [
      promptText,
      tool('c1', 'npm test', { status: 'completed', outputTail: 'Tests  1 failed', exitCode: 1 }),
      tool('c2', 'git status', { status: 'completed', outputTail: 'clean', exitCode: 0 }),
      tool('c3', 'npm test', { status: 'running' }),
      tool('c4', 'npx tsc --noEmit; ls', { status: 'completed', outputTail: 'a'.repeat(4000), exitCode: 0 }),
    ]
    const ended = foldSession([prompt, message('msg_02', 2, step({ input: 10 }))], parts, Infinity, true).feed.filter((line) => line.kind === 'tool').map((line) => line.ended)
    expect(ended.slice(0, 3)).toEqual([{ failed: true, tail: 'Tests  1 failed', found: expect.anything() }, { failed: false }, undefined])
    // The output's beginning is not kept, so the silence of its compiler proves nothing (BTN-2418).
    expect(ended[3]).toEqual({ failed: false, tail: 'a'.repeat(4000), found: { 'tsc-types': { doubt: true } } })
  })

  it('reads the checkpoint, the pull request and NO CHANGES from the last text', () => {
    const summary = foldSession(
      [prompt, message('msg_02', 2, step({ input: 10 }, { finish: 'stop' }))],
      [promptText, part('prt_02', 'msg_02', 2, { type: 'text', text: 'Nothing to do.\nNO CHANGES: already in dev' })],
    )
    expect(summary.lastMessage).toBe('Nothing to do.\nNO CHANGES: already in dev')
    expect(summary.noChanges).toBe('already in dev')
    expect(summary.checkpoint).toBeNull()
  })

  it("tells a provider's limit from another error, unwrapping the JSON answer", () => {
    const limit = JSON.stringify({ error: { message: 'Rate limit reached for requests' } })
    const summary = foldSession(
      [prompt, message('msg_02', 2, step({ input: 10 }, { error: { name: 'APIError', data: { message: limit } } }))],
      [promptText],
    )
    expect(summary.apiError).toMatchObject({ kind: 'limit', text: 'Rate limit reached for requests' })
    expect(summary.action).toMatchObject({ kind: 'error', text: 'Rate limit reached for requests' })
    const other = foldSession([prompt, message('msg_02', 2, step({ input: 10 }, { error: { name: 'UnknownError', data: {} } }))], [promptText])
    expect(other.apiError).toMatchObject({ kind: 'error', text: 'UnknownError' })
  })

  it('takes a 401 of 1.x for a refused sign-in (BTN-2719)', () => {
    const body = JSON.stringify({ error: { message: 'User not found.', code: 401 } })
    const error = { name: 'APIError', data: { message: 'User not found.', statusCode: 401, isRetryable: false, responseBody: body } }
    expect(foldSession([prompt, message('msg_02', 2, step({ input: 10 }, { error }))], [promptText]).apiError).toMatchObject({ kind: 'auth', text: 'User not found.' })
  })

  it('takes "not licensed to use Copilot" as a refusal of the plan (BTN-2729)', () => {
    const error = { name: 'APIError', data: { message: 'Forbidden: unauthorized: not licensed to use Copilot', statusCode: 403 } }
    expect(foldSession([prompt], [promptText], 30, false, [{ at: T0 + 2000, error }]).apiError).toMatchObject({ kind: 'plan', notice: { code: 'account.copilotOff' } })
  })

  it('keeps the Go relative reset anchored to the refusal from the database or terminal', () => {
    const text = 'weekly usage limit reached. It will reset in 5 days 10 hours. To continue using this model now, enable usage from your available balance'
    const error = { name: 'APIError', data: { message: JSON.stringify({ error: { type: 'GoUsageLimitError', message: text } }) } }
    const stored = foldSession([prompt, message('msg_02', 2, step({ input: 10 }, { error }))], [promptText])
    const terminal = foldSession([prompt], [promptText], 30, false, [{ at: T0 + 2000, error }])
    for (const summary of [stored, terminal]) {
      expect(summary.apiError).toEqual({ kind: 'limit', text, at: '2026-10-22T10:00:02.000Z' })
      expect(resetTimeOf(summary.apiError!.text, summary.apiError!.at)).toBe('2026-10-27T20:00:02.000Z')
    }
  })

  it("takes OpenCode Zen's 429 for a limit by its status or its error type, whatever the message says", () => {
    const zen = JSON.stringify({ type: 'error', error: { type: 'FreeUsageLimitError', message: 'Try again later.' } })
    const typed = foldSession([prompt, message('msg_02', 2, step({ input: 10 }, { error: { name: 'APIError', data: { message: zen } } }))], [promptText])
    expect(typed.apiError).toMatchObject({ kind: 'limit', text: 'Try again later.' })
    const status = { name: 'APIError', data: { message: 'Something went wrong.', statusCode: 429 } }
    const coded = foldSession([prompt], [promptText], 30, false, [{ at: T0 + 2000, error: status }])
    expect(coded.apiError).toMatchObject({ kind: 'limit', text: 'Something went wrong.' })
    const quota = { name: 'APIError', data: { message: 'You exceeded your current quota.', statusCode: 429 } }
    expect(foldSession([prompt], [promptText], 30, false, [{ at: T0 + 2000, error: quota }]).apiError).toMatchObject({ kind: 'credit' })
  })

  it("takes OpenRouter's temporary upstream 429 for a limit though a nested provider answer speaks of quota", () => {
    const body = {
      error: {
        message: 'google/gemma-4-31b-it:free is temporarily rate-limited upstream. Please retry shortly.',
        code: 429,
        metadata: {
          limit_source: 'upstream_provider_shared_pool',
          previous_errors: [{ raw: 'You exceeded your current quota, please check your plan and billing details.' }],
        },
      },
    }
    const error = {
      name: 'APIError',
      data: { message: body.error.message, statusCode: 429, isRetryable: true, responseBody: JSON.stringify(body) },
    }
    const stored = foldSession([prompt, message('msg_02', 2, step({ input: 10 }, { error }))], [promptText])
    const terminal = foldSession([prompt], [promptText], 30, false, [{ at: T0 + 2000, error }])
    for (const summary of [stored, terminal]) expect(summary.apiError).toMatchObject({ kind: 'limit', text: body.error.message })
  })

  it.each([
    ['the provider response', 'You have no credits remaining. Add credits to continue.', { type: 'insufficient_quota', code: 'credit_balance_exhausted' }],
    ['the message alone', 'You have no credits remaining. Add credits to continue.', undefined],
    ['the quota type in the response body', 'Something went wrong.', { type: 'insufficient_quota' }],
    ['the balance code before a transient message', 'Service unavailable.', { code: 'credit_balance_exhausted' }],
    ["OpenRouter's empty balance", 'Insufficient credits. Add more using https://openrouter.ai/settings/credits', { code: 402 }],
    ["OpenRouter's balance short of the turn", 'This request requires more credits, or fewer max_tokens. You requested up to 32000 tokens, but can only afford 1200.', { code: 402 }],
  ])('recognizes exhausted credits from %s before retryable HTTP 429', (_source, text, body) => {
    const error = {
      name: 'APIError',
      data: { message: text, statusCode: 429, isRetryable: true, responseBody: JSON.stringify({ error: body }) },
    }
    const stored = foldSession([prompt, message('msg_02', 2, step({ input: 10 }, { error }))], [promptText])
    const terminal = foldSession([prompt], [promptText], 30, false, [{ at: T0 + 2000, error }])
    for (const summary of [stored, terminal]) {
      expect(summary.apiError).toMatchObject({ kind: 'credit', text })
      expect(summary.feed.at(-1)).toMatchObject({ kind: 'error', text })
    }
  })

  it.each([
    ['the message', 'You have reached your specified API usage limits. You will regain access on 2026-11-01 at 00:00 UTC.', undefined],
    ['the response body', 'Request failed.', 'You have reached your specified API usage limits. You will regain access on 2026-11-01 at 00:00 UTC.'],
    ['the response body before a transient message', 'Service unavailable.', 'You have reached your specified API usage limits.'],
  ])('recognizes a spending cap from %s in stored steps and terminal errors', (_source, text, body) => {
    const error = {
      name: 'APIError',
      data: { message: text, statusCode: 400, isRetryable: false, responseBody: JSON.stringify({ error: { message: body } }) },
    }
    const stored = foldSession([prompt, message('msg_02', 2, step({}, { error }))], [promptText])
    const terminal = foldSession([prompt], [promptText], 30, false, [{ at: T0 + 2000, error }])
    for (const summary of [stored, terminal]) {
      expect(summary.apiError).toMatchObject({ kind: 'spend', text })
      expect(summary.feed.at(-1)).toMatchObject({ kind: 'error', text })
    }
  })

  it('shows an error a turn ended on in its place, and once when a step holds it too', () => {
    const unknown = { name: 'UnknownError', data: { message: 'Unexpected server error. Check server logs for details.' } }
    const again = message('msg_03', 10, { role: 'user' })
    const summary = foldSession([prompt, again], [promptText, part('prt_03', 'msg_03', 10, { type: 'text', text: 'try again' })], 30, false, [
      { at: T0 + 2000, error: unknown },
    ])
    expect(summary.feed.map((line) => [line.kind, line.text])).toEqual([
      ['prompt', 'DEMO-1'],
      ['error', 'Unexpected server error. Check server logs for details.'],
      ['prompt', 'try again'],
    ])
    expect(summary.apiError).toBeNull()

    const failed = foldSession([prompt], [promptText], 30, false, [{ at: T0 + 2000, error: unknown }])
    expect(failed.apiError).toMatchObject({ kind: 'error', text: 'Unexpected server error. Check server logs for details.' })
    expect(failed.lastActivityAt).toBe('2026-10-22T10:00:02.000Z')

    const limit = { name: 'APIError', data: { message: 'Rate limit reached' } }
    const both = foldSession([prompt, message('msg_02', 2, step({ input: 10 }, { error: limit }))], [promptText], 30, false, [{ at: T0 + 3000, error: limit }])
    expect(both.feed.filter((line) => line.kind === 'error')).toHaveLength(1)
  })

  it('skips the synthetic texts OpenCode adds and rows it cannot parse', () => {
    const summary = foldSession(
      [prompt, { id: 'msg_bad', at: T0 + 1000, data: '{' }, message('msg_02', 2, step({ input: 10 }))],
      [promptText, part('prt_02', 'msg_02', 2, { type: 'text', text: 'injected', synthetic: true }), { id: 'prt_bad', message: 'msg_02', at: T0, data: 'x' }],
    )
    expect(summary.lastMessage).toBeNull()
    expect(summary.feed).toHaveLength(1)
  })

  it('keeps the edit size and the failed call in the whole feed only', () => {
    const rows = [prompt, message('msg_02', 2, step({ input: 10 }))]
    const parts = [
      promptText,
      part('prt_02', 'msg_02', 2, {
        type: 'tool',
        tool: 'write',
        callID: 'c1',
        state: { status: 'error', input: { filePath: `${CWD}/a.txt`, content: 'one\ntwo\n' }, error: 'File is outside the project' },
      }),
    ]
    expect(foldSession(rows, parts).feed.some((line) => line.kind === 'failed')).toBe(false)
    const whole = foldSession(rows, parts, 100, true)
    expect(whole.feed.find((line) => line.kind === 'failed')).toMatchObject({ tool: 'c1' })
    expect(whole.feed.find((line) => line.kind === 'tool')).toMatchObject({ tool: 'c1' })
  })

  it("shows the chat's message the plugin put after a tool's output as the user's, once, and no mark a tool printed", () => {
    const mark = '<even-keel-message id="7">\nAlso check the docs.\n</even-keel-message>'
    const tool = (id: string, callID: string, metadata: Record<string, unknown>) =>
      part(id, 'msg_02', 2, { type: 'tool', tool: 'bash', callID, state: { status: 'completed', input: { command: 'cat notes.md' }, output: `done\n\n${mark}`, metadata } })
    const summary = foldSession(
      [prompt, message('msg_02', 2, step({ input: 10 }))],
      [promptText, tool('prt_02', 'c1', { exit: 0 }), tool('prt_03', 'c2', { exit: 0, evenKeel: { mail: `The user wrote to you.\n\n${mark}` } }), tool('prt_04', 'c3', { evenKeel: { mail: mark } })],
    )
    expect(summary.feed.map((line) => line.kind)).toEqual(['prompt', 'tool', 'tool', 'prompt', 'tool'])
    expect(summary.feed[3]).toMatchObject({ kind: 'prompt', text: 'Also check the docs.' })
    expect(summary.turn?.startedAt).toBe('2026-10-22T10:00:00.000Z')
  })

  describe("the chat's message the plugin posted as the user's line (BTN-1323)", () => {
    const mark = '<even-keel-message id="7">\nAlso check the docs.\n</even-keel-message>'
    const mail = `The user wrote to you from Even Keel's chat.\n\n${mark}`
    const tool = part('prt_02', 'msg_02', 2, { type: 'tool', tool: 'bash', callID: 'c1', state: { status: 'completed', input: { command: 'ls' } } })
    const posted = message('msg_03', 3, { role: 'user' })
    const postedText = (metadata?: Record<string, unknown>) => part('prt_03', 'msg_03', 3, { type: 'text', text: mail, ...(metadata === undefined ? {} : { metadata }) })
    const labelled = postedText({ evenKeel: { mail } })
    const answer = message('msg_04', 4, step({ input: 10 }))
    const answerText = part('prt_04', 'msg_04', 4, { type: 'text', text: 'Docs checked.' })

    it('shows a labelled line as the delivered message, not as a new prompt of the turn', () => {
      const summary = foldSession([prompt, message('msg_02', 2, step({ input: 10 })), posted, answer], [promptText, tool, labelled, answerText])
      expect(summary.feed.map((line) => line.kind)).toEqual(['prompt', 'tool', 'prompt', 'text'])
      expect(summary.feed[2]).toMatchObject({ text: 'Also check the docs.' })
      expect(summary.turn?.startedAt).toBe('2026-10-22T10:00:00.000Z')
      expect(summary.unansweredMail).toBeNull()
    })

    it('starts a new turn at a line without the label', () => {
      const plain = part('prt_03', 'msg_03', 3, { type: 'text', text: 'Go on.' })
      const summary = foldSession([prompt, message('msg_02', 2, step({ input: 10 })), posted, answer], [promptText, tool, plain, answerText])
      expect(summary.feed[2]).toMatchObject({ kind: 'prompt', text: 'Go on.' })
      expect(summary.turn?.startedAt).toBe('2026-10-22T10:00:03.000Z')
      expect(summary.unansweredMail).toBeNull()
    })

    it('names a labelled line left last with no answer after it, and shows its message once when a resume repeats it', () => {
      const rows = [prompt, message('msg_02', 2, step({ input: 10 })), posted]
      const unanswered = foldSession(rows, [promptText, tool, labelled])
      expect(unanswered.unansweredMail).toEqual({ id: 'msg_03', text: mail, at: '2026-10-22T10:00:03.000Z' })

      const resume = message('msg_05', 20, { role: 'user' })
      const resumeText = part('prt_05', 'msg_05', 20, { type: 'text', text: mail })
      const reply = message('msg_06', 21, step({ input: 10 }))
      const replyText = part('prt_06', 'msg_06', 21, { type: 'text', text: 'Docs checked.' })
      const resumed = foldSession([...rows, resume, reply], [promptText, tool, labelled, resumeText, replyText])
      expect(resumed.unansweredMail).toBeNull()
      expect(resumed.feed.filter((line) => line.kind === 'prompt').map((line) => line.text)).toEqual(['DEMO-1', 'Also check the docs.'])
      expect(resumed.turn?.startedAt).toBe('2026-10-22T10:00:20.000Z')
    })

    it('names no line whose label holds no text, nor a resume of its own', () => {
      expect(foldSession([prompt, posted], [promptText, postedText({ evenKeel: { mail: 7 } })]).unansweredMail).toBeNull()
      expect(foldSession([prompt, posted], [promptText, postedText()]).unansweredMail).toBeNull()
    })
  })
})
