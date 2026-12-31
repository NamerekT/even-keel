import { describe, expect, it } from 'vitest'
import { notice } from '../notice/notice.js'
import { outputError, refusalNotice, startFailure, withTurnError } from './errors.js'
import { foldEvents } from './transcript.js'

const text = 'Error: Model "missing-model" from --model flag is not available.'

describe('Copilot CLI refusals', () => {
  it('reads terminal errors, leaving progress, warnings and successful results alone', () => {
    expect(outputError(`{"type":"session.start"}\n${text}\n`)).toBe(text)
    expect(outputError('Warning: service slow\n')).toBeUndefined()
    expect(outputError(JSON.stringify({ type: 'session.error', data: { message: text } }))).toBeUndefined()
    expect(outputError(`{"type":"result","exitCode":0}\n${text}`)).toBeUndefined()
    expect(refusalNotice('Error: Permission denied')).toBeUndefined()
  })

  it('reads the sign-in refusal by its first line, whatever list follows it', () => {
    // The plain text CLI 1.0.105 prints and exits with when neither a token nor `gh` signs it in.
    const output = [
      'Copilot can be authenticated with GitHub using an OAuth Token or a Fine-Grained Personal Access Token.',
      '',
      'To authenticate, you can use any of the following methods:',
      "  • Start 'copilot' and run the '/login' command",
      '  • Set the COPILOT_GITHUB_TOKEN, GH_TOKEN, or GITHUB_TOKEN environment variable',
      "  • Run 'gh auth login' to authenticate with the GitHub CLI",
      '',
    ].join('\r\n')
    const error = outputError(output)
    expect(error).toBe('Copilot can be authenticated with GitHub using an OAuth Token or a Fine-Grained Personal Access Token.')
    expect(refusalNotice(error!)).toEqual({ code: 'copilot.notSignedIn', params: {} })
    // A live turn's output also had stderr's own line above it.
    expect(outputError(`Error: No authentication information found.\n\n${output}`)).toBe(error)
    expect(outputError(`{"type":"assistant.message","data":{"content":"${output.split('\r\n')[0]}"}}\n{"type":"result","exitCode":0}`)).toBeUndefined()
    const summary = withTurnError(foldEvents(''), { at: '2026-01-01T00:00:00Z', text: error! })
    expect(summary.apiError).toMatchObject({ kind: 'error', notice: { code: 'copilot.notSignedIn' } })
  })

  it('reads the Error lines of a plain-text block that ends the output, advice after them included', () => {
    // The tail CLI 1.0.106 left when the model list did not load under the service (EKR-113).
    const output = [
      '{"type":"session.mcp_server_tools_loaded","data":{"serverName":"plugin_playwright_playwright","toolCount":25},"ephemeral":true}',
      'Error: Failed to load models',
      '',
      'Error: Model catalog request timed out after 30000ms',
      '',
      'Copilot could not connect to the Copilot API to retrieve the list of available models.',
      '',
      'To resolve this, try the following:',
      '  • Check your network connection',
      '  • If you use a proxy, verify that HTTPS_PROXY, HTTP_PROXY and NO_PROXY are set correctly and the proxy is reachable',
      '  • If the problem persists, retry later or contact support',
      '',
    ].join('\n')
    const error = outputError(output)
    expect(error).toBe('Error: Failed to load models\nError: Model catalog request timed out after 30000ms')
    expect(refusalNotice(error!)).toEqual({ code: 'copilot.apiUnreachable', params: {} })
    const summary = withTurnError(foldEvents(''), { at: '2026-01-01T00:00:00Z', text: error! })
    expect(summary.apiError).toMatchObject({ kind: 'error', text: error, notice: { code: 'copilot.apiUnreachable' } })
    expect(summary.feed.at(-1)).toMatchObject({ kind: 'error', text: error })
    expect(outputError(`{"type":"result","exitCode":0}\n${output.split('\n').slice(1).join('\n')}`)).toBeUndefined()
  })

  it('reads a refusal with and without the result line CLI 1.0.114 may write after it', () => {
    const refusal = [
      '{"type":"session.warning","data":{"message":"Policy check failed"}}',
      'Error: Access denied by policy settings (Request ID: 0000:0000)',
      '',
      "Your Copilot CLI policy setting may be preventing access. This can happen when:",
      '  • Your organization has disabled the CLI',
    ]
    const found = 'Error: Access denied by policy settings (Request ID: 0000:0000)'
    expect(outputError(refusal.join('\n'))).toBe(found)
    expect(outputError([...refusal, '{"type":"result","sessionId":"abc","exitCode":1}', ''].join('\r\n'))).toBe(found)
    expect(outputError(`{"type":"result","exitCode":1}\n${found}\n`)).toBe(found)
  })

  it('reports a failed result that says nothing readable, with a notice of the exit code', () => {
    const error = outputError('{"type":"session.start"}\nsomething odd\n{"type":"result","exitCode":2}\n')
    expect(error).toBe('Copilot exited with code 2')
    const summary = withTurnError(foldEvents(''), { at: '2026-01-01T00:00:00Z', text: error! })
    expect(summary.apiError).toMatchObject({ kind: 'error', notice: { code: 'copilot.turnFailed', params: { exitCode: 2 } } })
    expect(startFailure(notice('copilot.startFailed', { task: 'DEMO-1', cwd: '/work/demo' }), '{"type":"result","exitCode":2}', 'copilot').code).toBe('copilot.startFailed')
  })

  it('keeps the error the transcript wrote during the same turn: it tells a limit from a refusal', () => {
    const summary = foldEvents(JSON.stringify({ type: 'session.error', timestamp: '2026-01-02T00:00:01Z', data: { errorType: 'quota', message: 'You have exceeded your monthly quota' } }))
    const failed = { at: '2026-01-02T00:00:02Z', text: 'Copilot exited with code 1' }
    expect(withTurnError(summary, { ...failed, since: Date.parse('2026-01-02T00:00:00Z') })).toBe(summary)
    // A resume refused before it wrote anything: the transcript still ends with an older turn's error.
    expect(withTurnError(summary, { ...failed, since: Date.parse('2026-01-02T00:00:02Z') }).apiError?.text).toBe(failed.text)
  })

  it('leaves an Error line an event came after, and a closing block without one', () => {
    expect(outputError(`Error: MCP server failed\n{"type":"session.idle"}\n`)).toBeUndefined()
    expect(outputError(`{"type":"session.start"}\nCopilot could not connect.\n\n  • Check your network connection\n`)).toBeUndefined()
  })

  it('does not override later transcript activity or mutate the original summary', () => {
    const summary = foldEvents(JSON.stringify({ type: 'assistant.message', timestamp: '2026-01-02T00:00:00Z', data: { content: 'Recovered' } }))
    expect(withTurnError(summary, { at: '2026-01-01T00:00:00Z', text })).toBe(summary)
    const empty = foldEvents('')
    expect(withTurnError(empty, { at: '2026-01-01T00:00:00Z', text }).apiError?.kind).toBe('error')
    expect(empty.apiError).toBeNull()
    expect(empty.feed).toEqual([])
  })
})

describe('startFailure', () => {
  const failure = notice('copilot.startFailed', { task: 'DEMO-1', cwd: 'C:\\work\\demo' })

  it('names a binary spawn cannot find and what to do instead of an empty failure', () => {
    const error = Object.assign(new Error('spawn copilot ENOENT'), { code: 'ENOENT' })
    expect(startFailure(failure, '', 'copilot', error)).toEqual({ ...notice('copilot.binaryMissing', { bin: 'copilot' }), cause: failure, detail: 'spawn copilot ENOENT' })
  })

  it('keeps the start failure with the output, the spawn error when there is none, or a refusal', () => {
    expect(startFailure(failure, 'boom\n', 'copilot')).toEqual({ ...failure, detail: 'boom' })
    expect(startFailure(failure, '', 'copilot', Object.assign(new Error('spawn EACCES'), { code: 'EACCES' }))).toEqual({ ...failure, detail: 'spawn EACCES' })
    expect(startFailure(failure, text, 'copilot')).toEqual(notice('copilot.modelUnavailable', { model: 'missing-model' }))
  })

  it.each([
    'Error: Access denied by policy settings (Request ID: 0000:1111)\n\nSee https://github.com/settings/copilot',
    'Error: Forbidden: unauthorized: not licensed to use Copilot',
  ])('reads Copilot turned off or without a plan as one refusal of the plan: %s (BTN-2729)', (output) => {
    const error = outputError(`{"type":"session.start"}\n${output}\n`)!
    expect(refusalNotice(error)).toEqual(notice('account.copilotOff', {}))
    expect(withTurnError(foldEvents(''), { at: '2026-01-01T00:00:00Z', text: error }).apiError)
      .toMatchObject({ kind: 'plan', notice: { code: 'account.copilotOff' } })
  })
})
