import { describe, expect, it } from 'vitest'
import { RolloutFold } from '../codex/rollout.js'
import { foldEvents } from '../copilot/transcript.js'
import { foldSession } from '../opencode/transcript.js'
import { changeMachineOf, type MachineMark } from './marks.js'
import { TranscriptFold } from './transcript.js'

describe('the line CHANGE MACHINE: (BTN-2513)', () => {
  it.each<[string, MachineMark]>([
    ['CHANGE MACHINE: Windows — the installer runs only there', { to: 'Windows', why: 'the installer runs only there' }],
    ['CHANGE MACHINE: Windows – the installer', { to: 'Windows', why: 'the installer' }],
    ['CHANGE MACHINE: Windows - the installer', { to: 'Windows', why: 'the installer' }],
    ['CHANGE MACHINE: Windows -- the installer', { to: 'Windows', why: 'the installer' }],
    ['CHANGE MACHINE: Windows—the installer', { to: 'Windows', why: 'the installer' }],
    ['CHANGE MACHINE: Office-PC - needs the scanner - and its driver', { to: 'Office-PC', why: 'needs the scanner - and its driver' }],
    ['CHANGE MACHINE: Office-PC', { to: 'Office-PC', why: '' }],
    ['CHANGE MACHINE: Windows.', { to: 'Windows', why: '' }],
    ['CHANGE MACHINE:', { to: '', why: '' }],
    ['CHANGE MACHINE: — no idea where', { to: '', why: 'no idea where' }],
    ['**CHANGE MACHINE:** Windows — the installer', { to: 'Windows', why: 'the installer' }],
    ['**CHANGE MACHINE: Windows — the installer**', { to: 'Windows', why: 'the installer' }],
    ['`CHANGE MACHINE: Windows — the installer`', { to: 'Windows', why: 'the installer' }],
    ['CHANGE MACHINE: `Office-PC` — runs `setup.exe`', { to: 'Office-PC', why: 'runs `setup.exe`' }],
    ['CHANGE MACHINE: **Windows** — the installer', { to: 'Windows', why: 'the installer' }],
    ['CHANGE MACHINE: «Рабочий ПК» — установщик собирается только там', { to: 'Рабочий ПК', why: 'установщик собирается только там' }],
    ['Not here.\n\nCHANGE MACHINE: macOS — signing\n\n', { to: 'macOS', why: 'signing' }],
  ])('%j', (text, mark) => {
    expect(changeMachineOf(text)).toEqual(mark)
  })

  it.each(['CHANGE MACHINE: Windows — first\nAnd a word after.', 'I would CHANGE MACHINE: Windows', 'NO CHANGES: done', 'change machine: Windows'])('is not %j', (text) => {
    expect(changeMachineOf(text)).toBeNull()
  })

  const SAID = 'Not here.\nCHANGE MACHINE: Windows — the installer'
  const MARK = { to: 'Windows', why: 'the installer' }
  const at = '2026-12-26T09:00:00.000Z'

  it('is read from a Claude session, until a call or a word to it', () => {
    const said = (...content: object[]) => JSON.stringify({ type: 'assistant', timestamp: at, message: { id: 'm1', role: 'assistant', model: 'claude-opus-5-6', content } })
    const folded = (...lines: string[]) => {
      const fold = new TranscriptFold()
      for (const line of lines) fold.push(line)
      return fold.summary()
    }
    const text = { type: 'text', text: SAID }
    expect(folded(said(text)).changeMachine).toEqual(MARK)
    expect(folded(said({ type: 'text', text: 'Done.' }))).not.toHaveProperty('changeMachine')
    expect(folded(said(text, { type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'git status' } }))).not.toHaveProperty('changeMachine')
    expect(folded(said(text), JSON.stringify({ type: 'user', timestamp: at, message: { role: 'user', content: 'Go on.' } }))).not.toHaveProperty('changeMachine')
  })

  it('is read from a Codex rollout, until a word to it', () => {
    const item = (value: object) => JSON.stringify({ timestamp: at, type: 'event_msg', payload: { type: 'item_completed', item: value } })
    const fold = new RolloutFold()
    fold.push(item({ type: 'AgentMessage', content: [{ type: 'Text', text: SAID }], phase: 'final_answer' }))
    expect(fold.summary().changeMachine).toEqual(MARK)
    fold.push(item({ type: 'UserMessage', content: [{ type: 'text', text: 'Go on.', text_elements: [] }] }))
    expect(fold.summary()).not.toHaveProperty('changeMachine')
  })

  it("is read from Copilot's events, until a word to it", () => {
    const event = (type: string, data: object) => JSON.stringify({ type, data, id: type, timestamp: at, parentId: null })
    const said = event('assistant.message', { messageId: 'm1', model: 'gpt-6-luna', content: SAID, toolRequests: [] })
    expect(foldEvents(said).changeMachine).toEqual(MARK)
    expect(foldEvents([said, event('user.message', { content: 'Go on.' })].join('\n'))).not.toHaveProperty('changeMachine')
  })

  it("is read from OpenCode's rows, until a word to it", () => {
    const message = (id: string, role: string) => ({ id, at: Date.parse(at), data: JSON.stringify({ role, providerID: 'opencode', modelID: 'big-pickle' }) })
    const part = (id: string, owner: string, text: string) => ({ id, message: owner, at: Date.parse(at), data: JSON.stringify({ type: 'text', text }) })
    const said = [message('msg_01', 'assistant')]
    expect(foldSession(said, [part('prt_01', 'msg_01', SAID)]).changeMachine).toEqual(MARK)
    expect(foldSession([...said, message('msg_02', 'user')], [part('prt_01', 'msg_01', SAID), part('prt_02', 'msg_02', 'Go on.')])).not.toHaveProperty('changeMachine')
  })
})
