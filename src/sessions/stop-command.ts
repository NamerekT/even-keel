import type { HandoffSession } from '../chain/relay.js'
import type { CommandTarget } from '../claude/command-processes.js'
import type { CommandStop } from '../claude/command-stop.js'
import { Steps } from '../diagnostics/steps.js'
import type { Language } from '../language.js'
import type { MachineChat } from '../machine/services.js'
import { fail, NoticeError } from '../notice/notice.js'
import type { SessionView } from '../state.js'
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
  /** The sessions as the hub sees them, each with its task or chat; a finished one has no command to stop. */
  sessions: () => readonly Pick<SessionView, 'sessionId' | 'task' | 'lamp'>[]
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
    const task = deps.sessions().find((view) => view.sessionId === sessionId && view.lamp !== 'finished')?.task
    if (task === undefined) throw fail('command.noSession', {})
    const chat = deps.chatOf(sessionId)
    const note = stoppedNote(tool, title, deps.language(task))
    const hooked = deps.hooked(sessionId)
    const steps = new Steps()
    deps.log(`sessions: ${task}: the user pressed "Stop the command" for ${tool} of the session ${sessionId}`)
    if (hooked) await steps.time('the note', () => chat.post(task, sessionId, note, []))
    let outcome: CommandOutcome | undefined
    try {
      outcome = await steps.time('the machine', () => chat.stopCommand(sessionId, tool))
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      deps.log(`sessions: ${task}: the command ${tool} of the session ${sessionId} was not stopped: ${detail} (${steps})`)
      if (NOT_KNOWN.test(detail)) throw fail('command.oldMachine', {}, {}, { cause: error })
      if (error instanceof NoticeError && error.notice.code.startsWith('command.')) throw error
      throw fail('command.failed', {}, { detail }, { cause: error })
    } finally {
      if (hooked && outcome !== 'stopped') {
        // Awaited: the note of the next press has the same text, and a late withdrawal would take that one.
        await steps.time('the note back', () => chat.withdraw(sessionId, note)).catch((error: unknown) => deps.log(`sessions: ${task}: the note on the command ${tool} stays in the mailbox: ${(error as Error).message}`))
      }
    }
    deps.log(`sessions: ${task}: the user's stop of the command ${tool} of the session ${sessionId}: ${outcome} (${steps})`)
    if (outcome === 'unclear') throw fail('command.unclear', {})
    if (outcome === 'stopped' && !hooked) void tell(chat, task, sessionId, note)
  }
  /** The stop is done by now, and its answer does not wait for this: a note that does not go in is a line in the log. */
  const tell = async (chat: MachineChat, task: string, sessionId: string, note: string): Promise<void> => {
    const steps = new Steps()
    try {
      const session = deps.handoff(task)
      const told = session?.sessionId === sessionId && (await steps.time('the note', async () => (await chat.steer(task, session, note)) || (await chat.tell(task, session, note))))
      deps.log(`sessions: ${task}: the session ${sessionId} was ${told ? `told that the user stopped its command (${steps})` : 'not told that the user stopped its command'}`)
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
