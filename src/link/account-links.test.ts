import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openDatabase } from '../storage/database.js'
import { setStateValue } from '../storage/service-state.js'
import { AccountLinks, linkRefusal, outgrown } from './account-links.js'

describe("the links of a machine's account folders to the hub's (EKR-170)", () => {
  let db: PGlite

  beforeAll(async () => {
    db = await openDatabase(undefined)
  }, 30_000)

  afterAll(async () => {
    await db.close()
  })

  it('keeps one hub folder a machine folder across a load, a new link of either replacing the old one', async () => {
    const links = new AccountLinks(db)
    await links.load()
    await links.link('m1', 'hub-a', 'there-1')
    await links.link('m1', 'hub-b', 'there-1')
    await links.link('m1', 'hub-c', 'there-2')
    await links.link('m1', 'hub-c', 'there-3')
    await links.link('m2', 'hub-a', 'there-1')
    const again = new AccountLinks(db)
    await again.load()
    expect(again.of('m1')).toEqual({ 'hub-b': 'there-1', 'hub-c': 'there-3' })
    expect(again.hubOf('m1', 'there-1')).toBe('hub-b')
    expect(again.of('m2')).toEqual({ 'hub-a': 'there-1' })
  })

  it('drops the link of a folder unlinked or gone from the machine', async () => {
    const links = new AccountLinks(db)
    await links.load()
    await links.unlink('m1', 'there-3')
    expect(links.of('m1')).toEqual({ 'hub-b': 'there-1' })
    expect(await links.keep('m2', ['other'])).toEqual(['there-1'])
    expect(await links.keep('m1', ['there-1'])).toEqual([])
    const again = new AccountLinks(db)
    await again.load()
    expect(again.of('m2')).toEqual({})
    expect(again.of('m1')).toEqual({ 'hub-b': 'there-1' })
  })

  it('drops a link outgrown, marking the folder with its hub folder until it is linked or unlinked again (EKR-202)', async () => {
    const links = new AccountLinks(db)
    await links.load()
    await links.link('m3', 'hub-a', 'there-1')
    await links.link('m3', 'hub-b', 'there-2')
    await links.outgrow('m3', 'there-1')
    expect(links.of('m3')).toEqual({ 'hub-b': 'there-2' })
    expect(links.outgrownOf('m3', 'there-1')).toBe('hub-a')
    expect(links.outgrownOf('m3', 'there-2')).toBeUndefined()
    await links.unlink('m3', 'there-1')
    expect(links.outgrownOf('m3', 'there-1')).toBeUndefined()
    await links.outgrow('m3', 'there-2')
    await links.link('m3', 'hub-c', 'there-2')
    expect(links.outgrownOf('m3', 'there-2')).toBeUndefined()
    const again = new AccountLinks(db)
    await again.load()
    expect(again.of('m3')).toEqual({ 'hub-c': 'there-2' })
  })

  it('reads a value of another shape as no links', async () => {
    await setStateValue(db, 'machines.accountLinks', ['m1'])
    const links = new AccountLinks(db)
    await links.load()
    expect(links.of('m1')).toEqual({})
  })
})

describe('linkRefusal (EKR-170)', () => {
  it('refuses another agent', () => {
    expect(linkRefusal({ agent: 'claude', email: null }, { agent: 'codex', email: null })).toBe('machines.linkOtherAgent')
  })

  it('refuses two e-mails or two claude.ai accounts both known and not the same', () => {
    expect(linkRefusal({ agent: 'codex', email: 'john.doe@example.com' }, { agent: 'codex', email: 'jane.doe@example.com' })).toBe('machines.linkOtherAccount')
    expect(linkRefusal({ agent: 'claude', account: 'u-1', email: null }, { agent: 'claude', account: 'u-2', email: null })).toBe('machines.linkOtherAccount')
  })

  it('links one side of nothing known, the same e-mail in another case, and two keys of other prints', () => {
    expect(linkRefusal({ agent: 'claude', email: 'john.doe@example.com' }, { agent: 'claude', email: null })).toBeNull()
    expect(linkRefusal({ agent: 'codex', email: 'John.Doe@example.com' }, { agent: 'codex', email: 'john.doe@example.com' })).toBeNull()
    expect(linkRefusal({ agent: 'copilot', email: null, keyPrint: 'p-1' }, { agent: 'copilot', email: null, keyPrint: 'p-2' })).toBeNull()
  })
})

describe('outgrown (EKR-202)', () => {
  const hub = { main: { agent: 'claude', account: 'u-1', email: 'john.doe@example.com' }, bedrock: { agent: 'claude', email: null } }

  it('names the links whose folder there is signed in to another account now', () => {
    const there = { resigned: { agent: 'claude', account: 'u-2', email: 'jane.doe@example.com' }, cloud: { agent: 'claude', email: null } }
    expect(outgrown({ main: 'resigned', bedrock: 'cloud' }, hub, there)).toEqual({ main: 'resigned' })
  })

  it('keeps a link whose either side knows no account, or whose sides are not read', () => {
    const there = { token: { agent: 'claude', email: null }, same: { agent: 'claude', account: 'u-1', email: 'John.Doe@example.com' } }
    expect(outgrown({ main: 'token', bedrock: 'same', gone: 'unread' }, hub, there)).toEqual({})
    expect(outgrown({ main: 'same' }, hub, there)).toEqual({})
  })
})
