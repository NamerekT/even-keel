// The calibration text of a tool call under OpenCode 2 (../opencode2/index.js); the huly plugin has the same file. An MCP
// tool runs nested in the `execute` tool, whose program may drop a text added to the nested result, so such a text
// waits for the session's next direct call that completes, `execute` itself first.
import { writeFile } from "node:fs/promises";

const reminder = (text) => `\n\n<system-reminder>\n${text}\n</system-reminder>`;

/** `textOf(event, directory)` — the text a call earns, or null; it throws to refuse the call. */
export async function remindAfter(ctx, textOf) {
  /** By call until it ends, then by session until a result can carry it. */
  const pending = new Map();
  const owed = new Map();

  await ctx.tool.hook("execute.before", async (event) => {
    const text = await textOf(event, ctx.location?.directory ?? "");
    if (text !== null) pending.set(event.id, text);
  });

  await ctx.tool.hook("execute.after", (event) => {
    const { sessionID, id } = event;
    const text = pending.get(id);
    pending.delete(id);
    const texts = [...(owed.get(sessionID) ?? []), ...(text === undefined ? [] : [text])];
    if (texts.length === 0) return;
    const content = event.result?.content;
    if (event.codemode === true || event.status !== "completed" || (typeof content !== "string" && !Array.isArray(content))) {
      owed.set(sessionID, texts);
      return;
    }
    owed.delete(sessionID);
    const added = texts.map(reminder).join("");
    event.result.content = typeof content === "string" ? content + added : [...content, { type: "text", text: added }];
  });

  // Last: Even Keel stops a turn whose plugin left no such file (src/opencode/plugins.ts).
  if (typeof ctx.options?.loaded === "string") await writeFile(ctx.options.loaded, "").catch(() => {});
}
