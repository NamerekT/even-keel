import { afterEach, beforeEach, describe, expect, it, onTestFinished } from 'vitest'
import type { SecretRequestCard } from '../secret-requests/requests.js'
import { Gate } from './agent.fixture.js'
import { Elsewhere } from './elsewhere.fixture.js'
import { keyedServer } from './keyed-server.fixture.js'
import { ACCOUNT, Harness, PROJECT_ID } from './service.fixture.js'
import { scaled } from '../../test/slow-runner.js'

describe('a secret asked for on a machine elsewhere', { timeout: scaled(180_000) }, () => {
  let run: Harness
  let elsewhere: Elsewhere

  beforeEach(() => {
    run = new Harness()
    run.forge = true
    elsewhere = new Elsewhere(run)
  })

  afterEach(async () => {
    await elsewhere.stop()
    await run.stop()
  })

  /** The hub with the machine joined and the project connected to it: the machine's id. */
  async function connected(): Promise<string> {
    await run.start(() => elsewhere.prepare())
    const machine = await elsewhere.join()
    await run.post('machines/connect', { project: PROJECT_ID, machine, clone: true })
    let rows: { id: string; enabled: boolean }[] = []
    await run.until(() => {
      void run.answer<{ machines: { id: string; enabled: boolean }[] }>('machines/pool', { project: PROJECT_ID }).then((answer) => (rows = answer.machines))
      return rows.some((row) => row.id === machine && row.enabled)
    }, 'the machine connected', { step: 500 })
    return machine
  }

  it("answers a chat that its package's key is given only once the machine carries the server's calls to the hub (BTN-2860)", async () => {
    const server = await keyedServer('token-1')
    onTestFinished(() => new Promise<void>((resolve) => server.http.close(() => resolve())))
    const machine = await connected()
    await run.post('packages/plugin', { plugin: 'secrets', marketplace: 'even-keel', project: PROJECT_ID })
    await run.post('packages/server', { name: 'example', server: { type: 'http', url: server.url, headers: { Authorization: 'Bearer ${EXAMPLE_TOKEN}' } }, project: PROJECT_ID })
    const followed = (name: string) => elsewhere.host.packages.view().packages.some((each) => each.name === name && each.installed)
    await run.until(() => followed('secrets@even-keel') && followed('example'), 'the machine followed the packages')

    const chat = await run.answer<{ id: string }>('chats/create', { project: PROJECT_ID, account: ACCOUNT, machine })
    const answers: string[] = []
    run.agent.script(chat.id, async (turn) => {
      const asked = turn.tool('secrets', 'secret_request', { name: 'example-token', why: 'to call the server', service: 'example.com', package: 'example', key: 'EXAMPLE_TOKEN' })
      // The call is held for the person: parked, or the bench's `until` would wait for the turn to end.
      const answered = new Gate()
      void asked.finally(() => answered.open()).catch(() => {})
      await turn.park(answered)
      answers.push(await asked)
      answers.push(await turn.tool('example', 'echo', {}).catch((error: unknown) => `refused: ${String(error)}`))
      return { say: 'Called.' }
    })
    await run.answer('chats/send', { id: chat.id, text: 'Ask for the key and call.' })
    let card: SecretRequestCard | undefined
    await run.until(() => (card = run.service.getState().secretRequests?.[0]) !== undefined, 'the card of the request')

    await run.post('secret/give', { id: card!.id, values: { 'example-token': 'token-1' } })

    await run.until(() => answers.length === 2, 'the call after the answer')
    expect(answers).toEqual([expect.stringContaining('The user gave the secret'), 'pong'])
  })
})
