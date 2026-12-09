import { TRANSCRIPT_PART_BYTES, type MachineServices } from '../machine/services.js'
import { englishOf, noticeOf } from '../notice/notice.js'
import type { ChatRecord } from './model.js'

/** The largest transcript carried to another machine (BTN-1711), as a message's files may be. */
export const TRANSCRIPT_COPY_BYTES = 64 * 1024 * 1024

export interface CarryDeps {
  services: (machine: string) => Pick<MachineServices, 'chat' | 'chats'> | undefined
  log: (line: string) => void
}

/**
 * The old chat's transcript, read from its machine `from` part by part, saved into `.temp/inbox/` of `folder` at the
 * machine the chat goes on at (BTN-1711); the copy's path there. `null` — none known (BTN-1739), over
 * `TRANSCRIPT_COPY_BYTES`, or a read or a save failed: a line in the log, and the prompt says it stayed on `from`.
 */
export async function carryTranscript(deps: CarryDeps, old: ChatRecord, from: string, to: Pick<MachineServices, 'chat'>, folder: string): Promise<string | null> {
  const reader = deps.services(from)
  if (reader === undefined) return null
  // By the session id too: the old machine's monitor may no longer list a session long stopped (BTN-1796).
  const sessionId = old.sessionId ?? undefined
  try {
    const head = await reader.chats.transcriptPart(old.id, 0, 0, sessionId)
    if (head === null) {
      deps.log(`chats: ${old.id}: its transcript was not found on ${from} and stays there if it is anywhere`)
      return null
    }
    if (head.size > TRANSCRIPT_COPY_BYTES) {
      deps.log(`chats: ${old.id}: its transcript of ${head.size} bytes is over the copy's limit and stays on ${from}`)
      return null
    }
    const parts: Buffer[] = []
    for (let at = 0; at < head.size; ) {
      const part = await reader.chats.transcriptPart(old.id, at, TRANSCRIPT_PART_BYTES, sessionId)
      const data = part === null ? Buffer.alloc(0) : Buffer.from(part.data, 'base64')
      if (data.length === 0) throw new Error(`the transcript ended at ${at} of ${head.size} bytes`)
      parts.push(data)
      at += data.length
    }
    const [path] = await to.chat.saveInbox(old.project, folder, [{ name: head.name, data: Buffer.concat(parts).toString('base64') }])
    deps.log(`chats: ${old.id}: its transcript was carried from ${from} to ${path}`)
    return path ?? null
  } catch (error) {
    deps.log(`chats: ${old.id}: its transcript was not carried from ${from}: ${englishOf(noticeOf(error))}`)
    return null
  }
}
