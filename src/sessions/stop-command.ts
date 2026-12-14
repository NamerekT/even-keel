import type { HandoffSession } from '../chain/relay.js'
import type { CommandTarget } from '../claude/command-processes.js'
import type { CommandStop } from '../claude/command-stop.js'
import type { Language } from '../language.js'
import type { MachineChat } from '../machine/services.js'
import { fail, NoticeError } from '../notice/notice.js'
import type { Feed, RunningCommand } from './feed.js'
import { stoppedNote } from './stopped-note.js'

export type CommandOutcome = CommandStop['outcome']

/** Which processes the call `tool` of a whole feed is looked for by; `undefined` — it runs no more. */
export function commandTarget(feed: Pick<Feed, 'lines' | 'commands'>, tool: string): CommandTarget | undefined {
  const commands = feed.commands ?? []
  const own = commands.find((each) => each.tool === tool)
  if (own === undefined) return undefined
  if (own.background !== undefined) return { background: own.background }
  const open = commands.filter((each) => each.background === undefined)
  return {
    command: feed.lines.find((line) => line.tool === tool && line.detail !== undefined)?.detail ?? '',
    first: open[0] === own,
    others: open.length > 1,
    inBackground: commands.flatMap((each: RunningCommand) => each.background ?? []),
  }
}

export interface StopCommandDeps {
  /** The session as the hub sees it: its task or chat; `undefined` — not known. */
  session: (sessionId: string) => { task: string } | undefined
  handoff: (task: string) => HandoffSession | undefined
  chatOf: (sessionId: string) => MachineChat
  /** The session's hooks take what the mailbox holds (`Mailbox.listens`), so the note goes with the stopped call's result. */
  hooked: (sessionId: string) => boolean
  language: (task: string) => Language
  log: (line: string) => void
}

/** What a machine of a build before BTN-2129 answers (`MachineRunner.handler`). */
const NOT_KNOWN = /knows no command/

/**
 * "Stop the command" of the chat (BTN-2129, `docs/chain/background.md`, "Stopping one command"): only the user's press
 * calls it, never the dispatcher. The session gets a note that the stop was the user's: into the mailbox before the
 * stop, so that the hook hands it over with the stopped call's result, and back out when nothing was stopped; a session
 * whose hooks take no mail gets it after the stop, the way a chat message goes mid-turn.
 */
export function commandStops(deps: StopCommandDeps): (sessionId: string, tool: string, title: string) => Promise<void> {
  const running = new Map<string, Promise<void>>()
  const stop = async (sessionId: string, tool: string, title: string): Promise<void> => {
    const task = deps.session(sessionId)?.task
    if (task === undefined) throw fail('command.noSession', {})
    const chat = deps.chatOf(sessionId)
    const note = stoppedNote(tool, title, deps.language(task))
    const hooked = deps.hooked(sessionId)
    if (hooked) await chat.post(task, sessionId, note, [])
    let outcome: CommandOutcome | undefined
    try {
      outcome = await chat.stopCommand(sessionId, tool)
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      deps.log(`sessions: ${task}: the command ${tool} of the session ${sessionId} was not stopped: ${detail}`)
      if (NOT_KNOWN.test(detail)) throw fail('command.oldMachine', {}, {}, { cause: error })
      if (error instanceof NoticeError && error.notice.code.startsWith('command.')) throw error
      throw fail('command.failed', {}, { detail }, { cause: error })
    } finally {
      if (hooked && outcome !== 'stopped') {
        await chat.withdraw(sessionId, note).catch((error: unknown) => deps.log(`sessions: ${task}: the note on the command ${tool} stays in the mailbox: ${(error as Error).message}`))
      }
    }
    deps.log(`sessions: ${task}: the user's stop of the command ${tool} of the session ${sessionId}: ${outcome}`)
    if (outcome === 'unclear') throw fail('command.unclear', {})
    if (outcome === 'stopped' && !hooked) await tell(chat, task, sessionId, note)
  }
  /** The stop is done by now: a note that does not go in is a line in the log. */
  const tell = async (chat: MachineChat, task: string, sessionId: string, note: string): Promise<void> => {
    try {
      const session = deps.handoff(task)
      if (session?.sessionId === sessionId && ((await chat.steer(task, session, note)) || (await chat.tell(task, session, note)))) return
      deps.log(`sessions: ${task}: the session ${sessionId} was not told that the user stopped its command`)
    } catch (error) {
      deps.log(`sessions: ${task}: the session ${sessionId} was not told that the user stopped its command: ${(error as Error).message}`)
    }
  }
  return (sessionId, tool, title) => {
    const key = `${sessionId} ${tool}`
    const now = running.get(key)
    if (now !== undefined) return now
    const run = stop(sessionId, tool, title).finally(() => running.delete(key))
    running.set(key, run)
    return run
  }
}
