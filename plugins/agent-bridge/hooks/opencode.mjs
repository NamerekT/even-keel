// What the plugins of both OpenCode versions do with a tool call and a turn's text (../opencode/agent-bridge.mjs for
// 1.x, ../opencode2/index.js for 2), each through its own hooks: the refusal before a call, the texts after it, the
// CHECKPOINT line owed. The two name the shell tool and the path of a file differently; both spellings are read here.
import { addressRefusal } from "./addressban.mjs";
import { chainSession, checkOf, checkpointNote, gatesOf, guardsOf, noteAtEnd, outsiderHeld, reportCheck, STATE_DIR } from "./evenkeel.mjs";
import { gitRefusal } from "./gitban.mjs";
import { hasMark, isKeptCall, isMessageNote, isNotePath, KEPT } from "./handoff.mjs";
import { mergeRefusal } from "./merges.mjs";
import { protectionRefusal } from "./protectban.mjs";
import { clearRulesHad, rulesHad, rulesOn } from "./rule-gate.mjs";
import { callOf, clearGiven, due, givenStore, shellCall, standardsOn } from "./standards.mjs";

const SHELLS = new Set(["bash", "shell"]);
const WRITES = new Set(["write", "edit", "multiedit"]);
// Even Keel counts the note when it is among the turn's last three tool calls (`noteWritten` in src/sessions/note.ts).
const NEAR_END = 3;
const PARENT_WAIT_MS = 2000;

export const reminder = (text) => `\n\n<system-reminder>\n${text}\n</system-reminder>`;

const inTime = (answer) => Promise.race([answer, new Promise((_, reject) => setTimeout(reject, PARENT_WAIT_MS).unref())]);

/** A subagent runs in a session of its own, which Even Keel does not know: the session it all started from. */
function rootFinder(parentOf) {
  const roots = new Map();
  return async (session) => {
    if (roots.has(session)) return roots.get(session);
    let id = session;
    try {
      for (let parent = await inTime(parentOf(id)); parent; parent = await inTime(parentOf(id))) id = parent;
      roots.set(session, id);
    } catch {
      // OpenCode did not answer: ask about the highest session reached, and look again at the next call.
    }
    return id;
  };
}

/**
 * `directory` — the session's folder, a task's worktree; `parentOf(session)` — the session that started it as a
 * subagent, if any. A call is `(session, tool, args)`. What Even Keel refuses or gives by the project is asked about
 * the root session, while what a session has had, its nudge, mail and note stay its own.
 */
export function toolGuard(directory, parentOf) {
  // Per session, the tool calls since this process saw it write the note, and whether that call was nested in another.
  const sinceNote = new Map();
  const rootOf = rootFinder(parentOf);

  // What a call gets from the project's standards and the rules files; Even Keel not answering leaves the call alone.
  // No text goes before a call, only a refusal: a rule an edit brings without one comes after it.
  const gate = async (moment, session, tool, args) => {
    const shell = SHELLS.has(tool);
    const call = shell ? shellCall(args?.command, args?.workdir ?? directory) : callOf(tool, args);
    if (call === null || (moment === "before" && !due(moment, call))) return null;
    const gates = await gatesOf(await rootOf(session)).catch(() => null);
    if (gates === null) return null;
    const standard = shell ? null : standardsOn(moment, call, directory, gates.standards, givenStore(STATE_DIR, session));
    const marks = rulesHad(STATE_DIR, session);
    const rule = moment === "before" ? rulesOn(call, directory, gates.rules, marks, { held: true }) : rulesOn({ ...call, kind: "read" }, directory, gates.rules, marks);
    const texts = [standard?.deny ?? standard?.give, rule?.deny ?? rule?.give].filter((text) => typeof text === "string");
    return texts.length === 0 ? null : texts.join("\n\n");
  };

  return {
    /** The reason to refuse the call, or null. Even Keel not answering, or git failing, must never block a merge. */
    refusal: async (session, tool, args) => {
      if (!SHELLS.has(tool)) return gate("before", session, tool, args).catch(() => null);
      const ofRoot = (ask) => async (...given) => ask(await rootOf(session), ...given);
      const check = ofRoot(guardsOf);
      const banned = (await gitRefusal(args?.command, check)) ?? (await protectionRefusal(args?.command, check)) ?? (await addressRefusal(args?.command, check));
      if (banned !== null) return banned;
      return mergeRefusal(args?.command, directory, ofRoot(checkOf), ofRoot(reportCheck), ofRoot(outsiderHeld)).catch(() => null);
    },

    /** Counts a call made, for `markOwed`. `nested` — it ran inside another tool, whose own call is counted after it. */
    counted: (session, tool, args, nested = false) => {
      if ((WRITES.has(tool) && isNotePath(args?.filePath ?? args?.path)) || isKeptCall(tool)) {
        sinceNote.set(session, { calls: nested ? -1 : 0, kept: nested && isKeptCall(tool) });
        return;
      }
      const note = sinceNote.get(session);
      if (note === undefined || nested) return;
      note.calls += 1;
      if (note.calls >= NEAR_END) sinceNote.delete(session);
    },

    /** The project's standards and rules that come with the call's result, or null. */
    found: (session, tool, args) => gate("after", session, tool, args).catch(() => null),

    /** The checkpoint nudge due now, or null. */
    nudge: (session) => checkpointNote(session).catch(() => null),

    /**
     * The CHECKPOINT line the turn's last text owes: `{ message: true }` for a note given as that text itself
     * (BTN-2124), whose line is the bare one, `{ note }` for one written before it, or null.
     */
    markOwed: async (session, text) => {
      if (hasMark(text)) return null;
      if (isMessageNote(text)) return (await chainSession(session).catch(() => false)) ? { message: true, note: KEPT } : null;
      const written = sinceNote.get(session);
      if (written === undefined) return null;
      const note = await noteAtEnd(session).catch(() => null);
      if (note !== null) return { message: false, note };
      // The transcript Even Keel reads names only the outer call, so a note kept from inside it is this plugin's to know.
      return written.kept && (await chainSession(session).catch(() => false)) ? { message: false, note: KEPT } : null;
    },

    /** A compaction drops what the session was given, so the documents come again. */
    compacted: (session) => {
      clearGiven(STATE_DIR, session);
      clearRulesHad(STATE_DIR, session);
    },
  };
}
