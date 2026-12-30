import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Harness } from './service.fixture.js'
import { scaled } from '../../test/slow-runner.js'

const TOKEN = 'sk-ant-oat01-FAKE0000000000000000000000000000-example'
const ORG = 'aaaaaaaa-1111-4222-8333-444444444444'
const spend = { model: null, tokens: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 }, cost: 0, durationMs: 1 }

describe('a long token added from the page', { timeout: scaled(60_000) }, () => {
  let run: Harness

  beforeEach(() => {
    run = new Harness()
  })

  afterEach(async () => {
    await run.stop()
  })

  it('is refused when its check turn tells another organization than the picked folder’s (BTN-2679)', async () => {
    let told = 'bbbbbbbb-1111-4222-8333-444444444444'
    run.agent.oneTurn = async (_home, turn) => {
      turn.organization?.(told)
      return { text: 'ok', spend }
    }
    const folder = join(run.dir, 'accounts', 'john')
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, '.claude.json'), JSON.stringify({ oauthAccount: { accountUuid: 'uuid-john', organizationUuid: ORG } }))
    await run.start()
    expect((await run.refused('account/token', { name: '', token: TOKEN, sameAs: 'john' })).code).toBe('account.tokenOtherAccount')
    told = ORG
    await run.post('account/token', { name: '', token: TOKEN, sameAs: 'john' })
    const settings = JSON.parse(readFileSync(join(folder, 'settings.json'), 'utf8')) as { env: Record<string, string> }
    expect(settings.env).toMatchObject({ CLAUDE_CODE_OAUTH_TOKEN: TOKEN })
  })

  it('of an account already here is kept only once said to go to its folder (BTN-2711)', async () => {
    run.agent.oneTurn = async (_home, turn) => {
      turn.organization?.(ORG)
      return { text: 'ok', spend }
    }
    const folder = join(run.dir, 'accounts', 'john')
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, '.claude.json'), JSON.stringify({ oauthAccount: { accountUuid: 'uuid-john', organizationUuid: ORG } }))
    await run.start()
    const refused = await run.refused('account/token', { name: 'Spare', token: TOKEN })
    expect(refused).toMatchObject({ code: 'account.tokenAccountHere', params: { folder: 'john' } })
    await run.post('account/token', { name: 'Spare', token: TOKEN, sameAs: 'john' })
    const settings = JSON.parse(readFileSync(join(folder, 'settings.json'), 'utf8')) as { env: Record<string, string> }
    expect(settings.env).toMatchObject({ CLAUDE_CODE_OAUTH_TOKEN: TOKEN })
  })
})
