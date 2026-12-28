import { describe, expect, it } from 'vitest'
import { answerLine, organizationIn } from './debug-log.js'

const ORG = '11111111-2222-4333-8444-555555555555'
const ANSWER = '{"duration_api_ms":8,"is_error":false,"result":"ok","type":"result"}'
/** What CLI 2.1.358 printed under `ANTHROPIC_LOG=debug`, cut to the response's blocks. */
const printed = (org = ORG) => `[log_6b29d5] sending request {
  method: "post",
  headers: {
    authorization: "***",
  },
}
[log_6b29d5] response start {
  url: "https://api.anthropic.com/v1/messages?beta=true",
  status: 200,
  headers: {
    "anthropic-organization-id": "${org}",
    connection: "keep-alive",
  },
}
response 200 https://api.anthropic.com/v1/messages?beta=true Headers {
  "content-type": "text/event-stream",
  "anthropic-organization-id": "${org}",
} ReadableStream { locked: false, state: 'readable', supportsBYOB: false }
${ANSWER}
`

describe('the debug log of a turn (BTN-2679)', () => {
  it('names the organization of the response headers', () => {
    expect(organizationIn(printed())).toBe(ORG)
  })

  it('reads the quoting of the CLI on Node, on Windows line ends too', () => {
    expect(organizationIn(`Headers {\r\n  'anthropic-organization-id': '${ORG.toUpperCase()}',\r\n}\r\n`)).toBe(ORG)
  })

  it('knows no organization without the header, with two of them, or from the answer’s own words', () => {
    expect(organizationIn(ANSWER)).toBeUndefined()
    expect(organizationIn(printed() + printed('99999999-2222-4333-8444-555555555555'))).toBeUndefined()
    expect(organizationIn(`{"result":"\\"anthropic-organization-id\\": \\"${ORG}\\""}`)).toBeUndefined()
  })

  it('leaves the answer alone of the whole output', () => {
    expect(answerLine(printed())).toBe(ANSWER)
    expect(answerLine(`${ANSWER}\n`)).toBe(ANSWER)
  })

  it('gives nothing of a log that ends with no answer, and the whole of other output', () => {
    expect(answerLine(printed().replace(ANSWER, ''))).toBe('')
    expect(answerLine('Error: no such model\n')).toBe('Error: no such model')
  })
})
