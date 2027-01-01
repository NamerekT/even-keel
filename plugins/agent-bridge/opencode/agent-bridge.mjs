// The agent-bridge package's hooks for OpenCode 1.x (version 2 loads ../opencode2/), whose hooks are JS plugins run
// inside its own process: Even Keel loads every script of this folder into a chain session's config. After each tool
// call the plugin asks Even Keel what the hook commands of Claude Code and Codex ask (../hooks/opencode.mjs): the
// checkpoint nudge due goes after the tool's output. The chat's waiting messages go into the session as the user's own
// lines (../hooks/mailpost.mjs), asked after each tool call and every two seconds while the session is busy. Before a
// shell call that merges the task branch it runs the project's check, and an error thrown there keeps the call from
// running; a passed check is reported to Even Keel with the tree it ran on, as the hook command does. A shell call of
// git in a project whose git is off is refused the same way (../hooks/gitban.mjs), and so is a request to Even Keel's
// own address while the project's Protection refuses it (../hooks/addressban.mjs).
// The project's standards (../hooks/standards.mjs) work as in the hook commands: a read of a guarded file gets the
// document after its output, a first edit before it is refused by an error, and a compaction forgets what was given.
// OpenCode loads no rules file (../hooks/rule-gate.mjs, BTN-2185), so one with masks comes the same way, also after a
// shell call that names such a file and, when it is not strict, after the edit itself.
// `opencode run` has no Stop to block, so a turn that wrote the handoff note and ends without the CHECKPOINT line gets
// the line added to its text as it completes; for the same reason PR mode's mark is not held for the standards. A
// subagent runs in a session of its own, which Even Keel does not know: its calls are refused and gated by what Even
// Keel says of the root session, and it gets no nudge, mail or CHECKPOINT line. Only `server` is exported: OpenCode
// takes the module's exports for plugins.
import { mailOf } from "../hooks/evenkeel.mjs";
import { markOf } from "../hooks/handoff.mjs";
import { mailPost } from "../hooks/mailpost.mjs";
import { reminder, toolGuard } from "../hooks/opencode.mjs";

export const server = async ({ client, directory }) => {
  const mail = mailPost({ client, mailOf });
  const guard = toolGuard(directory, async (id) => (await client.session.get({ path: { id } })).data.parentID);

  return {
    "tool.execute.before": async (input, output) => {
      if (typeof input?.sessionID !== "string") return;
      const refusal = await guard.refusal(input.sessionID, input.tool, output?.args);
      if (refusal !== null) throw new Error(refusal);
    },
    "tool.execute.after": async (input, output) => {
      if (typeof input?.sessionID !== "string") return;
      guard.counted(input.sessionID, input.tool, input.args);
      if (typeof output?.output !== "string") return;
      // No Even Keel, or no answer in time, must never break the tool call.
      const [note, found] = await Promise.all([
        guard.nudge(input.sessionID),
        guard.found(input.sessionID, input.tool, input.args),
        mail.afterTool(input.sessionID),
      ]);
      if (found !== null) output.output += reminder(found);
      if (note !== null) output.output += reminder(note);
    },
    // Fires for every text part, also one followed by more tool calls: the line it adds there is not the turn's last.
    "experimental.text.complete": async (input, output) => {
      if (typeof input?.sessionID !== "string" || typeof output?.text !== "string") return;
      const owed = await guard.markOwed(input.sessionID, output.text);
      if (owed !== null) output.text = `${output.text.trimEnd()}\n\n${markOf(owed.note)}`;
    },
    event: async ({ event }) => {
      const session = event?.properties?.sessionID;
      if (typeof session !== "string") return;
      if (event.type === "session.compacted") guard.compacted(session);
      else if (event.type === "session.status") mail.status(session, event.properties.status?.type);
      else if (event.type === "session.idle") mail.status(session, "idle");
    },
  };
};
