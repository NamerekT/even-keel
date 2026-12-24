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
// The head after a short intro (BTN-2180): the whole line, outside code blocks.
const NOTE_HEAD_ALONE =
  /^ {0,3}(?:#{1,6}[ \t]*Handoff note(?:[ \t]*[:(—–].*|[ \t]+-.*)?|([*_]{1,3})Handoff note:?\1:?)\s*$/i;
const NOTE_INTRO_LIMIT = 1000;
const FENCE_OPEN = /^ {0,3}(`{3,}(?!.*`)|~{3,})/;
const FENCE_CLOSE = /^ {0,3}(`{3,}|~{3,})\s*$/;

/** Whether a message is a handoff note under its head: the rule of `messageNoteOf` in src/sessions/transcript.ts. */
export function isMessageNote(text) {
  const lines = (text ?? "").trim().split("\n");
  const head = noteHeadAt(lines);
  if (head < 0) return false;
  return lines.slice(head + 1, hasMark(text) ? -1 : lines.length).join("").trim() !== "";
}

function noteHeadAt(lines) {
  const first = lines.findIndex((line) => line.trim() !== "" && !STATUS_LINE.test(line));
  if (first >= 0 && NOTE_HEAD_LINE.test(lines[first].trim())) return first;
  let fence = null;
  let intro = 0;
  for (const [i, line] of lines.entries()) {
    if (fence !== null) {
      if (FENCE_CLOSE.exec(line)?.[1].startsWith(fence)) fence = null;
    } else if (NOTE_HEAD_ALONE.test(line)) return i;
    else fence = FENCE_OPEN.exec(line)?.[1] ?? null;
    intro += line.length + 1;
    if (intro > NOTE_INTRO_LIMIT) return -1;
  }
  return -1;
}

export function hasMark(text) {
  const last = (text ?? "").trimEnd().split("\n").pop() ?? "";
  return MARK.test(last.trim());
}

/** The note Even Keel named, or the shared one when it named none, or anything else: an older Even Keel. */
export const noteIn = (value) => (value === KEPT || (typeof value === "string" && OWN_NOTE.test(value)) ? value : NOTE);

/** The line that ends a checkpoint's turn for `note`: a kept note's names no path. */
export const markOf = (note) => (note === KEPT ? "CHECKPOINT:" : `CHECKPOINT: ${note}`);

const REPLY = "Reply with that line alone, nothing before or after it.";

/** What a session is told that gave its note as the turn's last message and forgot the line. */
export const MESSAGE_NOTE_REQUEST =
  "Your last message is the handoff note, but it does not end with the line `CHECKPOINT:`, so Even Keel will not " +
  `hand the task to a fresh session and will wait for a reply instead. ${REPLY} Even Keel takes the note from ` +
  "the message before it.";

/** The same for a note written to its file or given to the tasks tool. */
export function writtenNoteRequest(note) {
  const wrote = note === KEPT ? `You gave the handoff note to \`${KEPT}\`` : `You wrote \`${note}\``;
  return (
    `${wrote} at the end of this turn, but your last message does not end with ` +
    `the line \`${markOf(note)}\`, so Even Keel will not hand the task to a fresh session ` +
    `and will wait for a reply instead. ${REPLY}`
  );
}

/** Whether a written path is a handoff note, the shared one or a task's own. */
export const isNotePath = (path) => typeof path === "string" && NOTE_PATH.test(path.replace(/\\/g, "/"));

/** Whether a tool is the tasks server's `handoff_write`, by whatever name the agent gives an MCP tool. */
export const isKeptCall = (name) =>
  typeof name === "string" && (name === KEPT || name.endsWith(`_${KEPT}`) || name.endsWith(`.${KEPT}`));
