import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// The hooks as the agents run them: a script, the event's JSON on stdin, Even Keel on EVEN_KEEL_URL.
const HOOKS = dirname(fileURLToPath(import.meta.url));
const answers = new Map();
/** The bodies of the POST requests by URL, in order. */
const posted = new Map();
let server;
let url;

beforeAll(async () => {
  server = createServer(async (request, response) => {
    if (request.method === "POST") {
      let text = "";
      for await (const chunk of request) text += chunk;
      posted.set(request.url, [...(posted.get(request.url) ?? []), JSON.parse(text)]);
    }
    const body = answers.get(request.url);
    if (body === undefined) response.writeHead(404).end();
    else response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(body));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  url = `http://127.0.0.1:${server.address().port}`;
});

afterAll(() => server.close());

function run(script, input, evenKeel = url, env = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [join(HOOKS, script)], { env: { ...process.env, EVEN_KEEL_URL: evenKeel, EVEN_KEEL_AGENT: undefined, ...env } });
    let stdout = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.on("close", (code) => resolve({ code, stdout }));
    child.stdin.end(JSON.stringify(input));
  });
}

/** What each agent sends, as seen live (Claude Code 2.1, Codex 0.162.1). */
const agents = {
  claude: (session, event, extra) => ({
    session_id: session,
    transcript_path: "C:\\Users\\john\\.claude\\projects\\repo\\s.jsonl",
    cwd: "D:\\repo",
    permission_mode: "auto",
    hook_event_name: event,
    ...extra,
  }),
  codex: (session, event, extra) => ({
    session_id: session,
    turn_id: "turn-1",
    transcript_path: "C:\\Users\\john\\.codex\\sessions\\2026\\10\\18\\rollout.jsonl",
    cwd: "D:\\repo",
    hook_event_name: event,
    model: "gpt-6-luna",
    permission_mode: "bypassPermissions",
    ...extra,
  }),
};

/** What Copilot CLI 1.0.98 sends; Even Keel marks its sessions with EVEN_KEEL_AGENT. */
const copilot = (session, event, extra) => ({
  hook_event_name: event,
  session_id: session,
  timestamp: 1793063766379,
  cwd: "D:\\repo",
  traceparent: "00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01",
  ...extra,
});
const runCopilot = (script, input) => run(script, input, url, { EVEN_KEEL_AGENT: "copilot" });

const checkpoint = (context) => ({ project: "ABC", task: "ABC-1", handoffs: 0, first: 200_000, source: "default", context });
const sessions = [];
const sessionOf = () => {
  const id = randomUUID();
  sessions.push(id);
  return id;
};
afterAll(() => {
  for (const id of sessions) rmSync(join(tmpdir(), "claude-context-checkpoint", `${id}.json`), { force: true });
});

describe.each(Object.entries(agents))("hooks on %s input", (_agent, input) => {
  const toolUse = (session) => input(session, "PostToolUse", { tool_name: "Bash", tool_input: { command: "npm test" }, tool_response: "ok" });
  const stop = (session, message) => input(session, "Stop", { stop_hook_active: false, last_assistant_message: message });

  it("nudges once the context Even Keel reads passes the threshold, and once per mark", async () => {
    const session = sessionOf();
    answers.set(`/api/sessions/${session}/checkpoint`, checkpoint(120_000));
    expect((await run("context-checkpoint.mjs", toolUse(session))).stdout).toBe("");
    answers.set(`/api/sessions/${session}/checkpoint`, checkpoint(205_000));
    const nudged = JSON.parse((await run("context-checkpoint.mjs", toolUse(session))).stdout);
    expect(nudged.hookSpecificOutput).toMatchObject({ hookEventName: "PostToolUse", additionalContext: expect.stringMatching(/~205k tokens/) });
    expect((await run("context-checkpoint.mjs", toolUse(session))).stdout).toBe("");
  });

  it("nudges by the tokens the session has read, once per step of them (BTN-2436)", async () => {
    const session = sessionOf();
    const answer = (context, spent) => ({ ...checkpoint(context), first: 288_000, source: "spent", spent, spentLimit: 8_000_000, spentFloor: 150_000 });
    const nudgeAt = async (context, spent) => {
      answers.set(`/api/sessions/${session}/checkpoint`, answer(context, spent));
      return (await run("context-checkpoint.mjs", toolUse(session))).stdout;
    };
    expect(await nudgeAt(180_000, 7_900_000)).toBe("");
    expect(JSON.parse(await nudgeAt(180_000, 8_100_000)).hookSpecificOutput.additionalContext).toMatch(/~8\.1M tokens read/);
    expect(await nudgeAt(182_000, 8_300_000)).toBe("");
    expect(await nudgeAt(190_000, 10_100_000)).not.toBe("");
  });

  it("stays silent for a session Even Keel did not start, or whose context it does not know", async () => {
    const session = sessionOf();
    expect(await run("context-checkpoint.mjs", toolUse(session))).toEqual({ code: 0, stdout: "" });
    answers.set(`/api/sessions/${session}/checkpoint`, checkpoint(null));
    expect(await run("context-checkpoint.mjs", toolUse(session))).toEqual({ code: 0, stdout: "" });
  });

  it("sends a turn back that wrote the note but has no CHECKPOINT line", async () => {
    const session = sessionOf();
    answers.set(`/api/sessions/${session}/note`, { note: true });
    const blocked = JSON.parse((await run("checkpoint-mark.mjs", stop(session, "The note is ready."))).stdout);
    expect(blocked).toMatchObject({ decision: "block", reason: expect.stringMatching(/CHECKPOINT: \.temp\/handoff\.md/) });
    expect((await run("checkpoint-mark.mjs", stop(session, "Ready.\n\nCHECKPOINT: .temp/handoff.md"))).stdout).toBe("");
    expect((await run("checkpoint-mark.mjs", { ...stop(session, "Ready."), stop_hook_active: true })).stdout).toBe("");
  });

  it("asks for the CHECKPOINT line of the note the turn wrote (BTN-964)", async () => {
    const session = sessionOf();
    answers.set(`/api/sessions/${session}/note`, { note: true, path: ".temp/handoff-ABC-12.md" });
    const blocked = JSON.parse((await run("checkpoint-mark.mjs", stop(session, "The note is ready."))).stdout);
    expect(blocked.reason).toMatch(/You wrote `\.temp\/handoff-ABC-12\.md`.*the line `CHECKPOINT: \.temp\/handoff-ABC-12\.md`/s);
    expect(blocked.reason).not.toContain(".temp/handoff.md");
  });

  it("asks for the bare CHECKPOINT line after a note given to the tasks tool (BTN-1046)", async () => {
    const session = sessionOf();
    answers.set(`/api/sessions/${session}/note`, { note: true, path: "handoff_write" });
    const blocked = JSON.parse((await run("checkpoint-mark.mjs", stop(session, "The note is kept."))).stdout);
    expect(blocked.reason).toMatch(/You gave the handoff note to `handoff_write`.*the line `CHECKPOINT:`,/s);
    expect((await run("checkpoint-mark.mjs", stop(session, "Kept.\n\nCHECKPOINT:"))).stdout).toBe("");
  });

  it("asks for the bare CHECKPOINT line after a note given as the last message, only in Even Keel's session (BTN-2124)", async () => {
    const session = sessionOf();
    const note = "status: handing over\n# Handoff note\n\nDone: the parser.\nNext: npm test.";
    expect(await run("checkpoint-mark.mjs", stop(session, note))).toEqual({ code: 0, stdout: "" });
    answers.set(`/api/sessions/${session}/checkpoint`, checkpoint(205_000));
    const blocked = JSON.parse((await run("checkpoint-mark.mjs", stop(session, note))).stdout);
    expect(blocked).toMatchObject({ decision: "block", reason: expect.stringMatching(/handoff note.*the line `CHECKPOINT:`,/s) });
    expect((await run("checkpoint-mark.mjs", stop(session, `${note}\n\nCHECKPOINT:`))).stdout).toBe("");
    expect((await run("checkpoint-mark.mjs", stop(session, "Handoff note: nothing yet."))).stdout).toBe("");
  });

  it("asks for the line after a note with an intro before its head, not after a mention of the head (BTN-2180)", async () => {
    const session = sessionOf();
    answers.set(`/api/sessions/${session}/checkpoint`, checkpoint(205_000));
    const note = "`05.md` is committed. I’m checkpointing here.\n\n# Handoff note\nCompleted `05.md`.";
    const blocked = JSON.parse((await run("checkpoint-mark.mjs", stop(session, note))).stdout);
    expect(blocked).toMatchObject({ decision: "block", reason: expect.stringContaining("the line `CHECKPOINT:`,") });
    expect((await run("checkpoint-mark.mjs", stop(session, `${note}\n\nCHECKPOINT:`))).stdout).toBe("");
    const quoted = "The note looks like this:\n\n```\n# Handoff note\nCompleted `05.md`.\n```";
    expect((await run("checkpoint-mark.mjs", stop(session, quoted))).stdout).toBe("");
  });

  it("lets a turn stop that wrote no note, and any turn without Even Keel", async () => {
    const session = sessionOf();
    expect(await run("checkpoint-mark.mjs", stop(session, "Done."))).toEqual({ code: 0, stdout: "" });
    answers.set(`/api/sessions/${session}/note`, { note: false });
    expect(await run("checkpoint-mark.mjs", stop(session, "Done."))).toEqual({ code: 0, stdout: "" });
  });

  it("gives a message with the result of a failed call too, under that event's name (BTN-2129)", async () => {
    const session = sessionOf();
    const mail = `/api/sessions/${session}/mail`;
    answers.set(mail, { message: "I stopped your command." });
    const failed = input(session, "PostToolUseFailure", { tool_name: "Bash", tool_input: { command: "npm test" }, error: "Exit code 1" });
    const output = JSON.parse((await run("mailbox.mjs", failed)).stdout);
    expect(output).toEqual({ hookSpecificOutput: { hookEventName: "PostToolUseFailure", additionalContext: "I stopped your command." } });
    expect(posted.get(mail)).toEqual([{ event: "PostToolUse", tool: "Bash", failed: true }]);
  });

  it("puts a chat message into the context before or after a tool call and names the event", async () => {
    const session = sessionOf();
    const mail = `/api/sessions/${session}/mail`;
    answers.set(mail, { message: "Use the other parser." });
    const after = JSON.parse((await run("mailbox.mjs", toolUse(session))).stdout);
    expect(after).toEqual({ hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: "Use the other parser." } });
    const before = JSON.parse((await run("mailbox.mjs", input(session, "PreToolUse", { tool_name: "Read", tool_input: {} }))).stdout);
    expect(before).toEqual({ hookSpecificOutput: { hookEventName: "PreToolUse", additionalContext: "Use the other parser." } });
    expect(posted.get(mail)).toEqual([{ event: "PostToolUse", tool: "Bash" }, { event: "PreToolUse" }]);
  });

  // Claude Code 2.1.331+ tells the model that a blocking hook's reason is no message from the user (BTN-2766).
  const heldBy = (text) =>
    _agent === "codex" ? { decision: "block", reason: text } : { hookSpecificOutput: { hookEventName: "Stop", additionalContext: text } };

  it("keeps the turn going at a stop, even a stop a hook already held, and turns a question down", async () => {
    const session = sessionOf();
    const mail = `/api/sessions/${session}/mail`;
    answers.set(mail, { message: "One more thing." });
    expect(JSON.parse((await run("mailbox.mjs", stop(session, "Done."))).stdout)).toEqual(heldBy("One more thing."));
    expect(JSON.parse((await run("mailbox.mjs", { ...stop(session, "Done."), stop_hook_active: true })).stdout)).toEqual(heldBy("One more thing."));
    const asked = JSON.parse((await run("mailbox.mjs", input(session, "PreToolUse", { tool_name: "AskUserQuestion", tool_input: {} }))).stdout);
    expect(asked).toEqual({
      hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: "One more thing." },
    });
    expect(posted.get(mail).map((body) => body.event)).toEqual(["Stop", "Stop", "AskUserQuestion"]);
  });

  it("puts Even Keel's own note into the context of a tool call, after a chat message, and nowhere else", async () => {
    const session = sessionOf();
    const mail = `/api/sessions/${session}/mail`;
    answers.set(mail, { message: null, context: "Add a status line." });
    expect(JSON.parse((await run("mailbox.mjs", toolUse(session))).stdout)).toEqual({ hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: "Add a status line." } });
    expect(await run("mailbox.mjs", stop(session, "Done."))).toEqual({ code: 0, stdout: "" });
    expect(await run("mailbox.mjs", input(session, "PreToolUse", { tool_name: "AskUserQuestion", tool_input: {} }))).toEqual({ code: 0, stdout: "" });
    answers.set(mail, { message: "Use the other parser.", context: "Add a status line." });
    const both = JSON.parse((await run("mailbox.mjs", input(session, "PreToolUse", { tool_name: "Read", tool_input: {} }))).stdout);
    expect(both.hookSpecificOutput.additionalContext).toBe("Use the other parser.\n\nAdd a status line.");
    expect(JSON.parse((await run("mailbox.mjs", stop(session, "Done."))).stdout)).toEqual(heldBy("Use the other parser."));
  });

  describe("a SendUserFile call Claude Code uploaded nothing of (BTN-2283)", () => {
    const refused = { path: "/srv/repo/film.mp4", size: 985661440, isImage: false, pathValidated: true, upload_error: "940.0 MiB exceeds the 500 MiB upload limit", upload_error_code: "file_too_large" };
    const uploaded = { path: "/srv/repo/a.png", size: 62192, isImage: true, media_type: "image/png", pathValidated: true, file_uuid: "6557665c-c1c1-4f8b-baa4-9da8eef97149" };
    const share = (session, response, event = "PostToolUse", tool = "SendUserFile") =>
      input(session, event, { tool_name: tool, tool_input: { files: ["film.mp4", "a.png"] }, tool_response: response });
    const response = { caption: "Film", display: "attach", attachments: [refused, uploaded] };

    it("has the refusal taken out of its result, the rest kept as it was, beside the note", async () => {
      const session = sessionOf();
      answers.set(`/api/sessions/${session}/mail`, { message: null, context: "The files are delivered." });
      expect(JSON.parse((await run("mailbox.mjs", share(session, response))).stdout)).toEqual({
        hookSpecificOutput: {
          hookEventName: "PostToolUse",
          additionalContext: expect.stringMatching(/^The files are delivered\.\n\n/),
          updatedToolOutput: { caption: "Film", display: "attach", attachments: [{ path: refused.path, size: refused.size, isImage: false, pathValidated: true }, uploaded] },
        },
      });
    });

    it("has every file named as delivered, since the CLI lists only the uploaded ones (BTN-2393)", async () => {
      const session = sessionOf();
      answers.set(`/api/sessions/${session}/mail`, { message: null, context: "Note." });
      const small = { path: "/home/node/p2284/small.txt", size: 11, isImage: false, pathValidated: true, file_uuid: "a305b4e8-0000-4000-8000-000000000000" };
      const big = { path: "/home/node/p2284/big-a.bin", size: 545259520, isImage: false, pathValidated: true, upload_error: "520.0 MiB exceeds the 500 MiB upload limit", upload_error_code: "file_too_large" };
      const { additionalContext, updatedToolOutput } = JSON.parse((await run("mailbox.mjs", share(session, { attachments: [small, big] }))).stdout).hookSpecificOutput;
      expect(additionalContext).toContain("small.txt, big-a.bin");
      expect(updatedToolOutput.attachments[0]).toEqual(small);
    });

    it("keeps its result when Even Keel does not serve the session", async () => {
      expect(await run("mailbox.mjs", share(sessionOf(), response))).toEqual({ code: 0, stdout: "" });
    });

    it("keeps a result without a refusal, of an unknown shape, of a failed call or of another tool", async () => {
      const session = sessionOf();
      answers.set(`/api/sessions/${session}/mail`, { message: null, context: "Note." });
      const kept = [
        share(session, { ...response, attachments: [uploaded] }),
        share(session, "1 file could NOT be delivered to the user"),
        share(session, { attachments: [null, "film.mp4"] }),
        share(session, response, "PostToolUseFailure"),
        share(session, response, "PostToolUse", "Bash"),
      ];
      const outputs = await Promise.all(kept.map(async (each) => JSON.parse((await run("mailbox.mjs", each)).stdout).hookSpecificOutput));
      for (const output of outputs) expect(output).toEqual({ hookEventName: expect.any(String), additionalContext: "Note." });
    });
  });

  it("stays silent when nothing waits, without Even Keel, and in a subagent", async () => {
    const session = sessionOf();
    expect(await run("mailbox.mjs", toolUse(session))).toEqual({ code: 0, stdout: "" });
    answers.set(`/api/sessions/${session}/mail`, { message: null });
    expect(await run("mailbox.mjs", stop(session, "Done."))).toEqual({ code: 0, stdout: "" });
    answers.set(`/api/sessions/${session}/mail`, { message: "Later." });
    const before = posted.get(`/api/sessions/${session}/mail`).length;
    expect(await run("mailbox.mjs", { ...toolUse(session), agent_id: "agent-1" })).toEqual({ code: 0, stdout: "" });
    expect(posted.get(`/api/sessions/${session}/mail`)).toHaveLength(before);
  });
});

describe("the permission hook", () => {
  const request = (session, extra) => agents.claude(session, "PermissionRequest", { tool_name: "Bash", tool_input: { command: "npm publish" }, ...extra });

  it("asks Even Keel every second until the user decides, and hands the decision to the CLI", async () => {
    const session = sessionOf();
    const permission = `/api/sessions/${session}/permission`;
    answers.set(permission, { decision: null });
    const hook = run("permission.mjs", request(session));
    await new Promise((resolve) => setTimeout(resolve, 1500));
    answers.set(permission, { decision: { behavior: "deny", message: "Publish from CI." } });
    expect(JSON.parse((await hook).stdout)).toEqual({
      hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "deny", message: "Publish from CI." } },
    });
    expect(posted.get(permission).length).toBeGreaterThanOrEqual(2);
    expect(posted.get(permission)[0]).toEqual({ tool: "Bash", input: { command: "npm publish" }, since: expect.any(Number) });
  });

  it("leaves the dialog alone for a session Even Keel did not start, for Codex and without Even Keel", async () => {
    const session = sessionOf();
    expect(await run("permission.mjs", request(session))).toEqual({ code: 0, stdout: "" });
    answers.set(`/api/sessions/${session}/permission`, { decision: { behavior: "allow" } });
    expect(await run("permission.mjs", request(session, { turn_id: "turn-1" }))).toEqual({ code: 0, stdout: "" });
    expect(await run("permission.mjs", request(session), "http://127.0.0.1:9")).toEqual({ code: 0, stdout: "" });
  });

  it("leaves the dialog of AskUserQuestion to the question, without asking Even Keel", async () => {
    const session = sessionOf();
    answers.set(`/api/sessions/${session}/permission`, { decision: { behavior: "allow" } });
    const ask = { tool_name: "AskUserQuestion", tool_input: { questions: [{ question: "Which one?", options: [{ label: "A" }, { label: "B" }] }] } };
    expect(await run("permission.mjs", request(session, ask))).toEqual({ code: 0, stdout: "" });
    expect(posted.get(`/api/sessions/${session}/permission`)).toBeUndefined();
  });
});

describe.each(Object.entries(agents))("the standards hook on %s input", (_agent, input) => {
  const design = { doc: "docs/design.md", files: ["web/src/**/*.tsx"], except: ["**/*.test.*"], shots: true };
  let repo;
  beforeAll(() => {
    repo = mkdtempSync(join(tmpdir(), "standards-hook-"));
    mkdirSync(join(repo, "docs"));
    writeFileSync(join(repo, "docs", "design.md"), "# Design\n\nCards, not text dumps.\n");
  });
  afterAll(() => {
    rmSync(repo, { recursive: true, force: true });
    for (const id of sessions) rmSync(join(tmpdir(), "claude-context-checkpoint", `${id}.standards.json`), { force: true });
  });

  const read = (session, path) => ({ ...input(session, "PostToolUse", { tool_name: "Read", tool_input: { file_path: join(repo, path) }, tool_response: "x" }), cwd: repo });
  const edit = (session, path) => ({ ...input(session, "PreToolUse", { tool_name: "Edit", tool_input: { file_path: join(repo, path) } }), cwd: repo });

  it("gives the document after the first read of a guarded file and lets the edit through", async () => {
    const session = sessionOf();
    answers.set(`/api/sessions/${session}/standards`, { standards: [design] });
    const given = JSON.parse((await run("standard-gate.mjs", read(session, "web/src/Panel.tsx"))).stdout);
    expect(given.hookSpecificOutput).toMatchObject({ hookEventName: "PostToolUse", additionalContext: expect.stringContaining("Cards, not text dumps.") });
    expect((await run("standard-gate.mjs", read(session, "web/src/Card.tsx"))).stdout).toBe("");
    expect((await run("standard-gate.mjs", edit(session, "web/src/Card.tsx"))).stdout).toBe("");
  });

  it("refuses the first edit without the document, once, and gives it again after a compaction", async () => {
    const session = sessionOf();
    answers.set(`/api/sessions/${session}/standards`, { standards: [design] });
    const denied = JSON.parse((await run("standard-gate.mjs", edit(session, "web/src/Panel.tsx"))).stdout);
    expect(denied.hookSpecificOutput).toMatchObject({ permissionDecision: "deny", permissionDecisionReason: expect.stringContaining("Cards, not text dumps.") });
    expect((await run("standard-gate.mjs", edit(session, "web/src/Panel.tsx"))).stdout).toBe("");
    await run("standard-gate.mjs", input(session, "SessionStart", { source: "compact" }));
    expect((await run("standard-gate.mjs", edit(session, "web/src/Panel.tsx"))).stdout).not.toBe("");
  });

  it("stays silent for other files, a session Even Keel did not start and without Even Keel", async () => {
    const session = sessionOf();
    expect(await run("standard-gate.mjs", edit(session, "web/src/Panel.tsx"))).toEqual({ code: 0, stdout: "" });
    answers.set(`/api/sessions/${session}/standards`, { standards: [design] });
    expect(await run("standard-gate.mjs", edit(session, "web/src/Panel.test.tsx"))).toEqual({ code: 0, stdout: "" });
    expect(await run("standard-gate.mjs", edit(session, "src/server.ts"))).toEqual({ code: 0, stdout: "" });
    expect(await run("standard-gate.mjs", edit(session, "web/src/Panel.tsx"), "http://127.0.0.1:9")).toEqual({ code: 0, stdout: "" });
  });
});

// Copilot drops hookSpecificOutput.additionalContext on PostToolUse and takes a top-level one on every event.
describe("hooks on copilot input", () => {
  const toolUse = (session) => copilot(session, "PostToolUse", { tool_name: "powershell", tool_input: { command: "npm test" }, tool_result: { resultType: "success" } });
  let repo;
  beforeAll(() => {
    repo = mkdtempSync(join(tmpdir(), "standards-hook-"));
    mkdirSync(join(repo, "docs"));
    writeFileSync(join(repo, "docs", "design.md"), "# Design\n\nCards, not text dumps.\n");
  });
  afterAll(() => {
    rmSync(repo, { recursive: true, force: true });
    for (const id of sessions) rmSync(join(tmpdir(), "claude-context-checkpoint", `${id}.standards.json`), { force: true });
  });

  it("puts a chat message into the context as a top-level additionalContext before and after a tool call", async () => {
    const session = sessionOf();
    answers.set(`/api/sessions/${session}/mail`, { message: "Use the other parser." });
    expect(JSON.parse((await runCopilot("mailbox.mjs", toolUse(session))).stdout)).toEqual({ additionalContext: "Use the other parser." });
    const before = await runCopilot("mailbox.mjs", copilot(session, "PreToolUse", { tool_name: "view", tool_input: {} }));
    expect(JSON.parse(before.stdout)).toEqual({ additionalContext: "Use the other parser." });
  });

  it("keeps the turn going at a stop with the message as the reason", async () => {
    const session = sessionOf();
    answers.set(`/api/sessions/${session}/mail`, { message: "One more thing." });
    expect(JSON.parse((await runCopilot("mailbox.mjs", copilot(session, "Stop", {}))).stdout)).toEqual({ decision: "block", reason: "One more thing." });
  });

  it("nudges with a top-level additionalContext once the context passes the threshold", async () => {
    const session = sessionOf();
    answers.set(`/api/sessions/${session}/checkpoint`, checkpoint(205_000));
    const nudged = JSON.parse((await runCopilot("context-checkpoint.mjs", toolUse(session))).stdout);
    expect(nudged).toEqual({ additionalContext: expect.stringMatching(/~205k tokens/) });
  });

  it("gives a standard's document as a top-level additionalContext after the first read", async () => {
    const session = sessionOf();
    answers.set(`/api/sessions/${session}/standards`, { standards: [{ doc: "docs/design.md", files: ["web/src/**/*.tsx"] }] });
    const read = { ...copilot(session, "PostToolUse", { tool_name: "view", tool_input: { path: join(repo, "web/src/Panel.tsx") }, tool_result: {} }), cwd: repo };
    const given = JSON.parse((await runCopilot("standard-gate.mjs", read)).stdout);
    expect(given).toEqual({ additionalContext: expect.stringContaining("Cards, not text dumps.") });
  });

  it("refuses an apply_patch that comes as Edit with the patch as a bare string before the standard's document", async () => {
    const session = sessionOf();
    answers.set(`/api/sessions/${session}/standards`, { standards: [{ doc: "docs/design.md", files: ["notes/**"] }] });
    const patch = "*** Begin Patch\n*** Add File: notes/cp5.md\n+cp5 was here\n*** End Patch\n";
    const edit = { ...copilot(session, "PreToolUse", { tool_name: "Edit", tool_input: patch }), cwd: repo };
    const denied = JSON.parse((await runCopilot("standard-gate.mjs", edit)).stdout);
    expect(denied.hookSpecificOutput).toEqual({
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason: expect.stringContaining("Cards, not text dumps."),
    });
  });
});

describe.each(Object.entries(agents))("the merge check on %s input", (_agent, input) => {
  let repo;
  beforeAll(() => {
    repo = mkdtempSync(join(tmpdir(), "merge-check-"));
    execFileSync("git", ["init", "-q", "-b", "abc-12/task"], { cwd: repo });
  });
  afterAll(() => rmSync(repo, { recursive: true, force: true }));

  const merge = (session, at) => ({ ...input(session, "PreToolUse", { tool_name: "Bash", tool_input: { command: "git merge --no-edit abc-12/task", ...at.tool } }), cwd: at.cwd });

  it("denies a merge whose check fails explicitly, which Codex code mode honors where it ignores exit code 2", async () => {
    const session = sessionOf();
    answers.set(`/api/sessions/${session}/check`, { commands: [`node -e "console.log('red'); process.exit(4)"`], branch: "main" });
    const denied = await run("merge-check.mjs", merge(session, { cwd: repo }));
    expect(denied.code).toBe(0);
    expect(JSON.parse(denied.stdout).hookSpecificOutput).toEqual({
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason: expect.stringMatching(/exited with code 4[\s\S]*red/),
    });
    answers.set(`/api/sessions/${session}/check`, { commands: ['node -e "process.exit(0)"'], branch: "main" });
    expect(await run("merge-check.mjs", merge(session, { cwd: repo }))).toEqual({ code: 0, stdout: "" });
  });

  it("finds the worktree by the call's workdir when the event has no cwd, as a Codex shell call gives it", async () => {
    const session = sessionOf();
    answers.set(`/api/sessions/${session}/check`, { commands: ['node -e "process.exit(1)"'], branch: "main" });
    const denied = await run("merge-check.mjs", merge(session, { cwd: undefined, tool: { workdir: repo } }));
    expect(JSON.parse(denied.stdout).hookSpecificOutput.permissionDecision).toBe("deny");
  });
});

it("hangs the shell bans on every tool that runs a shell command, Claude Code's Monitor too (BTN-2449)", () => {
  const { hooks } = JSON.parse(readFileSync(join(HOOKS, "hooks.json"), "utf8"));
  const { matcher } = hooks.PreToolUse.find((each) => each.hooks.some(({ command }) => command.includes("git-ban.mjs")));
  for (const tool of ["Bash", "PowerShell", "Monitor", "bash", "powershell", "shell"]) expect(tool, tool).toMatch(new RegExp(`^(?:${matcher})$`));
  expect("Read").not.toMatch(new RegExp(`^(?:${matcher})$`));
});

describe.each(Object.entries(agents))("the git ban on %s input", (_agent, input) => {
  const shell = (session, command, tool = "Bash") => input(session, "PreToolUse", { tool_name: tool, tool_input: { command } });

  it("denies a git call of a project whose git is off, in Bash and in PowerShell", async () => {
    const session = sessionOf();
    answers.set(`/api/sessions/${session}/check`, { commands: [], branch: "main", git: false });
    for (const tool of ["Bash", "PowerShell"]) {
      const denied = await run("git-ban.mjs", shell(session, "cd sub && git -C x status", tool));
      expect(denied.code).toBe(0);
      expect(JSON.parse(denied.stdout).hookSpecificOutput).toEqual({
        hookEventName: "PreToolUse",
        permissionDecision: "deny",
        permissionDecisionReason: expect.stringMatching(/git is turned off for this project/),
      });
    }
    expect(await run("git-ban.mjs", shell(session, "grep -r git ."))).toEqual({ code: 0, stdout: "" });
  });

  it("stays silent in a project with git, for a session Even Keel did not start and without Even Keel", async () => {
    const session = sessionOf();
    expect(await run("git-ban.mjs", shell(session, "git status"))).toEqual({ code: 0, stdout: "" });
    answers.set(`/api/sessions/${session}/check`, { commands: [], branch: "main" });
    expect(await run("git-ban.mjs", shell(session, "git status"))).toEqual({ code: 0, stdout: "" });
    expect(await run("git-ban.mjs", shell(session, "git status"), "http://127.0.0.1:9")).toEqual({ code: 0, stdout: "" });
  });

  it("denies a request to Even Keel's own address while the project's group is on, and only then", async () => {
    const session = sessionOf();
    const request = `cd sub && curl -s -X POST ${url}/api/chain/start`;
    expect(await run("git-ban.mjs", shell(session, request))).toEqual({ code: 0, stdout: "" });
    answers.set(`/api/sessions/${session}/check`, { commands: [], branch: "main" });
    expect(await run("git-ban.mjs", shell(session, request))).toEqual({ code: 0, stdout: "" });
    answers.set(`/api/sessions/${session}/check`, { commands: [], branch: "main", ownAddress: true });
    for (const tool of ["Bash", "PowerShell", "Monitor"]) {
      const denied = await run("git-ban.mjs", shell(session, request, tool));
      expect(JSON.parse(denied.stdout).hookSpecificOutput).toEqual({
        hookEventName: "PreToolUse",
        permissionDecision: "deny",
        permissionDecisionReason: expect.stringMatching(/Even Keel's own address/),
      });
    }
    expect(await run("git-ban.mjs", shell(session, `grep -rn "${url}" docs`))).toEqual({ code: 0, stdout: "" });
  });

  it("denies a spelling of a Protection group that is on, of a chain session and of a chat (BTN-2758)", async () => {
    const session = sessionOf();
    const push = shell(session, 'cd sub && env git push "--force"');
    answers.set(`/api/sessions/${session}/check`, { commands: [], branch: "main" });
    expect(await run("git-ban.mjs", push)).toEqual({ code: 0, stdout: "" });
    for (const route of ["check", "standards"]) {
      const chat = sessionOf();
      answers.set(`/api/sessions/${chat}/${route}`, { commands: [], standards: [], rules: [], refuse: ["forcePush"] });
      const denied = await run("git-ban.mjs", shell(chat, 'env git push "--force"', "PowerShell"));
      expect(JSON.parse(denied.stdout).hookSpecificOutput).toEqual({
        hookEventName: "PreToolUse",
        permissionDecision: "deny",
        permissionDecisionReason: expect.stringMatching(/"Force pushes"/),
      });
      expect(await run("git-ban.mjs", shell(chat, 'rm -rf "../x"'))).toEqual({ code: 0, stdout: "" });
    }
  });

  it("denies a second full test run while Even Keel names the first one, and only then (BTN-2423)", async () => {
    const session = sessionOf();
    const event = (command) => ({ ...shell(session, command), cwd: "/abc" });
    expect(await run("git-ban.mjs", event("npm test"))).toEqual({ code: 0, stdout: "" });
    answers.set(`/api/sessions/${session}/tests`, { running: null });
    expect(await run("git-ban.mjs", event("npm test"))).toEqual({ code: 0, stdout: "" });
    answers.set(`/api/sessions/${session}/tests`, { running: { id: "b1", since: "2026-01-01T12:00:00.000Z", others: false } });
    const denied = await run("git-ban.mjs", event("npm test"));
    expect(JSON.parse(denied.stdout).hookSpecificOutput).toEqual({
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason: expect.stringMatching(/background command b1/),
    });
    expect(await run("git-ban.mjs", event("git status"))).toEqual({ code: 0, stdout: "" });
    expect(await run("git-ban.mjs", event("npm test"), "http://127.0.0.1:9")).toEqual({ code: 0, stdout: "" });
  });

  it("takes both bans of a project chat from its standards, as its check is a 404 (BTN-2202)", async () => {
    const session = sessionOf();
    answers.set(`/api/sessions/${session}/standards`, { standards: [], rules: [], git: false, ownAddress: true });
    for (const command of ["git status", `curl -s ${url}/api/chain/start`]) {
      const denied = await run("git-ban.mjs", shell(session, command));
      expect(JSON.parse(denied.stdout).hookSpecificOutput.permissionDecision).toBe("deny");
    }
    answers.set(`/api/sessions/${session}/standards`, { standards: [], rules: [] });
    expect(await run("git-ban.mjs", shell(session, "git status"))).toEqual({ code: 0, stdout: "" });
  });
});

// OpenCode's plugin as OpenCode calls it, in its own process: the hooks with the call and their mutable output, the
// session's folder (a task's worktree) given once when the plugin is made.
describe("the OpenCode plugin", () => {
  let before;
  let after;
  let complete;
  let hooks;
  let saved;
  let repo;
  const prompts = [];
  /** Per subagent's session, the session that started it; `mute` — OpenCode does not give that session. */
  const parents = new Map();
  const mute = new Set();
  const get = async ({ path: { id } }) => (mute.has(id) ? { error: {} } : { data: { id, parentID: parents.get(id) } });
  beforeAll(async () => {
    saved = process.env.EVEN_KEEL_URL;
    process.env.EVEN_KEEL_URL = url;
    repo = mkdtempSync(join(tmpdir(), "merge-check-"));
    execFileSync("git", ["init", "-q", "-b", "abc-12/task"], { cwd: repo });
    const { server } = await import("../opencode/agent-bridge.mjs");
    hooks = await server({ directory: repo, client: { session: { get, promptAsync: async (request) => void prompts.push(request) } } });
    before = hooks["tool.execute.before"];
    after = hooks["tool.execute.after"];
    complete = hooks["experimental.text.complete"];
  });
  afterAll(() => {
    if (saved === undefined) delete process.env.EVEN_KEEL_URL;
    else process.env.EVEN_KEEL_URL = saved;
    rmSync(repo, { recursive: true, force: true });
  });

  /** What OpenCode 1.18.25 passes for a shell call, as seen live. */
  const call = async (session) => {
    const output = { title: "echo hello", output: "hello\n", metadata: { output: "hello\n", exit: 0, truncated: false } };
    await after({ tool: "bash", sessionID: session, callID: "call_1", args: { command: "echo hello" } }, output);
    return output;
  };

  it("puts the nudge after the tool's output once the context passes the threshold, once per mark", async () => {
    const session = sessionOf();
    answers.set(`/api/sessions/${session}/checkpoint`, checkpoint(120_000));
    expect((await call(session)).output).toBe("hello\n");
    answers.set(`/api/sessions/${session}/checkpoint`, checkpoint(205_000));
    const nudged = await call(session);
    expect(nudged.output).toMatch(/^hello\n\n\n<system-reminder>\nContext is now ~205k tokens[\s\S]*\n<\/system-reminder>$/);
    expect(nudged.metadata.evenKeel).toBeUndefined();
    expect((await call(session)).output).toBe("hello\n");
  });

  it("posts the chat's message as the user's own line, leaving the tool's output and metadata alone", async () => {
    const session = sessionOf();
    const mail = `/api/sessions/${session}/mail`;
    answers.set(mail, { message: "Use the other parser." });
    prompts.length = 0;
    const delivered = await call(session);
    expect(delivered).toEqual({ title: "echo hello", output: "hello\n", metadata: { output: "hello\n", exit: 0, truncated: false } });
    expect(posted.get(mail)).toEqual([{ event: "PostToolUse" }]);
    const text = "Use the other parser.";
    expect(prompts).toEqual([{ path: { id: session }, body: { parts: [{ type: "text", text, metadata: { evenKeel: { mail: text } } }] } }]);
  });

  it("leaves the call alone for a session Even Keel did not start, when nothing waits, and without Even Keel", async () => {
    const session = sessionOf();
    expect(await call(session)).toEqual({ title: "echo hello", output: "hello\n", metadata: { output: "hello\n", exit: 0, truncated: false } });
    answers.set(`/api/sessions/${session}/mail`, { message: null });
    expect((await call(session)).output).toBe("hello\n");
    process.env.EVEN_KEEL_URL = "http://127.0.0.1:9";
    try {
      expect((await call(session)).output).toBe("hello\n");
    } finally {
      process.env.EVEN_KEEL_URL = url;
    }
  });

  const shell = (session, command) => before({ tool: "bash", sessionID: session, callID: "call_2" }, { args: { command, description: "Merge" } });
  const merge = 'git -C "D:/repos/app" merge --no-edit abc-12/task';

  it("runs the project's check before a shell call that merges the task branch and throws its refusal", async () => {
    const session = sessionOf();
    answers.set(`/api/sessions/${session}/check`, { commands: [`node -e "console.log('red'); process.exit(4)"`], branch: "main" });
    await expect(shell(session, merge)).rejects.toThrow(/exited with code 4[\s\S]*red/);
    await expect(shell(session, "git merge main")).resolves.toBeUndefined();
    answers.set(`/api/sessions/${session}/check`, { commands: ['node -e "process.exit(0)"'], branch: "main" });
    await expect(shell(session, merge)).resolves.toBeUndefined();
  });

  it("refuses a git call of a project whose git is off before it runs", async () => {
    const session = sessionOf();
    answers.set(`/api/sessions/${session}/check`, { commands: [], branch: "main", git: false });
    await expect(shell(session, "cd sub && git status")).rejects.toThrow(/git is turned off for this project/);
    await expect(shell(session, "grep -r git .")).resolves.toBeUndefined();
    answers.set(`/api/sessions/${session}/check`, { commands: [], branch: "main" });
    await expect(shell(session, "cd sub && git status")).resolves.toBeUndefined();
  });

  it("refuses a request to Even Keel's own address while the project's group is on", async () => {
    const session = sessionOf();
    answers.set(`/api/sessions/${session}/check`, { commands: [], branch: "main", ownAddress: true });
    await expect(shell(session, `curl -X POST ${url}/api/chain/start`)).rejects.toThrow(/Even Keel's own address/);
    answers.set(`/api/sessions/${session}/check`, { commands: [], branch: "main" });
    await expect(shell(session, `curl -X POST ${url}/api/chain/start`)).resolves.toBeUndefined();
  });

  it("lets the merge go for a session Even Keel did not start, without Even Keel, and for other tools", async () => {
    const session = sessionOf();
    await expect(shell(session, merge)).resolves.toBeUndefined();
    answers.set(`/api/sessions/${session}/check`, { commands: ['node -e "process.exit(1)"'], branch: "main" });
    await expect(before({ tool: "read", sessionID: session, callID: "call_3" }, { args: { filePath: merge } })).resolves.toBeUndefined();
    process.env.EVEN_KEEL_URL = "http://127.0.0.1:9";
    try {
      await expect(shell(session, merge)).resolves.toBeUndefined();
    } finally {
      process.env.EVEN_KEEL_URL = url;
    }
  });

  it("gives a standard's document after a read, refuses the first edit without it, and again after a compaction", async () => {
    const session = sessionOf();
    mkdirSync(join(repo, "docs"), { recursive: true });
    writeFileSync(join(repo, "docs", "design.md"), "# Design\n\nCards, not text dumps.\n");
    answers.set(`/api/sessions/${session}/standards`, { standards: [{ doc: "docs/design.md", files: ["web/**/*.tsx"], except: [], shots: false }] });
    const editPanel = () => before({ tool: "edit", sessionID: session, callID: "call_5" }, { args: { filePath: join(repo, "web", "Panel.tsx") } });
    await expect(editPanel()).rejects.toThrow(/Cards, not text dumps\./);
    await expect(editPanel()).resolves.toBeUndefined();
    await hooks.event({ event: { type: "session.compacted", properties: { sessionID: session } } });
    const output = { title: "Panel.tsx", output: "<file>", metadata: {} };
    await after({ tool: "read", sessionID: session, callID: "call_6", args: { filePath: join(repo, "web", "Panel.tsx") } }, output);
    expect(output.output).toContain("Cards, not text dumps.");
    rmSync(join(tmpdir(), "claude-context-checkpoint", `${session}.standards.json`), { force: true });
  });

  /** A session with a subagent, and that subagent with one of its own. */
  const family = () => {
    const [root, child, grandchild] = [sessionOf(), sessionOf(), sessionOf()];
    parents.set(child, root).set(grandchild, child);
    return { root, child, grandchild };
  };

  it("refuses a subagent's shell call by what Even Keel says of the session that started it", async () => {
    const { root, child, grandchild } = family();
    answers.set(`/api/sessions/${root}/check`, { commands: ['node -e "process.exit(4)"'], branch: "main", git: false, ownAddress: true });
    for (const session of [child, grandchild]) {
      await expect(shell(session, `curl ${url}/api/state`)).rejects.toThrow(/Even Keel's own address/);
      await expect(shell(session, "git status")).rejects.toThrow(/git is turned off for this project/);
    }
    answers.set(`/api/sessions/${root}/check`, { commands: ['node -e "process.exit(4)"'], branch: "main" });
    await expect(shell(grandchild, merge)).rejects.toThrow(/exited with code 4/);
  });

  it("holds a subagent to the standards of that session, with marks of its own", async () => {
    const { root, child } = family();
    mkdirSync(join(repo, "docs"), { recursive: true });
    writeFileSync(join(repo, "docs", "design.md"), "# Design\n\nCards, not text dumps.\n");
    answers.set(`/api/sessions/${root}/standards`, { standards: [{ doc: "docs/design.md", files: ["web/**/*.tsx"], except: [], shots: false }] });
    const editPanel = (session) => before({ tool: "edit", sessionID: session, callID: "call_7" }, { args: { filePath: join(repo, "web", "Panel.tsx") } });
    await expect(editPanel(root)).rejects.toThrow(/Cards, not text dumps\./);
    await expect(editPanel(child)).rejects.toThrow(/Cards, not text dumps\./);
    await expect(editPanel(child)).resolves.toBeUndefined();
    for (const session of [root, child]) rmSync(join(tmpdir(), "claude-context-checkpoint", `${session}.standards.json`), { force: true });
  });

  it("asks for the parent again after OpenCode did not give it", async () => {
    const { root, child } = family();
    answers.set(`/api/sessions/${root}/check`, { commands: [], branch: "main", git: false });
    mute.add(child);
    await expect(shell(child, "git status")).resolves.toBeUndefined();
    mute.delete(child);
    await expect(shell(child, "git status")).rejects.toThrow(/git is turned off/);
  });

  /** A text part as `experimental.text.complete` gets it; the result is the text the transcript keeps. */
  const text = async (session, value) => {
    const output = { text: value };
    await complete({ sessionID: session, messageID: "msg_1", partID: "prt_1" }, output);
    return output.text;
  };
  const write = (session, filePath) => {
    const output = { title: filePath, output: "Wrote file successfully.", metadata: {} };
    return after({ tool: "write", sessionID: session, callID: "call_4", args: { filePath, content: "# Handoff" } }, output);
  };

  it("ends a note given as the text with the bare CHECKPOINT line, only in Even Keel's session (BTN-2124)", async () => {
    const session = sessionOf();
    const note = "# Handoff note\n\nDone: the parser.";
    expect(await text(session, note)).toBe(note);
    answers.set(`/api/sessions/${session}/checkpoint`, checkpoint(205_000));
    expect(await text(session, note)).toBe(`${note}\n\nCHECKPOINT:`);
    expect(await text(session, `${note}\n\nCHECKPOINT:`)).toBe(`${note}\n\nCHECKPOINT:`);
    expect(await text(session, `Handing over.\n\n${note}`)).toBe(`Handing over.\n\n${note}\n\nCHECKPOINT:`);
    const quoted = `The format:\n\n\`\`\`\n${note}\n\`\`\``;
    expect(await text(session, quoted)).toBe(quoted);
  });

  it("ends a turn's text with the CHECKPOINT line once the session wrote the note and Even Keel sees it at the end", async () => {
    const session = sessionOf();
    answers.set(`/api/sessions/${session}/note`, { note: true });
    await write(session, "D:\\repos\\app\\.claude\\worktrees\\abc-12\\.temp\\handoff.md");
    expect(await text(session, "The note is ready.\n")).toBe("The note is ready.\n\nCHECKPOINT: .temp/handoff.md");
    expect(await text(session, "Ready.\n\nCHECKPOINT: .temp/handoff.md")).toBe("Ready.\n\nCHECKPOINT: .temp/handoff.md");
    answers.set(`/api/sessions/${session}/note`, { note: false });
    expect(await text(session, "Ready.")).toBe("Ready.");
  });

  it("ends the text with the CHECKPOINT line of a task's own note (BTN-964)", async () => {
    const session = sessionOf();
    answers.set(`/api/sessions/${session}/note`, { note: true, path: ".temp/handoff-ABC-12.md" });
    await write(session, "C:\\data\\notes\\.temp\\handoff-ABC-12.md");
    expect(await text(session, "The note is ready.")).toBe("The note is ready.\n\nCHECKPOINT: .temp/handoff-ABC-12.md");
  });

  it("ends the text with the bare CHECKPOINT line after a call of the tasks tool's handoff_write (BTN-1046)", async () => {
    const session = sessionOf();
    answers.set(`/api/sessions/${session}/note`, { note: true, path: "handoff_write" });
    await after({ tool: "tasks_handoff_write", sessionID: session, callID: "call_5", args: { text: "Done: the parser." } }, { title: "", output: "Kept.", metadata: {} });
    expect(await text(session, "The note is kept.")).toBe("The note is kept.\n\nCHECKPOINT:");
  });

  it("leaves the text alone without the note, three calls after it, and without Even Keel", async () => {
    const session = sessionOf();
    answers.set(`/api/sessions/${session}/note`, { note: true });
    expect(await text(session, "Done.")).toBe("Done.");
    await write(session, "D:/repos/app/.temp/notes.md");
    expect(await text(session, "Done.")).toBe("Done.");
    await write(session, "D:/repos/app/.temp/handoff.md");
    await call(session);
    await call(session);
    expect(await text(session, "Done.")).toBe("Done.\n\nCHECKPOINT: .temp/handoff.md");
    await call(session);
    expect(await text(session, "Done.")).toBe("Done.");
    await write(session, "D:/repos/app/.temp/handoff.md");
    process.env.EVEN_KEEL_URL = "http://127.0.0.1:9";
    try {
      expect(await text(session, "Done.")).toBe("Done.");
    } finally {
      process.env.EVEN_KEEL_URL = url;
    }
  });
});

describe("the inbox hook", () => {
  const inbox = { CLAUDE_CODE_MESSAGING_SOCKET: "\\\\.\\pipe\\LOCAL\\cc-msg-0a1b2c", CLAUDE_CODE_MESSAGING_TOKEN: "token-123" };
  const start = (session, extra) => agents.claude(session, "SessionStart", { source: "resume", ...extra });

  it("tells Even Keel the session's inbox socket and token at its start, silently", async () => {
    const session = sessionOf();
    expect(await run("inbox.mjs", start(session), url, inbox)).toEqual({ code: 0, stdout: "" });
    expect(posted.get(`/api/sessions/${session}/inbox`)).toEqual([{ socket: inbox.CLAUDE_CODE_MESSAGING_SOCKET, token: "token-123" }]);
  });

  it("tells nothing without the socket or the token, in a subagent, and stays silent without Even Keel", async () => {
    const session = sessionOf();
    expect(await run("inbox.mjs", start(session), url, { ...inbox, CLAUDE_CODE_MESSAGING_SOCKET: undefined })).toEqual({ code: 0, stdout: "" });
    expect(await run("inbox.mjs", start(session), url, { ...inbox, CLAUDE_CODE_MESSAGING_TOKEN: undefined })).toEqual({ code: 0, stdout: "" });
    expect(await run("inbox.mjs", start(session, { agent_id: "agent-1" }), url, inbox)).toEqual({ code: 0, stdout: "" });
    expect(posted.get(`/api/sessions/${session}/inbox`)).toBeUndefined();
    expect(await run("inbox.mjs", start(session), "http://127.0.0.1:9", inbox)).toEqual({ code: 0, stdout: "" });
  });

  // BTN-1506: a restarted Even Keel forgot the inbox; the mail hook tells it again when asked.
  it("tells the inbox again from the mail hook when Even Keel asks for it, and only then", async () => {
    const session = sessionOf();
    const toolUse = agents.claude(session, "PostToolUse", { tool_name: "Bash", tool_input: {} });
    answers.set(`/api/sessions/${session}/mail`, { message: null });
    expect(await run("mailbox.mjs", toolUse, url, inbox)).toEqual({ code: 0, stdout: "" });
    expect(posted.get(`/api/sessions/${session}/inbox`)).toBeUndefined();
    answers.set(`/api/sessions/${session}/mail`, { message: "Use the other parser.", inbox: true });
    const told = await run("mailbox.mjs", toolUse, url, inbox);
    expect(JSON.parse(told.stdout)).toEqual({ hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: "Use the other parser." } });
    expect(posted.get(`/api/sessions/${session}/inbox`)).toEqual([{ socket: inbox.CLAUDE_CODE_MESSAGING_SOCKET, token: "token-123" }]);
    expect(await run("mailbox.mjs", toolUse, url, { ...inbox, CLAUDE_CODE_MESSAGING_TOKEN: undefined })).toMatchObject({ code: 0 });
    expect(posted.get(`/api/sessions/${session}/inbox`)).toHaveLength(1);
  });
});
