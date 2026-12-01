import { PassThrough } from 'node:stream'
import { describe, expect, it } from 'vitest'
import { answerOnQuestion, COPILOT_QUESTION } from './login.js'

function fakeChild() {
  const child = { stdout: new PassThrough(), stderr: new PassThrough(), stdin: new PassThrough() }
  const written: string[] = []
  child.stdin.on('data', (chunk: Buffer) => written.push(chunk.toString('utf8')))
  return { child, written }
}

const flush = () => new Promise((resolve) => setImmediate(resolve))

describe('the Copilot sign-in of OpenCode answers its question once it is on screen (BTN-1969)', () => {
  it('sends Enter only after the question, once', async () => {
    const { child, written } = fakeChild()
    answerOnQuestion(child, COPILOT_QUESTION)
    child.stdout.write('\u001b[90m┌\u001b[39m  Add credential\n')
    await flush()
    expect(written).toEqual([])
    child.stdout.write('\u001b[?25l\u001b[90m│\u001b[39m\n\u001b[36m◆\u001b[39m  Select GitHub ')
    await flush()
    expect(written).toEqual([])
    child.stdout.write('deployment type\n\u001b[36m│\u001b[39m  \u001b[32m●\u001b[39m GitHub.com \u001b[2m(Public)\u001b[22m\n')
    child.stdout.write('\u001b[J\u001b[32m◇\u001b[39m  Select GitHub deployment type\n')
    await flush()
    expect(written).toEqual(['\r'])
  })

  it('reads the question on stderr too', async () => {
    const { child, written } = fakeChild()
    answerOnQuestion(child, COPILOT_QUESTION)
    child.stderr.write('◆  Select GitHub deployment type\n')
    await flush()
    expect(written).toEqual(['\r'])
  })
})
