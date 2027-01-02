import type { Language } from '../language.js'

/** The call the note is about: the feed marks it as stopped by the user and leaves the note itself out (BTN-2129). */
const MARK = /^<even-keel-stopped call="([\w-]+)">/m
const TITLE_CHARS = 200

const TEXTS: Record<Language, (title: string) => string> = {
  en: (title) =>
    `I pressed "Stop the command" in the chat on your command "${title}". If it ended with an error exit code or with the status "failed", that is my stop, not a failure of the command: do not run the same command again, go on with what it printed before the stop. If it ended successfully, it finished by itself before the stop, and its result stands.`,
  ru: (title) =>
    `В чате нажато «Остановить команду» на твоей команде «${title}». Если она закончилась с кодом ошибки или со статусом "failed", это моя остановка, а не сбой команды: не запускай ту же команду снова, продолжай с тем, что она успела напечатать. Если она закончилась успешно, то доработала сама раньше остановки, и её результат в силе.`,
}

/**
 * What the session gets on the user's stop of its command. True even when the command ended by itself a moment before:
 * a hook may have taken the note by the time it is withdrawn.
 */
export function stoppedNote(tool: string, title: string, language: Language): string {
  const plain = title.replace(/[<>]/g, '').replace(/\s+/g, ' ').trim()
  const named = plain.length > TITLE_CHARS ? `${plain.slice(0, TITLE_CHARS - 1)}…` : plain
  return `<even-keel-stopped call="${tool}">\n${TEXTS[language](named)}\n</even-keel-stopped>`
}

/** The call a note in `text` names; `null` — `text` holds no note. */
export function stoppedCall(text: string): string | null {
  return MARK.exec(text)?.[1] ?? null
}
