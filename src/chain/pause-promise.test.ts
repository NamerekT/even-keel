import { describe, expect, it } from 'vitest'
import { englishOf, notice } from '../notice/notice.js'
import { setup, task, type SetupOptions } from './dispatcher.fixture.js'

const PROMISE = /goes on by itself|retries within an hour/
const refusals = ['account.signedOut', 'account.loginExpired', 'account.copilotOff', 'account.planLapsed', 'machines.accountSignedOut'] as const

// The same refusal is the line of a session's feed and of the Accounts page, where no chain may be paused.
describe('the promise that a chain goes on (BTN-2746)', () => {
  const params = { account: 'john.doe@example.com', machine: 'm-1', name: 'Example box' }

  it.each(refusals)('%s makes none on its own', (code) => {
    expect(englishOf(notice(code, params))).not.toMatch(PROMISE)
  })

  it.each(refusals)('%s makes it as the reason of a Start held paused', async (code) => {
    const { dispatcher } = setup({ blocked: notice(code, params) })
    dispatcher.setTasks('ABC', [task('ABC-1')])
    await dispatcher.start('ABC')
    await dispatcher.idle()

    expect(englishOf(dispatcher.state.active[0]!.error!)).toMatch(PROMISE)
  })

  it.each(refusals)('%s makes it as the reason of a running chain paused', async (code) => {
    const options: SetupOptions = {}
    const { dispatcher } = setup(options)
    dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2')])
    await dispatcher.start('ABC')
    await dispatcher.idle()

    options.blocked = notice(code, params)
    dispatcher.setTasks('ABC', [task('ABC-2')])
    await dispatcher.idle()

    expect(dispatcher.state.active[0]).toMatchObject({ paused: true })
    expect(englishOf(dispatcher.state.active[0]!.error!)).toMatch(PROMISE)
  })
})
