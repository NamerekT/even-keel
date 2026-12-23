import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { CLAUDE } from '../claude/name.js'
import { StartedPackages } from '../packages/started.js'
import { replyPrompt } from '../sessions/ask.js'
import { ChatSessions } from '../sessions/chat-sessions.js'
import { ResumeHolds } from '../sessions/holds.js'
import { wireAgentStatus } from './accounts.js'
import { transcriptPartOf, wireMachineChats, type MachineChatsContext } from './machine-chats.js'

const chat = 'chat-123456abcdef'
const session = { sessionId: 'session-1', account: 'global', cwd: '/project' }
const home = { key: session.account, agent: CLAUDE }
const start = { prompt: 'Continue', model: null, effort: null }

const bridge = { package: 'agent-bridge@even-keel', dir: '/cache/agent-bridge', name: 'agent-bridge', marketplace: 'ek-1', marketplaceFile: '/cache/m.json', servers: ['memory'] }
const huly = { ...bridge, package: 'huly@even-keel', dir: '/cache/huly', name: 'huly', servers: ['huly'] }
const set = {
  plugins: [bridge, huly],
  mcp: [{ name: 'huly', plugin: 'huly', url: 'http://127.0.0.1:4748/mcp/project/huly@even-keel@b/huly' }],
}
const CHAT_SETTINGS = '{"promptCacheTtl":"1h","enabledPlugins":{"own@market":false}}'

/** `status` is the daemon's: `shell` — a turn that waits on a background command, which the chain takes for busy. */
function setup(status: 'idle' | 'busy' | 'shell', question?: string, hung = false, agent = CLAUDE, config: Record<string, unknown> = {}) {
  const holds = new ResumeHolds()
  const monitor = { holds, handoff: () => session }
  const liveView = () => ({ sessionId: session.sessionId, ask: question ? { id: question } : null, hungSince: hung ? '2026-11-20T10:00:00Z' : null })
  const agents = [{ sessionId: session.sessionId, status }]
  const agentStatus = wireAgentStatus({ agents, liveView, monitor } as unknown as Parameters<typeof wireAgentStatus>[0])
  const reply = vi.fn<() => Promise<string | null>>().mockResolvedValue(null)
  const toldInbox = vi.fn<() => Promise<boolean>>().mockResolvedValue(false)
  const typedIn = vi.fn<() => Promise<boolean>>().mockResolvedValue(false)
  const approved = vi.fn<() => boolean>().mockReturnValue(false)
  const heard = new Set<string>()
  const mailbox = { listens: (sessionId: string) => heard.has(sessionId), post: vi.fn(), listen: (sessionId: string) => heard.add(sessionId) }
  const stopIn = vi.fn()
  const resumeIn = vi.fn().mockResolvedValue(session.sessionId)
  const launchIn = vi.fn().mockResolvedValue(session.sessionId)
  const chatStartOf = vi.fn((_project: string, _chat: string, _agent: string, _own: Record<string, boolean>) => set)
  const holdChat = vi.fn()
  const releaseChat = vi.fn()
  const chatSettingsFor = vi.fn((_project: string, _folder: string, _own: Record<string, boolean>) => CHAT_SETTINGS)
  const chatSessions = new ChatSessions()
  const pinnedNames = vi.fn((_project: string, _holder: string) => ['tasks'])
  const startedPackages = new StartedPackages()
  const restarts = vi.fn<() => Promise<boolean>>().mockResolvedValue(false)
  const liveApply = { apply: vi.fn<(holder: string) => Promise<void>>().mockResolvedValue() }
  const machineChanged = vi.fn()
  const chats = wireMachineChats({
    agents, monitor, liveView, agentStatus, stopIn, resumeIn, launchIn, toldInbox, typedIn, approved, mailbox, chatSessions, startedPackages, restarts, liveApply, machineChanged,
    homeOf: () => ({ ...home, agent }), homes: { global: { dir: '/home/john/.claude' } }, agentOf: () => ({ reply }), daemons: { prepare: vi.fn() },
    configStore: { current: { settings: {}, execution: {}, projects: {}, ...config } }, branchOf: () => 'dev',
    packages: { chatStartOf, pinnedNames, holdChat, releaseChat }, chatSettingsFor, brief: { runKey: () => undefined },
  } as unknown as MachineChatsContext)
  return {
    send: (prompt = start.prompt) => chats.send('project', chat, { ...start, prompt }),
    launch: () => chats.launch('project', '/project', chat, { ...start, account: session.account }),
    chats, holds, reply, toldInbox, typedIn, approved, mailbox, stopIn, resumeIn, launchIn, chatStartOf, pinnedNames, holdChat, releaseChat, chatSettingsFor, chatSessions, startedPackages, restarts, liveApply, machineChanged,
  }
}

describe("a project chat's installs (EKR-215)", () => {
  const own = { 'lint@example': true }

  it('are held from the launch, before the session starts', async () => {
    const { chats, launchIn, holdChat } = setup('idle')
    await chats.launch('project', '/project', chat, { ...start, account: session.account, packages: own })
    expect(holdChat.mock.calls).toEqual([['project', chat, own]])
    expect(holdChat.mock.invocationCallOrder[0]).toBeLessThan(launchIn.mock.invocationCallOrder[0]!)
  })

  it('are held anew at a resume, with the start worked out after the old session stopped', async () => {
    const { chats, stopIn, resumeIn, chatStartOf, holdChat } = setup('idle')
    await chats.send('project', chat, { ...start, packages: own })
    expect(holdChat.mock.calls).toEqual([['project', chat, own]])
    const order = [stopIn.mock, { invocationCallOrder: chatStartOf.mock.invocationCallOrder.slice(-1) }, holdChat.mock, resumeIn.mock].map((each) => each.invocationCallOrder[0]!)
    expect(order).toEqual([...order].sort((a, b) => a - b))
  })

  it('stay as they are when the message goes into the live session', async () => {
    const replied = setup('idle')
    replied.reply.mockResolvedValue(session.sessionId)
    const typed = setup('idle')
    typed.typedIn.mockResolvedValue(true)
    const told = setup('busy')
    told.toldInbox.mockResolvedValue(true)
    for (const { send, holdChat, releaseChat } of [replied, typed, told]) {
      await send()
      expect(holdChat).not.toHaveBeenCalled()
      expect(releaseChat).not.toHaveBeenCalled()
    }
  })

  it('are let go once the session is stopped, not when the stop failed', async () => {
    const { chats, stopIn, releaseChat } = setup('idle')
    stopIn.mockRejectedValueOnce(new Error('still alive'))
    await expect(chats.stop(chat)).rejects.toThrow('still alive')
    expect(releaseChat).not.toHaveBeenCalled()
    await chats.stop(chat)
    expect(releaseChat.mock.calls).toEqual([[chat]])
  })
})

it("starts a chat of an agent other than Claude Code with the project's rules files (BTN-2185)", async () => {
  const switches = { 'user:a.md': { on: false } }
  const config = { settings: { project: { ruleFiles: switches } } }
  const codex = setup('idle', undefined, false, 'codex', config)
  await codex.launch()
  const { ruleFiles, env } = codex.launchIn.mock.calls[0]![1]
  expect(ruleFiles.switches).toEqual(switches)
  expect(env).toEqual({ EVEN_KEEL_RULES_DIR: ruleFiles.user })
  const claude = setup('idle', undefined, false, CLAUDE, config)
  await claude.launch()
  expect(claude.launchIn.mock.calls[0]![1]).not.toHaveProperty('ruleFiles')
  expect(claude.launchIn.mock.calls[0]![1]).not.toHaveProperty('env')
})

// BTN-1772: under `-n` the CLI generates no title, so a Claude chat goes without one and the machine binds its sessions.
describe("a project chat's sessions", () => {
  it('start a Claude chat for the CLI to title, other agents as before', async () => {
    const claude = setup('idle')
    await claude.launch()
    expect(claude.launchIn).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ name: chat, autoTitle: true }), 'project')
    const codex = setup('idle', undefined, false, 'codex')
    await codex.launch()
    expect(codex.launchIn.mock.calls[0]![1]).not.toHaveProperty('autoTitle')
  })

  it('are bound to the chat at the launch and at a resume into a copy', async () => {
    const { launch, send, launchIn, resumeIn, chatSessions } = setup('idle')
    launchIn.mockResolvedValue('first')
    resumeIn.mockResolvedValue('copy')
    await launch()
    await send()
    expect(['first', 'copy'].map((id) => chatSessions.chatOf(id))).toEqual([chat, chat])
  })
})

describe('a message to an existing project chat', () => {
  it('decides the call the session waits to have approved, with no reply, stop or resume (BTN-1769)', async () => {
    const { send, approved, reply, toldInbox, stopIn, resumeIn } = setup('idle')
    approved.mockReturnValue(true)
    await expect(send('Allow')).resolves.toBe(session.sessionId)
    expect(approved).toHaveBeenCalledWith(chat, session, 'Allow')
    expect(reply).not.toHaveBeenCalled()
    expect(toldInbox).not.toHaveBeenCalled()
    expect(stopIn).not.toHaveBeenCalled()
    expect(resumeIn).not.toHaveBeenCalled()
  })

  it('stops and resumes an idle Claude --bg session with the message', async () => {
    const { send, stopIn, resumeIn, holds } = setup('idle')
    await expect(send()).resolves.toBe(session.sessionId)
    expect(stopIn).toHaveBeenCalledWith(home, session)
    expect(resumeIn).toHaveBeenCalledWith(home, session, expect.objectContaining({ prompt: start.prompt }))
    expect(holds.held(session.sessionId)).toBe(true)
    expect(holds.starting(session.sessionId, null)).toBe(true)
  })

  it('logs and refuses a message to a busy --bg session before stopping it', async () => {
    using log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const { send, stopIn, resumeIn } = setup('busy')
    await expect(send()).rejects.toMatchObject({ notice: { code: 'chats.busy' } })
    expect(stopIn).not.toHaveBeenCalled()
    expect(resumeIn).not.toHaveBeenCalled()
    expect(log).toHaveBeenCalledWith(expect.stringContaining(chat))
    expect(log).toHaveBeenCalledWith(expect.stringContaining('chats.busy'))
  })

  it('refuses another message while the monitor still shows the question just answered', async () => {
    const { send, stopIn, resumeIn, holds } = setup('idle', 'question-1')
    await send()
    await expect(send()).rejects.toMatchObject({ notice: { code: 'chats.busy' } })
    expect(stopIn).toHaveBeenCalledTimes(1)
    expect(resumeIn).toHaveBeenCalledTimes(1)
    expect(holds.turning(session.sessionId, 'question-1')).toBe(true)
  })

  it('lets a live adapter take the message during a turn', async () => {
    const { send, reply, stopIn, resumeIn } = setup('busy')
    reply.mockResolvedValue(session.sessionId)
    await expect(send()).resolves.toBe(session.sessionId)
    expect(stopIn).not.toHaveBeenCalled()
    expect(resumeIn).not.toHaveBeenCalled()
  })

  it.each(['busy', 'idle'] as const)('writes the message into the inbox of a %s --bg session, never cutting the turn', async (status) => {
    const { send, toldInbox, stopIn, resumeIn } = setup(status)
    toldInbox.mockResolvedValue(true)
    await expect(send()).resolves.toBe(session.sessionId)
    expect(toldInbox).toHaveBeenCalledWith(chat, session, start.prompt)
    expect(stopIn).not.toHaveBeenCalled()
    expect(resumeIn).not.toHaveBeenCalled()
  })

  it('has the message typed into a session between turns before the inbox is tried (BTN-1824)', async () => {
    const { send, typedIn, toldInbox, stopIn, resumeIn } = setup('idle')
    typedIn.mockResolvedValue(true)
    await expect(send()).resolves.toBe(session.sessionId)
    expect(typedIn).toHaveBeenCalledWith(chat, session, start.prompt)
    expect(toldInbox).not.toHaveBeenCalled()
    expect(stopIn).not.toHaveBeenCalled()
    expect(resumeIn).not.toHaveBeenCalled()
  })

  it('puts the message mid-turn into the mailbox when the inbox is unknown and the hooks ask for mail', async () => {
    const { send, mailbox, stopIn, resumeIn } = setup('busy')
    mailbox.listen(session.sessionId)
    const prompt = replyPrompt({ from: 'page', answers: {}, text: 'Look at this', files: ['/project/.temp/inbox/a.png'] }, null, 'en')
    await expect(send(prompt)).resolves.toBe(session.sessionId)
    expect(mailbox.post).toHaveBeenCalledWith(chat, session.sessionId, 'Look at this', ['/project/.temp/inbox/a.png'])
    expect(stopIn).not.toHaveBeenCalled()
    expect(resumeIn).not.toHaveBeenCalled()
  })

  // The CLI hands an inbox message over as another session's, and a model may drop it as not its user's (ASD-60).
  it("leaves the inbox out for a turn at work whose hooks ask for mail: the hooks hand it over as the user's words (BTN-1923)", async () => {
    const { send, mailbox, toldInbox, typedIn } = setup('busy')
    toldInbox.mockResolvedValue(true)
    mailbox.listen(session.sessionId)
    await expect(send()).resolves.toBe(session.sessionId)
    expect(mailbox.post).toHaveBeenCalledWith(chat, session.sessionId, start.prompt, [])
    expect(typedIn).not.toHaveBeenCalled()
    expect(toldInbox).not.toHaveBeenCalled()
  })

  it('still writes into the inbox of a turn on a background command whose hooks ask for mail (BTN-1923)', async () => {
    const { send, mailbox, toldInbox, typedIn } = setup('shell')
    toldInbox.mockResolvedValue(true)
    mailbox.listen(session.sessionId)
    await expect(send()).resolves.toBe(session.sessionId)
    expect(typedIn).toHaveBeenCalledWith(chat, session, start.prompt)
    expect(toldInbox).toHaveBeenCalledWith(chat, session, start.prompt)
    expect(mailbox.post).not.toHaveBeenCalled()
  })

  it('refuses mid-turn when the session neither has an inbox nor hooks that ask for mail', async () => {
    using _ = vi.spyOn(console, 'log').mockImplementation(() => {})
    const { send, mailbox } = setup('busy')
    await expect(send()).rejects.toMatchObject({ notice: { code: 'chats.busy' } })
    expect(mailbox.post).not.toHaveBeenCalled()
  })

  it.each(['codex', 'copilot', 'opencode'])('puts a message mid-turn of a %s session whose hooks ask into the mailbox, not a refusal (BTN-1346)', async (agent) => {
    using _ = vi.spyOn(console, 'log').mockImplementation(() => {})
    const { send, mailbox, stopIn, resumeIn } = setup('busy', undefined, false, agent)
    mailbox.listen(session.sessionId)
    await expect(send()).resolves.toBe(session.sessionId)
    expect(mailbox.post).toHaveBeenCalledWith(chat, session.sessionId, start.prompt, [])
    expect(stopIn).not.toHaveBeenCalled()
    expect(resumeIn).not.toHaveBeenCalled()
  })

  it.each([CLAUDE, 'opencode'])("leaves a message mid-turn of a %s session to the hub's mailbox when its hooks ask the hub (BTN-1930)", async (agent) => {
    using _ = vi.spyOn(console, 'log').mockImplementation(() => {})
    const { chats, mailbox, toldInbox, stopIn, resumeIn } = setup('busy', undefined, false, agent)
    mailbox.listen(session.sessionId)
    await expect(chats.send('project', chat, { ...start, hubMail: true })).resolves.toEqual({ mailbox: session.sessionId })
    expect(mailbox.post).not.toHaveBeenCalled()
    expect(toldInbox).not.toHaveBeenCalled()
    expect(stopIn).not.toHaveBeenCalled()
    expect(resumeIn).not.toHaveBeenCalled()
  })

  it.each([CLAUDE, 'codex', 'copilot', 'opencode'])("starts and resumes a %s chat with the project's packages behind the gateway, as a chain session (BTN-1694)", async (agent) => {
    const { launch, send, launchIn, resumeIn, chatStartOf } = setup('idle', undefined, false, agent)
    await launch()
    await send()
    const packages = expect.objectContaining(set)
    expect(launchIn).toHaveBeenCalledWith(expect.anything(), packages, 'project')
    expect(resumeIn).toHaveBeenCalledWith(expect.anything(), session, packages)
    // The chat's id goes into the logbook's address (BTN-1890).
    expect(chatStartOf).toHaveBeenCalledWith('project', chat, agent, {})
    expect(launchIn.mock.calls[0]![1]).not.toHaveProperty('ownPlugins')
  })

  // The agents other than Claude Code change their set only so: each turn is a new process (BTN-2319).
  it.each(['codex', 'copilot', 'opencode'])("resumes a %s chat for each message with the packages the project and the chat have then", async (agent) => {
    const own = { 'huly@even-keel': false }
    const before = setup('idle', undefined, false, agent)
    await before.chats.send('project', chat, start)
    expect(before.resumeIn.mock.calls[0]![2].mcp).toEqual(set.mcp)
    const after = setup('idle', undefined, false, agent)
    after.chatStartOf.mockReturnValue({ plugins: [bridge], mcp: [] })
    await after.chats.send('project', chat, { ...start, packages: own })
    expect(after.resumeIn.mock.calls[0]![2].mcp).toEqual([])
    expect(after.chatStartOf).toHaveBeenLastCalledWith('project', chat, agent, own)
  })

  it("starts and resumes a chat with its own choice of packages over the project's (BTN-1696)", async () => {
    const own = { 'huly@even-keel': false, 'lint@example': true }
    const { chats, chatStartOf, chatSettingsFor } = setup('idle')
    await chats.launch('project', '/project', chat, { ...start, account: session.account, packages: own })
    await chats.send('project', chat, { ...start, packages: own })
    // The resume's start is worked out before the stop, for a live session to take, and after it.
    expect(chatStartOf.mock.calls).toEqual(Array(3).fill(['project', chat, CLAUDE, own]))
    expect(chatSettingsFor.mock.calls).toEqual(Array(3).fill(['project', '/project', own]))
  })

  it("starts and resumes a Claude chat with the chat's settings of its folder (BTN-1401, BTN-1694)", async () => {
    const { launch, send, launchIn, resumeIn, chatSettingsFor } = setup('idle')
    await launch()
    await send()
    const settings = expect.objectContaining({ settings: CHAT_SETTINGS })
    expect(launchIn).toHaveBeenCalledWith(expect.anything(), settings, 'project')
    expect(resumeIn).toHaveBeenCalledWith(expect.anything(), session, settings)
    expect(chatSettingsFor).toHaveBeenCalledWith('project', '/project', {})
  })

  it.each(['codex', 'copilot', 'opencode'])('gives a %s chat no Claude settings', async (agent) => {
    const { launch, launchIn, chatSettingsFor } = setup('idle', undefined, false, agent)
    await launch()
    expect(launchIn.mock.calls[0]![1]).not.toHaveProperty('settings')
    expect(chatSettingsFor).not.toHaveBeenCalled()
  })

  it('tries neither the agent nor the inbox of a hung session', async () => {
    const { send, reply, toldInbox, stopIn, resumeIn } = setup('idle', undefined, true)
    await expect(send()).resolves.toBe(session.sessionId)
    expect(reply).not.toHaveBeenCalled()
    expect(toldInbox).not.toHaveBeenCalled()
    expect(stopIn).toHaveBeenCalled()
    expect(resumeIn).toHaveBeenCalled()
  })
})

// BTN-2024: Even Keel's continue after a sign-in from the chat's card.
describe("the continue after a sign-in from a project chat's card", () => {
  const signIn = (chats: ReturnType<typeof setup>['chats'], how: 'typed' | 'restart') => chats.send('project', chat, { ...start, prompt: 'Go on', signIn: how })

  it('is typed in between turns, else resumed, and never goes to the inbox, the mailbox or an approval', async () => {
    const typed = setup('idle')
    typed.typedIn.mockResolvedValue(true)
    await expect(signIn(typed.chats, 'typed')).resolves.toBe(session.sessionId)
    expect(typed.typedIn).toHaveBeenCalledWith(chat, session, 'Go on')
    expect(typed.stopIn).not.toHaveBeenCalled()
    const resumed = setup('idle')
    resumed.approved.mockReturnValue(true)
    await expect(signIn(resumed.chats, 'typed')).resolves.toBe(session.sessionId)
    expect(resumed.approved).not.toHaveBeenCalled()
    expect(resumed.toldInbox).not.toHaveBeenCalled()
    expect(resumed.resumeIn).toHaveBeenCalledWith(home, session, expect.objectContaining({ prompt: 'Go on' }))
  })

  it('is refused mid-turn rather than left to the inbox or the mailbox', async () => {
    const { chats, toldInbox, mailbox, stopIn } = setup('busy')
    mailbox.listen(session.sessionId)
    await expect(signIn(chats, 'typed')).rejects.toMatchObject({ notice: { code: 'chats.busy' } })
    expect(toldInbox).not.toHaveBeenCalled()
    expect(mailbox.post).not.toHaveBeenCalled()
    expect(stopIn).not.toHaveBeenCalled()
  })

  it('with a restart goes into a new process, with neither the agent nor the daemon tried', async () => {
    const { chats, reply, typedIn, stopIn, resumeIn } = setup('idle')
    typedIn.mockResolvedValue(true)
    await expect(signIn(chats, 'restart')).resolves.toBe(session.sessionId)
    expect(reply).not.toHaveBeenCalled()
    expect(typedIn).not.toHaveBeenCalled()
    expect(stopIn).toHaveBeenCalledWith(home, session)
    expect(resumeIn).toHaveBeenCalledWith(home, session, expect.objectContaining({ prompt: 'Go on' }))
  })
})

describe("a project chat's packages that change while it lives (BTN-2319)", () => {
  const own = { 'lint@example': true }
  const send = (chats: ReturnType<typeof setup>['chats']) => chats.send('project', chat, { ...start, packages: own })

  it('remembers the set each launch and resume started with and the chat\'s own choice', async () => {
    const { chats, launchIn, resumeIn, pinnedNames, startedPackages } = setup('idle')
    // The CLI asks for its servers while the launch still runs.
    launchIn.mockImplementation(async () => (expect(startedPackages.ownOf(chat)).toEqual(own), 'first'))
    resumeIn.mockResolvedValue('copy')
    pinnedNames.mockReturnValueOnce(['tasks']).mockReturnValueOnce(['tasks', 'lint@example'])
    await chats.launch('project', '/project', chat, { ...start, account: session.account, packages: own })
    await send(chats)
    expect(startedPackages.of('first')).toEqual({ project: 'project', task: chat, names: ['tasks'] })
    expect(startedPackages.of('copy')).toEqual({ project: 'project', task: chat, names: ['tasks', 'lint@example'] })
    expect(pinnedNames.mock.calls).toEqual([['project', chat], ['project', chat]])
  })

  it('leaves the record of a session that took the message live', async () => {
    const { send, typedIn, startedPackages } = setup('idle')
    typedIn.mockResolvedValue(true)
    await send()
    expect(startedPackages.of(session.sessionId)).toBeUndefined()
  })

  it('takes the message into a new process when servers wait for one, never into the live session', async () => {
    const { chats, restarts, reply, typedIn, toldInbox, stopIn, resumeIn, chatStartOf } = setup('idle')
    restarts.mockResolvedValue(true)
    typedIn.mockResolvedValue(true)
    resumeIn.mockResolvedValue('copy')
    await expect(send(chats)).resolves.toBe('copy')
    expect(restarts).toHaveBeenCalledWith(chat, session)
    expect([reply, typedIn, toldInbox].map((each) => each.mock.calls.length)).toEqual([0, 0, 0])
    expect(stopIn).toHaveBeenCalledWith(home, session)
    expect(resumeIn).toHaveBeenCalledWith(home, session, expect.objectContaining({ prompt: start.prompt, ...set }))
    expect(chatStartOf).toHaveBeenCalledWith('project', chat, CLAUDE, own)
  })

  it('restarts nothing for an approval or the continue after a sign-in', async () => {
    const allowed = setup('idle')
    allowed.approved.mockReturnValue(true)
    await send(allowed.chats)
    const signedIn = setup('idle')
    signedIn.typedIn.mockResolvedValue(true)
    await signedIn.chats.send('project', chat, { ...start, signIn: 'typed' })
    expect(allowed.restarts).not.toHaveBeenCalled()
    expect(signedIn.restarts).not.toHaveBeenCalled()
  })

  it('brings the live session to the choice made in the chat, with no message', async () => {
    const { chats, liveApply, startedPackages, stopIn, resumeIn, machineChanged } = setup('idle')
    liveApply.apply.mockImplementation(async () => {
      expect(startedPackages.ownOf(chat)).toEqual(own)
      expect(machineChanged).toHaveBeenCalledOnce()
    })
    await chats.choose(chat, own)
    expect(liveApply.apply).toHaveBeenCalledWith(chat)
    expect(stopIn).not.toHaveBeenCalled()
    expect(resumeIn).not.toHaveBeenCalled()
  })
})

describe('a part of a chat transcript carried to another machine (BTN-1711)', () => {
  it('reads the bytes asked for, never past the end, with the file name and whole size', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ek-transcript-'))
    try {
      const path = join(dir, 'session-1.jsonl')
      writeFileSync(path, '0123456789')
      expect(await transcriptPartOf(path, 0, 0)).toEqual({ name: 'session-1.jsonl', size: 10, data: '' })
      const part = await transcriptPartOf(path, 6, 100)
      expect(Buffer.from(part!.data, 'base64').toString()).toBe('6789')
      expect(await transcriptPartOf(join(dir, 'gone.jsonl'), 0, 10)).toBeNull()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

// BTN-1796: a session long stopped is no longer listed after the machine's restart, but its file is still there.
describe("a chat's session the monitor no longer lists", () => {
  function unlisted(path: string) {
    const feed = Array.from({ length: 40 }, (_, at) => ({ kind: 'text', text: `line ${at}` }))
    const homes = [{ key: 'other', agent: CLAUDE }, home]
    const agentOf = () => ({
      record: async (at: { key: string }, sessionId: string) => (at.key === home.key && sessionId === session.sessionId ? { sessionId, feed } : undefined),
      feedFile: async (at: { key: string }, sessionId: string) => (at.key === home.key && sessionId === session.sessionId ? path : undefined),
    })
    const inHomes = async <T>(read: (at: typeof home) => Promise<T | undefined>) => {
      for (const at of homes) {
        const found = await read(at)
        if (found !== undefined) return found
      }
      return undefined
    }
    return wireMachineChats({ monitor: { handoff: () => undefined }, agentOf, inHomes } as unknown as MachineChatsContext)
  }

  it("finds its transcript by the session id in the machine's account folders", async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ek-transcript-'))
    try {
      const path = join(dir, 'session-1.jsonl')
      writeFileSync(path, '0123456789')
      const chats = unlisted(path)
      expect(await chats.transcriptPart(chat, 0, 0, session.sessionId)).toEqual({ name: 'session-1.jsonl', size: 10, data: '' })
      const past = await chats.past(chat, session.sessionId)
      expect(past).toMatchObject({ sessionId: session.sessionId, transcript: path })
      expect(past!.recent.map((line) => line.text)).toEqual(Array.from({ length: 30 }, (_, at) => `line ${at + 10}`))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('knows none without the session id, or of an id no folder holds', async () => {
    const chats = unlisted('/gone.jsonl')
    expect(await chats.past(chat)).toBeNull()
    expect(await chats.transcriptPart(chat, 0, 0)).toBeNull()
    expect(await chats.past(chat, 'session-2')).toBeNull()
    expect(await chats.transcriptPart(chat, 0, 0, 'session-2')).toBeNull()
  })
})
