// The agent-bridge package's hooks for OpenCode 2, which loads a folder with a default export and gives its `setup` the
// hooks to register. It does what ../opencode/agent-bridge.mjs does under 1.x (../hooks/opencode.mjs), but for three
// things (BTN-2326, from the sources of 2.6.7):
// - An MCP tool runs nested in the `execute` tool, whose program may drop a text added to the nested result. So what a
//   nested call earned waits for the session's next direct call, `execute` itself first; the nudge and the chat's
//   messages are asked on direct calls only.
// - No hook edits the turn's last text. A turn that owes the CHECKPOINT line is asked for it before the session goes
//   idle, as the Stop hook of Claude Code asks; once a session and process, or a model that ignores it would loop.
// - The events come as a stream, not as a hook.
// The file named in the `loaded` option is written last: a turn without it is stopped (src/opencode/plugins.ts).
import { writeFile } from "node:fs/promises";
import { mailOf } from "../hooks/evenkeel.mjs";
import { MESSAGE_NOTE_REQUEST, writtenNoteRequest } from "../hooks/handoff.mjs";
import { mailMark, mailPost } from "../hooks/mailpost.mjs";
import { reminder, toolGuard } from "../hooks/opencode.mjs";

const IDLE = new Set(["session.execution.succeeded", "session.execution.failed", "session.execution.interrupted"]);

/** `content` of a tool's result with `text` after it. */
const withText = (content, text) => (typeof content === "string" ? content + text : [...content, { type: "text", text }]);

/** The text the turn ends with: the last one of the last answer, whose tool calls would mean the turn goes on. */
function lastText(messages) {
  const answer = messages?.findLast?.((message) => message?.type === "assistant");
  const text = answer?.content?.findLast?.((part) => part?.type === "text")?.text;
  return typeof text === "string" ? text : null;
}

export default {
  id: "even-keel.agent-bridge",
  async setup(ctx) {
    const guard = toolGuard(ctx.location.directory, async (sessionID) => (await ctx.session.get({ sessionID })).parentID);
    const mail = mailPost({
      mailOf,
      post: (sessionID, text) => ctx.session.prompt({ sessionID, text, metadata: mailMark(text), delivery: "steer" }),
    });
    /** Per session, the texts earned by calls whose result could not carry them. */
    const owed = new Map();
    const asked = new Set();
    let listening = true;

    await ctx.tool.hook("execute.before", async (event) => {
      // The run's start may have passed before this plugin was set up.
      if (listening) mail.status(event.sessionID, "busy");
      const refusal = await guard.refusal(event.sessionID, event.tool, event.input);
      if (refusal !== null) throw new Error(refusal);
    });

    await ctx.tool.hook("execute.after", async (event) => {
      const { sessionID, tool, input } = event;
      const nested = event.codemode === true;
      guard.counted(sessionID, tool, input, nested);
      if (event.status !== "completed") return;
      const [found, note] = await Promise.all([
        guard.found(sessionID, tool, input),
        nested ? null : guard.nudge(sessionID),
        nested ? null : mail.afterTool(sessionID),
      ]);
      const texts = [...(owed.get(sessionID) ?? []), found, note].filter((text) => typeof text === "string");
      if (texts.length === 0) return;
      const content = event.result?.content;
      if (nested || (typeof content !== "string" && !Array.isArray(content))) {
        owed.set(sessionID, texts);
        return;
      }
      owed.delete(sessionID);
      event.result.content = withText(content, texts.map(reminder).join(""));
    });

    // Runs before the session goes idle; a message admitted here goes on with the same run.
    await ctx.session.hook("experimental.idle", async ({ sessionID }) => {
      if (asked.has(sessionID)) return;
      try {
        const text = lastText(await ctx.session.context({ sessionID }));
        const mark = text === null ? null : await guard.markOwed(sessionID, text);
        if (mark === null) return;
        asked.add(sessionID);
        await ctx.session.synthetic({
          sessionID,
          text: mark.message ? MESSAGE_NOTE_REQUEST : writtenNoteRequest(mark.note),
          description: "Even Keel asks for the CHECKPOINT line",
        });
      } catch {
        // The turn ends without the line, and Even Keel waits for a reply as it does for any other turn.
      }
    });

    const events = ctx.event.subscribe()[Symbol.asyncIterator]();
    const listen = async () => {
      for (;;) {
        const { done, value } = await events.next();
        if (done === true || !listening) return;
        const session = value?.data?.sessionID;
        if (typeof session !== "string") continue;
        if (value.type === "session.execution.started") mail.status(session, "busy");
        else if (IDLE.has(value.type)) mail.status(session, "idle");
        else if (value.type === "session.compaction.ended") {
          owed.delete(session);
          guard.compacted(session);
        }
      }
    };
    // With no stream nothing would end a session's poll, so the mail is left to the tool calls.
    const stop = () => {
      listening = false;
      mail.stop();
    };
    void listen().then(stop, stop);

    if (typeof ctx.options?.loaded === "string") await writeFile(ctx.options.loaded, "").catch(() => {});
    return () => {
      stop();
      // Not awaited: a stream waiting for its next event may answer only with that event.
      void Promise.resolve(events.return?.()).catch(() => {});
    };
  },
};
