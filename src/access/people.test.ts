import { describe, expect, it } from 'vitest'
import { memoryDatabase } from '../storage/memory.js'
import { AccessBook } from './book.js'
import { People } from './people.js'
import { tokensOf } from './store.js'

const LAST_OWNER = { notice: { code: 'auth.lastOwner' } }

describe('the people of the hub (BTN-2299)', () => {
  it('starts with one owner; a person added owns nothing and has no role', async () => {
    const people = await People.load(await memoryDatabase())
    expect(people.list()).toMatchObject([{ id: people.owner, name: 'Owner', owner: true }])
    const jane = await people.add('Jane Doe')
    expect(people.rightsOf(jane.id)).toEqual({ person: jane.id, owner: false, roles: new Map() })
    expect(people.rightsOf('nobody')).toMatchObject({ person: null, owner: false })
  })

  it('keeps the people, the owners and the roles by project across a load', async () => {
    const db = await memoryDatabase()
    const people = await People.load(db)
    const jane = await people.add('Jane Doe')
    const john = await people.add('John Doe')
    await people.setRole(jane.id, 'a', 'viewer')
    await people.setRole(jane.id, 'a', 'lead')
    await people.setRole(jane.id, 'b', 'participant')
    await people.setRole(jane.id, 'c', 'viewer')
    await people.setRole(jane.id, 'c', null)
    await people.setOwner(john.id, true)
    const again = await People.load(db)
    expect(again.list().map((person) => [person.name, person.owner]).sort()).toEqual([['Jane Doe', false], ['John Doe', true], ['Owner', true]])
    for (const each of [people, again]) expect(each.rightsOf(jane.id).roles).toEqual(new Map([['a', 'lead'], ['b', 'participant']]))
    expect(again.owner).toBe(people.owner)
  })

  it('never lets the last owner go, by removal or by losing the hub', async () => {
    const db = await memoryDatabase()
    const people = await People.load(db)
    const first = people.owner
    const jane = await people.add('Jane Doe')
    await people.setRole(jane.id, 'a', 'lead')
    await expect(people.remove(first)).rejects.toMatchObject(LAST_OWNER)
    await expect(people.setOwner(first, false)).rejects.toMatchObject(LAST_OWNER)
    expect(people.find(first)).toMatchObject({ owner: true })

    await people.setOwner(jane.id, true)
    await people.remove(first)
    expect(people.owner).toBe(jane.id)
    await expect(people.setOwner(jane.id, false)).rejects.toMatchObject(LAST_OWNER)
    // The next start makes no new owner beside her.
    expect((await People.load(db)).list()).toMatchObject([{ id: jane.id, owner: true }])
  })

  it('leaves one of two owners when both are removed at once', async () => {
    const people = await People.load(await memoryDatabase())
    const jane = await people.add('Jane Doe')
    await people.setOwner(jane.id, true)
    const done = await Promise.allSettled([people.remove(people.owner), people.remove(jane.id)])
    expect(done.map((each) => each.status).sort()).toEqual(['fulfilled', 'rejected'])
    expect(people.list()).toHaveLength(1)
  })
})

describe("a person's devices follow their rights (BTN-2299)", () => {
  async function bookOf() {
    const db = await memoryDatabase()
    const closed: string[][] = []
    const book = await AccessBook.load(db, { revoked: (ids) => closed.push(ids) })
    const jane = await book.people.add('Jane Doe')
    const owner = await book.signIn({ device: 'Firefox on Linux', address: '192.0.2.1', keyMark: null })
    const phone = await book.signIn({ person: jane.id, device: 'Safari on iPhone', address: '192.0.2.2', keyMark: null })
    return { db, book, closed, jane, owner, phone }
  }

  it("a new role reaches the device signed in before it, and closes that person's open pages alone", async () => {
    const { book, closed, jane, owner, phone } = await bookOf()
    await book.people.setRole(jane.id, 'a', 'participant')
    expect(book.rightsOf(book.find(phone.secret)!).roles).toEqual(new Map([['a', 'participant']]))
    expect(book.rightsOf(owner.token)).toMatchObject({ owner: true })
    expect(closed).toEqual([[phone.token.id]])
  })

  it('a person removed is signed out everywhere, in the memory and in the database', async () => {
    const { db, book, closed, jane, owner, phone } = await bookOf()
    await book.people.remove(jane.id)
    expect(book.find(phone.secret)).toBeUndefined()
    expect(book.find(owner.secret)).toBeDefined()
    expect(book.rightsOf(phone.token)).toMatchObject({ person: null })
    expect(await tokensOf(db, jane.id)).toEqual([])
    expect(closed).toEqual([[phone.token.id]])
  })

  it("signs out one's own other devices only, and another person's device by its id never", async () => {
    const { book, jane, owner, phone } = await bookOf()
    const tablet = await book.signIn({ person: jane.id, device: 'Chrome on Android', address: '192.0.2.3', keyMark: null })
    expect(await book.revokeOthers(phone.token.id)).toBe(1)
    expect(book.find(tablet.secret)).toBeUndefined()
    expect(await book.revoke(owner.token.id, jane.id)).toBe(false)
    expect(book.devices(book.person).map((token) => token.id)).toEqual([owner.token.id])
  })
})
