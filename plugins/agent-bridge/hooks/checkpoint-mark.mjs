#!/usr/bin/env node
// Stop guard: a session that gave the handoff note at the end of its turn — as its last message under the note's head,
// or written to the note file or the tasks tool — but closed without the CHECKPOINT line is sent back to add the line.
// Whether the turn wrote the note comes from Even Keel, which reads the transcript of either agent.
import { readFileSync } from "node:fs";
import { chainSession, noteAtEnd } from "./evenkeel.mjs";
import { hasMark, isMessageNote, KEPT, markOf } from "./handoff.mjs";

const REPLY = "Reply with that line alone, nothing before or after it.";

async function main() {
  const input = JSON.parse(readFileSync(0, "utf8"));
  if (!input || input.stop_hook_active || input.agent_id || !input.session_id) return;
  if (typeof input.last_assistant_message !== "string" || hasMark(input.last_assistant_message)) return;
  if (isMessageNote(input.last_assistant_message)) {
    if (!(await chainSession(input.session_id))) return;
    return block(
      "Your last message is the handoff note, but it does not end with the line `CHECKPOINT:`, so Even Keel will not " +
        `hand the task to a fresh session and will wait for a reply instead. ${REPLY} Even Keel takes the note from ` +
        "the message before it.",
    );
  }
  const note = await noteAtEnd(input.session_id);
  if (note === null) return;
  const wrote = note === KEPT ? `You gave the handoff note to \`${KEPT}\`` : `You wrote \`${note}\``;
  block(
    `${wrote} at the end of this turn, but your last message does not end with ` +
      `the line \`${markOf(note)}\`, so Even Keel will not hand the task to a fresh session ` +
      `and will wait for a reply instead. ${REPLY}`,
  );
}

function block(reason) {
  process.stdout.write(JSON.stringify({ decision: "block", reason }));
}

// No Even Keel, or no answer in time, must never keep the session from stopping.
main().catch(() => {});
