import { describe, expect, it } from 'vitest'
import { PROMPTS } from '../chain/prompts.js'
import { splitUserMessage } from '../chain/user-message.js'
import type { ChatStart } from '../machine/services.js'
import { ABC } from '../storage/database.fixture.js'
import { asksThroughTasks } from '../taskmcp/asks.js'
import { setup, view, type SetupOptions } from './chats.fixture.js'

const LINE = PROMPTS.en.askUser
const asks: SetupOptions['asks'] = (_project, agent) => asksThroughTasks(agent)
const codex = { account: 'codex-work', model: null, effort: null }
const claude = { account: 'global', model: null, effort: null }

type Fixture = Awaited<ReturnType<typeof setup>>
const prompts = (fixture: Fixture) => fixture.calls.filter(([name]) => name !== 'stop').map((call) => (call.at(-1) as ChatStart).prompt)

describe("the line about ask_user in a chat's first prompt (BTN-2179)", { timeout: 120_000 }, () => {
  const within = async (options: SetupOptions, body: (fixture: Fixture) => Promise<void>) => {
    const fixture = await setup(options)
    try {
      await body(fixture)
    } finally {
      await fixture.close()
    }
  }

  it("goes ahead of the user's first message only, which the page still shows apart", () =>
    within({ asks }, async (fixture) => {
      const { id } = await fixture.chats.create(ABC, codex)
      const card = await fixture.chats.send(id, { text: 'Tabs or spaces?', files: [] })
      await fixture.chats.send(id, { text: 'And the width?', files: [] })
      const [first, second] = prompts(fixture)
      expect(splitUserMessage(first!)).toEqual({ handoff: LINE, message: 'Tabs or spaces?' })
      expect(second).toBe('And the width?\n')
      expect(card).toMatchObject({ title: 'Tabs or spaces?', last: { from: 'user', text: 'Tabs or spaces?' } })
    }))

  it('is not there for Claude nor without the tasks server, asked with the own packages of the chat', async () => {
    await within({ asks }, async (fixture) => {
      const { id } = await fixture.chats.create(ABC, claude)
      await fixture.chats.send(id, { text: 'Tabs or spaces?', files: [] })
      expect(prompts(fixture)).toEqual(['Tabs or spaces?\n'])
    })
    const asked: unknown[] = []
    await within({ asks: (...facts) => (asked.push(facts), false) }, async (fixture) => {
      const packages = { 'tasks@even-keel': false }
      const { id } = await fixture.chats.create(ABC, { ...codex, packages })
      await fixture.chats.send(id, { text: 'Tabs or spaces?', files: [] })
      expect(prompts(fixture)).toEqual(['Tabs or spaces?\n'])
      expect(asked).toEqual([[ABC, 'codex', packages]])
    })
  })

  it('is ahead of the hand-over of a chat that goes on in a new session, by the agent of the new chat', () =>
    within({ asks }, async (fixture) => {
      const { id } = await fixture.chats.create(ABC, claude)
      await fixture.chats.send(id, { text: 'Tabs or spaces?', files: [] })
      const onCodex = await fixture.chats.renew(id, { text: 'Go on', files: [] }, codex)
      const early = await fixture.chats.continueEarly(onCodex.id, codex)
      await fixture.chats.send(early.id, { text: 'And then?', files: [] })
      const back = await fixture.chats.continueEarly(early.id, claude)
      await fixture.chats.send(back.id, { text: 'Last one', files: [] })
      const [, renewed, continued, onClaude] = prompts(fixture).map((prompt) => ({ prompt, split: splitUserMessage(prompt) }))
      expect(renewed!.prompt.startsWith(`${LINE}\n\nThis chat goes on`)).toBe(true)
      expect(renewed!.split?.message).toBe('Go on')
      expect(continued!.prompt.startsWith(`${LINE}\n\nThis chat goes on`)).toBe(true)
      expect(continued!.split?.message).toBe('And then?')
      expect(onClaude!.prompt).not.toContain(LINE)
    }))

  it('goes again once with a first message a restart cut off', () =>
    within({ asks }, async (fixture) => {
      const { id } = await fixture.chats.create(ABC, codex)
      await fixture.chats.send(id, { text: 'Tabs or spaces?', files: [] })
      fixture.sessions.push(view(id, `session-${id}`, { cutOff: true }))
      await fixture.chats.send(id, { text: 'Continue', files: [], goOn: true })
      const [first, again] = prompts(fixture)
      expect(again).toBe(first)
      expect(again!.split(LINE)).toHaveLength(2)
    }))
})
