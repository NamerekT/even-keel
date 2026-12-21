// The agent-bridge package's hooks for OpenCode, whose hooks are JS plugins run inside its own process: Even Keel
// loads every script of this folder into a chain session's config. After each tool call the plugin asks Even Keel
// what the hook commands of Claude Code and Codex ask (../hooks/evenkeel.mjs): the checkpoint nudge due goes after the
// tool's output. The chat's waiting messages go into the session as the user's own lines (../hooks/mailpost.mjs),
// asked after each tool call and every two seconds while the session is busy. Before a shell
// call that merges the task branch it runs the project's check, and an error thrown there keeps the call from running;
// a passed check is reported to Even Keel with the tree it ran on, as the hook command does. A shell call of git in a
// project whose git is off is refused the same way (../hooks/gitban.mjs), and so is a request to Even Keel's own
// address while the project's Protection refuses it (../hooks/addressban.mjs).
// The project's standards (../hooks/standards.mjs) work as in the hook commands: a read of a guarded file gets the
// document after its output, a first edit before it is refused by an error, and a compaction forgets what was given.
// OpenCode loads no rules file (../hooks/rule-gate.mjs, BTN-2185), so one with masks comes the same way, also after a
// shell call that names such a file and, when it is not strict, after the edit itself.
// `opencode run` has no Stop to block, so a turn that wrote the handoff note and ends without the CHECKPOINT line gets
// the line added to its text as it completes; for the same reason PR mode's mark is not held for the standards. A
// subagent runs in a session of its own, which Even Keel does not know, so it is left alone. Only `server` is
// exported: OpenCode takes the module's exports for plugins.
import { addressRefusal } from "../hooks/addressban.mjs";
import { chainSession, checkOf, checkpointNote, gatesOf, guardsOf, mailOf, noteAtEnd, outsiderHeld, reportCheck, STATE_DIR } from "../hooks/evenkeel.mjs";
import { gitRefusal } from "../hooks/gitban.mjs";
import { hasMark, isKeptCall, isMessageNote, isNotePath, markOf } from "../hooks/handoff.mjs";
import { mailPost } from "../hooks/mailpost.mjs";
import { mergeRefusal } from "../hooks/merges.mjs";
import { clearRulesHad, rulesHad, rulesOn } from "../hooks/rule-gate.mjs";
import { callOf, clearGiven, due, givenStore, shellCall, standardsOn } from "../hooks/standards.mjs";

const WRITES = new Set(["write", "edit", "multiedit"]);
// Even Keel counts the note when it is among the turn's last three tool calls (`noteWritten` in src/sessions/note.ts).
const NEAR_END = 3;

const reminder = (text) => `\n\n<system-reminder>\n${text}\n</system-reminder>`;

export const server = async ({ client, directory }) => {
  const mail = mailPost({ client, mailOf });
  // Per session, the tool calls since this process saw it write the note: Even Keel is asked only then.
  const sinceNote = new Map();
  const counted = (input) => {
    if ((WRITES.has(input.tool) && isNotePath(input.args?.filePath)) || isKeptCall(input.tool)) sinceNote.set(input.sessionID, 0);
    else if (sinceNote.has(input.sessionID)) {
      const calls = sinceNote.get(input.sessionID) + 1;
      if (calls < NEAR_END) sinceNote.set(input.sessionID, calls);
      else sinceNote.delete(input.sessionID);
    }
  };

  // What a call gets from the project's standards and the rules files; Even Keel not answering leaves the call alone.
  // No text goes before a call, only a refusal: a rule an edit brings without one comes after it.
  const gate = async (moment, input, args) => {
    const call = input.tool === "bash" ? shellCall(args?.command, args?.workdir ?? directory) : callOf(input.tool, args);
    if (call === null || (moment === "before" && !due(moment, call))) return null;
    const gates = await gatesOf(input.sessionID).catch(() => null);
    if (gates === null) return null;
    const standard = input.tool === "bash" ? null : standardsOn(moment, call, directory, gates.standards, givenStore(STATE_DIR, input.sessionID));
    const marks = rulesHad(STATE_DIR, input.sessionID);
    const rule = moment === "before" ? rulesOn(call, directory, gates.rules, marks, { held: true }) : rulesOn({ ...call, kind: "read" }, directory, gates.rules, marks);
    const texts = [standard?.deny ?? standard?.give, rule?.deny ?? rule?.give].filter((text) => typeof text === "string");
    return texts.length === 0 ? null : texts.join("\n\n");
  };

  return {
    "tool.execute.before": async (input, output) => {
      if (typeof input?.sessionID !== "string") return;
      if (input.tool !== "bash") {
        const refusal = await gate("before", input, output?.args).catch(() => null);
        if (refusal !== null) throw new Error(refusal);
        return;
      }
      const check = () => guardsOf(input.sessionID);
      const banned = (await gitRefusal(output?.args?.command, check)) ?? (await addressRefusal(output?.args?.command, check));
      if (banned !== null) throw new Error(banned);
      // Even Keel not answering, or git failing, must never block a merge.
      const text = await mergeRefusal(
        output?.args?.command,
        directory,
        () => checkOf(input.sessionID),
        (tree, commands) => reportCheck(input.sessionID, tree, commands),
        (files) => outsiderHeld(input.sessionID, files),
      ).catch(() => null);
      if (text !== null) throw new Error(text);
    },
    "tool.execute.after": async (input, output) => {
      if (typeof input?.sessionID !== "string") return;
      counted(input);
      if (typeof output?.output !== "string") return;
      // No Even Keel, or no answer in time, must never break the tool call.
      const [note, found] = await Promise.all([
        checkpointNote(input.sessionID).catch(() => null),
        gate("after", input, input.args).catch(() => null),
        mail.afterTool(input.sessionID),
      ]);
      if (found !== null) output.output += reminder(found);
      if (note !== null) output.output += reminder(note);
    },
    // Fires for every text part, also one followed by more tool calls: the line it adds there is not the turn's last.
    "experimental.text.complete": async (input, output) => {
      if (typeof input?.sessionID !== "string" || typeof output?.text !== "string" || hasMark(output.text)) return;
      // A note given as the message itself (BTN-2124): its line is the bare one.
      if (isMessageNote(output.text)) {
        if (await chainSession(input.sessionID).catch(() => false)) output.text = `${output.text.trimEnd()}\n\nCHECKPOINT:`;
        return;
      }
      if (!sinceNote.has(input.sessionID)) return;
      const note = await noteAtEnd(input.sessionID).catch(() => null);
      if (note === null) return;
      output.text = `${output.text.trimEnd()}\n\n${markOf(note)}`;
    },
    event: async ({ event }) => {
      const session = event?.properties?.sessionID;
      if (typeof session !== "string") return;
      if (event.type === "session.compacted") {
        clearGiven(STATE_DIR, session);
        clearRulesHad(STATE_DIR, session);
      } else if (event.type === "session.status") mail.status(session, event.properties.status?.type);
      else if (event.type === "session.idle") mail.status(session, "idle");
    },
  };
};
