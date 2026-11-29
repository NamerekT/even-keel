/**
 * A user's message as its transcript line keeps it: `\n` line ends, at most one blank line in a row, no blank edges.
 * The page compares a send with the queue, mailbox and transcript lines through it (BTN-1881).
 */
export function promptText(text: string): string {
  return text.replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
}
