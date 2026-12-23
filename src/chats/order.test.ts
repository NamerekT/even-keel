import { expect, it } from 'vitest'
import { RaisedMoments } from '../sessions/raised.js'
import type { SessionView } from '../state.js'
import { ABC } from '../storage/database.fixture.js'
import { setup, view } from './chats.fixture.js'
import { ProjectChats } from './chats.js'

const MINUTE = 60_000

/** Two chats of ABC at work, the second above the first, as the service watches their sessions. */
async function working() {
  const fixture = await setup()
  const { chats, sessions, raised, tick } = fixture
  const ids: string[] = []
  for (const text of ['One', 'Two']) {
    const { id } = await chats.create(ABC, { account: 'global', model: null, effort: null })
    await chats.send(id, { text, files: [] })
    ids.push(id)
    tick(MINUTE)
  }
  const [first, second] = ids as [string, string]
  /** What the monitor tells of a chat's session `now`: its last event is this very moment. */
  const tell = (id: string, fields: Partial<SessionView> = {}) => {
    const at = tick(MINUTE).toISOString()
    const next = view(id, `session-${id}`, { lamp: 'working', lastActivityAt: at, ...fields })
    sessions.splice(0, sessions.length, ...sessions.filter((each) => each.task !== id), next)
    raised.observe(sessions)
  }
  const order = (of: ProjectChats = chats) => of.list(ABC).map((card) => (card.id === first ? 'first' : 'second'))
  tell(first)
  tell(second)
  return { ...fixture, first, second, tell, order }
}

it('two working chats keep their places whatever they write (BTN-2271)', { timeout: 60_000 }, async () => {
  const { chats, first, second, tell, order, close } = await working()
  try {
    expect(order()).toEqual(['second', 'first'])
    for (const id of [first, second, first]) {
      tell(id)
      expect(order()).toEqual(['second', 'first'])
    }
    const [upper, lower] = chats.list(ABC)
    expect(lower!.lastAt > upper!.lastAt).toBe(true)
  } finally {
    await close()
  }
})

it("a turn's end, the user's message and a question take a chat up (BTN-2271)", { timeout: 60_000 }, async () => {
  const { chats, first, second, tell, order, close } = await working()
  try {
    tell(first, { lamp: 'waiting' })
    expect(order()).toEqual(['first', 'second'])
    tell(second)
    expect(order()).toEqual(['first', 'second'])
    await chats.send(second, { text: 'And the tests?', files: [] })
    expect(order()).toEqual(['second', 'first'])
    tell(first, { asking: true, waitingFor: 'input needed' })
    expect(order()).toEqual(['first', 'second'])
  } finally {
    await close()
  }
})

it('the order is the same after a restart (BTN-2271)', { timeout: 60_000 }, async () => {
  const { deps, db, writes, first, second, tell, order, close } = await working()
  try {
    tell(first, { lamp: 'waiting' })
    tell(first)
    tell(second)
    await writes.settled()
    const raised = await RaisedMoments.open({ db, writes, now: deps.now })
    expect(order(new ProjectChats({ ...deps, raised }))).toEqual(['first', 'second'])
  } finally {
    await close()
  }
})
