import type { ProjectPulse } from '../state.js'
import type { ChatCard } from './model.js'

type PulseChat = Pick<ChatCard, 'project' | 'state' | 'unread' | 'lastAt'>

/** To the minute: a chat at work moves its last word every second, and the page says "2h ago". */
const minuteOf = (at: string): string => `${at.slice(0, 16)}:00.000Z`

const later = (a: string | null, b: string | null): string | null => (a === null || (b !== null && b > a) ? b : a)

/**
 * What the rail says of every project's chats and when anything last moved there (BTN-2528); `archivedAt` — the last word
 * of its archived chats. A project with no chat and no launch ever is left out.
 */
export function projectPulses(
  projects: readonly string[],
  chats: readonly PulseChat[],
  archivedAt: (project: string) => string | null,
  launches: readonly { project: string; at: string }[],
): Record<string, ProjectPulse> {
  const launched = new Map<string, string>()
  for (const { project, at } of launches) launched.set(project, later(launched.get(project) ?? null, at)!)
  return Object.fromEntries(projects.flatMap((project) => {
    const own = chats.filter((chat) => chat.project === project)
    const chatAt = own.reduce((last, chat) => later(last, chat.lastAt), archivedAt(project))
    const movedAt = later(chatAt, launched.get(project) ?? null)
    if (movedAt === null) return []
    const pulse: ProjectPulse = {
      waiting: own.filter((chat) => chat.state === 'waiting').length,
      unread: own.filter((chat) => chat.unread).length,
      ...(chatAt !== null && { chatAt: minuteOf(chatAt) }),
      movedAt: minuteOf(movedAt),
    }
    return [[project, pulse]]
  }))
}
