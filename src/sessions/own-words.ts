import { USER_MESSAGE_HEAD } from '../chain/user-message.js'
import { LATE_OPENING } from '../secret-requests/outcome.js'
import { IDLE_HEAD } from './peer.js'
import { CHAT_QUOTE, OPEN_TAB, withoutOpenTab } from './quote-note.js'
import { FILES_HEADS, LEGACY_LOST, SERVICE_LINES } from './service-lines.js'
import { SIGN_IN_CONTINUE } from './signins.js'
import { TOOL_HINT } from './tool-hint.js'

/**
 * The parts Even Keel and the CLI put into a message are read back from its text alone, so what a person pastes may
 * look like one and be folded or left out of the feed (BTN-2384). Before a message goes out, each line of the person's
 * that starts like such a part gets a backslash in front, and loses it again where the message is shown. What stands
 * without a backslash is then ours. A new part known by the start of its line is named here.
 */

/** Tags and openings: the rest of the line does not matter. */
const OPENINGS = ['<page-note\\b', '<file-note\\b', '</?even-keel-message\\b', '<even-keel-stopped\\b', '<command-', '<local-command-', ...[IDLE_HEAD, LATE_OPENING, TOOL_HINT, SIGN_IN_CONTINUE, CHAT_QUOTE, OPEN_TAB].map(literal)]
const WHOLE_LINES = [...FILES_HEADS, ...LEGACY_LOST, ...SERVICE_LINES, ...Object.values(USER_MESSAGE_HEAD)].map(literal)
const OURS = `(?:${OPENINGS.join('|')}|(?:${WHOLE_LINES.join('|')})[^\\S\\n]*$)`

const BARE = new RegExp(`^([^\\S\\n]*)(?=\\\\*${OURS})`, 'gm')
const GUARDED = new RegExp(`^([^\\S\\n]*)\\\\(?=\\\\*${OURS})`, 'gm')

function literal(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** The person's words as they go into a message. */
export function guardWords(text: string): string {
  return text.replace(BARE, '$1\\')
}

/** The words of a message as the person wrote them; the line on the tab they had open is not theirs (BTN-2385). */
export function ownWords(text: string): string {
  return withoutOpenTab(text).replace(GUARDED, '$1')
}
