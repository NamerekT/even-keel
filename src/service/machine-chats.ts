import { open, type FileHandle } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { SessionStart } from '../agent/contract.js'
import { CLAUDE } from '../claude/name.js'
import { isPlain } from '../config.js'
import { TRANSCRIPT_PART_BYTES, type ChatStart, type MachineChats, type TranscriptPart } from '../machine/services.js'
import { fail } from '../notice/notice.js'
import { runKeyEnv } from '../secret-requests/run-key.js'
import { replyParts } from '../sessions/ask.js'
import { typedText } from '../sessions/commandPrompt.js'
import { FEED_SIZE } from '../sessions/transcript.js'
import { agentOfSession } from '../sessions/view-index.js'
import { ruleStart } from '../tools/ruleDelivery.js'
import type { MachineContext } from './machine-context.js'

export type MachineChatsContext = Pick<MachineContext,
  | 'agentOf'
  | 'agents'
  | 'agentStatus'
  | 'approved'
  | 'branchOf'
  | 'brief'
  | 'chatSessions'
  | 'chatSettingsFor'
  | 'chatTitles'
  | 'configStore'
  | 'daemons'
  | 'homeOf'
  | 'homes'
  | 'inHomes'
  | 'launchIn'
  | 'liveView'
  | 'mailbox'
  | 'monitor'
  | 'packages'
  | 'resumeIn'
  | 'startedPackages'
  | 'stopIn'
  | 'toldInbox'
  | 'typedIn'
>

/**
 * The machine's side of the project chats (BTN-1230, `docs/sessions/project-chats.md`): a chain session without a task
 * (BTN-1694) in the project's folder — the project's packages behind the gateway, not the account's or the folder's own
 * plugins and servers, the chat's own choice over the set (BTN-1696), and a Claude chat's own `--settings`
 * (`chatSettingsFor`). Every start takes the set current then. A Claude chat starts without a name, so the CLI titles it
 * (BTN-1772), and its session is bound to the chat (`chatSessions`) at its launch and every resume.
 * The hub sends the whole choice with every call; of a chat the machine keeps only that binding and the pins of the
 * installs its session runs on (`Packages.holdChat`, EKR-215).
 */
export function wireMachineChats(ctx: MachineChatsContext): MachineChats {
  const startOf = (project: string, chat: string, folder: string, start: Omit<ChatStart, 'account'>, agent: string): SessionStart => {
    const config = ctx.configStore.current
    const packages = ctx.packages.chatStartOf(project, chat, agent, start.packages ?? {})
    const rules = ruleStart(agent, ctx.homes.global.dir, config.settings[project]?.ruleFiles ?? {})
    const env = { ...runKeyEnv(packages.mcp, { project, task: null, chat }, ctx.brief.runKey()), ...rules.env }
    return {
      name: chat,
      ...(agent === CLAUDE && { autoTitle: true }),
      cwd: folder,
      prompt: start.prompt,
      model: start.model,
      ...(start.effort === null ? {} : { effort: start.effort }),
      protection: config.settings[project]?.protection ?? config.protection,
      mainBranch: ctx.branchOf(project),
      ...(agent !== CLAUDE && config.execution[agent] === 'bypass' ? { bypassSandbox: true } : {}),
      ...(agent === CLAUDE ? { settings: ctx.chatSettingsFor(project, folder, start.packages ?? {}) } : {}),
      ...packages,
      ...rules,
      ...(Object.keys(env).length === 0 ? {} : { env }),
      ...(isPlain(config, project) ? { outsideRepo: true } : {}),
    }
  }
  /** The start of a session about to run on it: its installs stay until the chat is stopped or archived (EKR-215). */
  const heldStart = (project: string, chat: string, folder: string, start: Omit<ChatStart, 'account'>, agent: string): SessionStart => {
    const made = startOf(project, chat, folder, start, agent)
    ctx.packages.holdChat(project, chat, start.packages ?? {})
    return made
  }
  /** Binds the new session to the chat and remembers the packages it got, for the chat's "Reconnect" (BTN-2044). */
  const bound = (project: string, chat: string, own: Record<string, boolean> | undefined, sessionId: string) => {
    ctx.chatSessions.bind(chat, sessionId)
    ctx.startedPackages.record(sessionId, project, chat, ctx.packages.chatNamesFor(project, own ?? {}), own ?? {})
    return sessionId
  }
  /** The transcript of a session the monitor no longer lists, in the machine's account folders (BTN-1796). */
  const fileOf = (sessionId: string) => ctx.inHomes(async (home) => ctx.agentOf(home).feedFile?.(home, sessionId))
  const sessionOf = (chat: string) => {
    const session = ctx.monitor.handoff(chat)
    if (session === undefined) throw fail('chats.starting', {})
    return session
  }
  return {
    launch: async (project, folder, chat, start) => {
      const home = ctx.homeOf(start.account)
      await ctx.daemons.prepare(home)
      return bound(project, chat, start.packages, await ctx.launchIn(home, heldStart(project, chat, folder, start, home.agent), project))
    },
    send: async (project, chat, start) => {
      const session = sessionOf(chat)
      const reconnect = start.reconnect === true
      // Invariant 1, exception 17 (BTN-2044): "Reconnect" never cuts a turn or a question; a turn that ended on its own
      // background command counts as ended.
      if (reconnect && ctx.liveView(chat)?.ask != null) throw fail('chats.reconnectAsking', {})
      if (reconnect && ctx.agentStatus(chat) === 'busy' && agentOfSession(ctx.agents, session.sessionId)?.status !== 'shell') throw fail('chats.reconnectBusy', {})
      // A call the session waits to have approved takes the reply as its decision; the turn goes on (BTN-1769).
      if (!reconnect && start.signIn === undefined && ctx.approved(chat, session, start.prompt)) return session.sessionId
      const home = ctx.homeOf(session.account)
      const next = startOf(project, chat, session.cwd, start, home.agent)
      const resumed = () =>
        ctx.monitor.holds.during(session.sessionId, async () => {
          await ctx.stopIn(home, session)
          await ctx.daemons.prepare(home)
          // Worked out anew: an install `next` names may be gone since, when an update came during the stop.
          return bound(project, chat, start.packages, await ctx.resumeIn(home, session, heldStart(project, chat, session.cwd, start, home.agent)))
        }, ctx.liveView(chat)?.ask?.id ?? null)
      // Never into the live session, which keeps the packages it started with.
      if (reconnect) return resumed()
      // The continue after a sign-in that the session refused again: its process holds the old one (BTN-2024).
      if (start.signIn === 'restart') return resumed()
      const hung = ctx.liveView(chat)?.hungSince != null
      const went = hung ? undefined : await ctx.agentOf(home).reply?.(home, session, next)
      if (went != null) return went
      const busy = ctx.agentStatus(chat) === 'busy'
      if (start.signIn === 'typed') {
        // Never the inbox or the mailbox: they frame Even Keel's continue as mail the user would see (BTN-2024).
        if (!hung && !busy && (await ctx.typedIn(chat, session, start.prompt))) return session.sessionId
        if (busy) throw fail('chats.busy', {})
        return resumed()
      }
      // A turn at work whose hooks ask for mail takes it from them at its next call, as its user's words: the CLI hands
      // an inbox message over as another session's (BTN-1923). A turn on a background command is no turn at work.
      const hooks = busy && agentOfSession(ctx.agents, session.sessionId)?.status !== 'shell' && ctx.mailbox.listens(session.sessionId)
      // A live --bg session between turns gets it typed in by its daemon (BTN-1824); else through its inbox, mid-turn too
      // (BTN-1345): the turn is never cut.
      if (!hung && !hooks && ((await ctx.typedIn(chat, session, start.prompt)) || (await ctx.toldInbox(chat, session, start.prompt)))) return session.sessionId
      if (busy) {
        if (!hung && ctx.mailbox.listens(session.sessionId)) {
          // Hooks that ask the hub's page never read this machine's mailbox (BTN-1930).
          if (start.hubMail === true) {
            console.log(`chats: ${chat}: the message for the working session ${session.sessionId} goes to the hub's mailbox, where its hooks ask`)
            return { mailbox: session.sessionId }
          }
          const { text, files } = replyParts(start.prompt, null)
          ctx.mailbox.post(chat, session.sessionId, typedText(text), files)
          console.log(`chats: ${chat}: the message waits in the mailbox of the working session ${session.sessionId}`)
          return session.sessionId
        }
        console.log(`chats: ${chat}: refused the message because session ${session.sessionId} is busy (chats.busy)`)
        throw fail('chats.busy', {})
      }
      return resumed()
    },
    stop: async (chat) => {
      const session = ctx.monitor.handoff(chat)
      if (session === undefined) return
      await ctx.stopIn(ctx.homeOf(session.account), session)
      ctx.packages.releaseChat(chat)
    },
    title: async (account, sessionId, chat) => {
      const home = ctx.homeOf(account)
      return home.agent === CLAUDE ? ctx.chatTitles.of(join(home.dir, 'projects'), sessionId, chat) : null
    },
    past: async (chat, sessionId) => {
      const session = ctx.monitor.handoff(chat)
      if (session !== undefined) return { sessionId: session.sessionId, transcript: session.transcript, recent: session.recent }
      // An id left out comes over the link as `null`.
      if (sessionId == null) return null
      const found = await ctx.inHomes(async (home) => {
        const agent = ctx.agentOf(home)
        const record = await agent.record(home, sessionId)
        if (record === undefined) return undefined
        return { sessionId, transcript: (await agent.feedFile?.(home, sessionId)) ?? null, recent: record.feed.slice(-FEED_SIZE) }
      })
      return found ?? null
    },
    transcriptPart: async (chat, from, length, sessionId) => {
      const session = ctx.monitor.handoff(chat)
      const transcript = session !== undefined ? session.transcript : sessionId == null ? null : await fileOf(sessionId)
      return transcript == null ? null : transcriptPartOf(transcript, from, length)
    },
  }
}

/** `length` bytes from `from` of the file, at most `TRANSCRIPT_PART_BYTES`, with its name and size; `null` — not readable. */
export async function transcriptPartOf(path: string, from: number, length: number): Promise<TranscriptPart | null> {
  let file: FileHandle
  try {
    file = await open(path, 'r')
  } catch {
    return null
  }
  try {
    const { size } = await file.stat()
    const wanted = Math.max(0, Math.min(length, TRANSCRIPT_PART_BYTES, size - from))
    const data = Buffer.alloc(wanted)
    const { bytesRead } = wanted === 0 ? { bytesRead: 0 } : await file.read(data, 0, wanted, from)
    return { name: basename(path), size, data: data.subarray(0, bytesRead).toString('base64') }
  } finally {
    await file.close()
  }
}
