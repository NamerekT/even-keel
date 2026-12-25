// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RunningCommand } from '../../../src/sessions/feed.js'
import type { FeedLine, Turn } from '../../../src/sessions/transcript.js'
import type { SessionView } from '../../../src/state.js'
import { t } from '../i18n/index.js'
import { LOADER_MS } from '../ui/loaderPhase.js'
import { TranscriptWindow } from './TranscriptWindow.js'
import type { ChatTarget } from './transcriptProps.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
Object.defineProperties(HTMLElement.prototype, {
  showPopover: { configurable: true, value() {} },
  hidePopover: { configurable: true, value() {} },
})
vi.mock('./chatDraft.js', async (original) => ({
  ...await original<typeof import('./chatDraft.js')>(),
  readDraft: async () => null,
  writeDraft: async () => {},
}))

const transcript = vi.fn()
const command = vi.fn()
let changed: () => void = () => {}
vi.mock('../live/context.js', () => ({
  useLive: () => ({
    state: { sessions: [], mailbox: {}, diffs: {}, context: { warn: 50, danger: 90 } },
    transcript, command, deliver: async () => {}, session: async () => null, read: async () => [],
    sentFileUrl: () => '/file.png', imageUrl: () => '/image.png', sharedUrl: () => '/shared.png',
    onTranscript: (_id: string, listener: () => void) => { changed = listener; return () => {} },
  }),
}))

const at = '2026-12-10T10:00:00.000Z'
const call = (tool: string): FeedLine => ({ kind: 'tool', at, text: `Bash ${tool}`, tool, name: 'Bash', subject: tool, detail: `run ${tool}` })
const text = (words: string): FeedLine => ({ kind: 'text', at, text: words })
const server: RunningCommand = { tool: 'server', background: 'b1' }
const watch: RunningCommand = { tool: 'watch', background: 'b2' }
const tests: RunningCommand = { tool: 'tests' }
const running = (tool: string): Turn => ({ startedAt: at, tool: `Bash ${tool}`, queued: [] }) as unknown as Turn

let root: Root
let host: HTMLElement
beforeEach(() => {
  command.mockReset().mockResolvedValue(undefined)
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  document.body.innerHTML = ''
})

interface Scene {
  lines: FeedLine[]
  commands: RunningCommand[]
  turn?: Turn
  background?: { command: string | null }
  lamp?: SessionView['lamp']
  delivering?: boolean
}

function read(scene: Scene) {
  transcript.mockResolvedValue({ lines: scene.lines, turn: scene.turn ?? null, commands: scene.commands })
}

async function open(scene: Scene) {
  read(scene)
  const session = {
    task: 'BTN-1', sessionId: 'session-1', agent: 'claude', model: 'haiku', effort: null, cwd: '/work', branch: 'btn-1/task',
    lamp: scene.lamp ?? 'working', checkpoint: false, waitingFor: null, startupDialog: null, hungSince: null, asking: false, ask: null,
    apiError: null, apiErrorKind: null, startedAt: at, lastActivityAt: at, contextTokens: 1000, contextWindow: 200_000, cache: null,
    tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, stage: null, action: null, feed: [], remoteUrl: null,
    remoteOff: null, account: null, background: scene.background ?? null,
  } as unknown as SessionView
  const chat: ChatTarget = {
    project: 'project-1', task: 'BTN-1', session, aside: false, renews: false, scale: { warn: 50, danger: 90 },
    answeredAt: scene.delivering === true ? new Date().toISOString() : null, delivering: scene.delivering ?? false, handover: null,
  }
  await act(async () => root.render(createElement(TranscriptWindow, { sessionId: 'session-1', account: null, live: true, chat, task: { key: 'BTN-1', title: 'Tests', project: 'project-1' }, onClose: () => {} })))
  for (const ms of [LOADER_MS.in, LOADER_MS.stay, 0, LOADER_MS.out]) await act(async () => { await new Promise((done) => setTimeout(done, ms + 10)) })
}

const inFeed = () => [...host.querySelectorAll('.transcript__scroll .command-stop')].map((each) => each.closest('[data-call]')?.getAttribute('data-call'))
const inTurn = () => host.querySelector<HTMLButtonElement>('.transcript__turn .command-stop')
const turnText = () => host.querySelector('.transcript__turn-text')?.textContent

describe('one "Stop the command" for each running command (BTN-2143)', () => {
  const beside = [call('server'), text('Now the tests.'), call('tests')]

  it("the turn's command has it in the turn line alone, one in the background beside it in its row", async () => {
    await open({ lines: beside, commands: [server, tests], turn: running('tests') })
    expect(inTurn()).not.toBeNull()
    expect(inFeed()).toEqual(['server'])
  })

  it('the background command the turn waits for has it in the turn line alone, its row still under the folded group', async () => {
    await open({ lines: [call('server'), call('done')], commands: [server], background: { command: 'run server' } })
    expect(inTurn()).not.toBeNull()
    expect(inFeed()).toEqual([])
    expect(host.querySelector('.transcript__scroll [data-call="server"]')).not.toBeNull()
  })

  it('the rows keep theirs when the turn line cannot tell which command it waits for', async () => {
    await open({ lines: [call('server'), text('And the watcher.'), call('watch')], commands: [server, watch], background: { command: null } })
    expect(turnText()).toBe(t.session.chat.background(null))
    expect(inTurn()).toBeNull()
    expect(inFeed()).toEqual(['server', 'watch'])
  })

  it('the rows keep theirs while the turn line is not drawn: an answer on its way, a turn that is over', async () => {
    await open({ lines: beside, commands: [server, tests], turn: running('tests'), delivering: true })
    expect(turnText()).toBeUndefined()
    expect(inFeed()).toEqual(['server', 'tests'])
    await open({ lines: beside, commands: [server], lamp: 'finished' })
    expect(turnText()).toBeUndefined()
    expect(inFeed()).toEqual(['server'])
  })

  it('the turn line itself says the command is being stopped, until it has ended', async () => {
    await open({ lines: beside, commands: [server, tests], turn: running('tests') })
    expect(turnText()).toBe(t.session.chat.running('Bash tests'))
    await act(async () => inTurn()!.click())
    expect(command).toHaveBeenCalledWith('session/command/stop', { sessionId: 'session-1', tool: 'tests', title: 'tests' })
    expect(turnText()).toBe(t.session.chat.stopping('Bash tests'))
    expect(inTurn()!.getAttribute('aria-disabled')).toBe('true')
    expect(inFeed()).toEqual(['server'])
    await act(async () => inTurn()!.click())
    expect(command).toHaveBeenCalledTimes(1)
    read({ lines: [], commands: [server], turn: { startedAt: at, tool: null, queued: [] } as unknown as Turn })
    await act(async () => changed())
    expect(turnText()).toBe(t.session.chat.thinking)
  })

  it('a refused stop gives the turn line its command back', async () => {
    command.mockRejectedValue(new Error('no'))
    await open({ lines: [call('server')], commands: [server], background: { command: null } })
    await act(async () => inTurn()!.click())
    expect(turnText()).toBe(t.session.chat.background(null))
    expect(inTurn()!.hasAttribute('aria-disabled')).toBe(false)
    expect(host.querySelector('[role="alert"]')).not.toBeNull()
  })
})
