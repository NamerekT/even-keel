// Whether a session's last message ends with the CHECKPOINT line; whether its turn wrote the
// handoff note at its very end is Even Keel's answer (`noteWritten` in src/sessions/note.ts).

// The path is optional: a note kept with Even Keel through the tasks tool has none (BTN-1046).
const MARK = /^[`*_]*CHECKPOINT:[`*_]*(?:\s*[`*_]*([^`*\s][^`*]*?))?[`*_]*$/;

// The shared note, and a task's own one in a project without git, whose folder every task shares (BTN-964).
export const NOTE = ".temp/handoff.md";
// What Even Keel names instead of a file when the session has the tasks server: the note goes through its tool.
export const KEPT = "handoff_write";
const OWN_NOTE = /^\.temp\/handoff(?:-[A-Za-z0-9._-]+)?\.md$/;
const NOTE_PATH = /(^|\/)\.temp\/handoff(?:-[A-Za-z0-9._-]+)?\.md$/;

// The first line of a note given as the turn's last message (BTN-2124), as `NOTE_HEAD` in src/sessions/transcript.ts.
export const NOTE_HEAD = "# Handoff note";
const NOTE_HEAD_LINE = /^(?:#{1,6}[ \t]*|[*_]{1,3})Handoff note(?![A-Za-z])/i;
const STATUS_LINE = /^[ \t]*status:[ \t]*\S/i;

/** Whether a message is a handoff note under its head (`messageNoteOf` in src/sessions/transcript.ts). */
export function isMessageNote(text) {
  const head = (text ?? "").split("\n").find((line) => line.trim() !== "" && !STATUS_LINE.test(line));
  return head !== undefined && NOTE_HEAD_LINE.test(head.trim());
}

export function hasMark(text) {
  const last = (text ?? "").trimEnd().split("\n").pop() ?? "";
  return MARK.test(last.trim());
}

/** The note Even Keel named, or the shared one when it named none, or anything else: an older Even Keel. */
export const noteIn = (value) => (value === KEPT || (typeof value === "string" && OWN_NOTE.test(value)) ? value : NOTE);

/** The line that ends a checkpoint's turn for `note`: a kept note's names no path. */
export const markOf = (note) => (note === KEPT ? "CHECKPOINT:" : `CHECKPOINT: ${note}`);

/** Whether a written path is a handoff note, the shared one or a task's own. */
export const isNotePath = (path) => typeof path === "string" && NOTE_PATH.test(path.replace(/\\/g, "/"));

/** Whether a tool is the tasks server's `handoff_write`, by whatever name the agent gives an MCP tool. */
export const isKeptCall = (name) =>
  typeof name === "string" && (name === KEPT || name.endsWith(`_${KEPT}`) || name.endsWith(`.${KEPT}`));
