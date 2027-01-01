import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import plugin from "../opencode2/index.js";
import { MESSAGE_NOTE_REQUEST, writtenNoteRequest } from "./handoff.mjs";

/** What Even Keel answers, by path; a path without an answer is a 404. */
const answers = new Map();
/** The paths asked, in order. */
const asked = [];
const STATE = join(tmpdir(), "claude-context-checkpoint");
const SAVED = [{ type: "text", text: "saved" }];
const sessions = [];
const cleanups = [];
let repo;

beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), "bridge-v2-"));
  answers.clear();
  asked.length = 0;
  vi.stubEnv("EVEN_KEEL_URL", "http://even-keel.test");
  vi.stubGlobal("fetch", async (url) => {
    const path = new URL(url).pathname;
    asked.push(path);
    return { ok: answers.has(path), json: async () => answers.get(path) };
  });
});

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
  for (const session of sessions.splice(0)) for (const kind of ["json", "standards.json", "rules.json"]) rmSync(join(STATE, `${session}.${kind}`), { force: true });
  rmSync(repo, { recursive: true, force: true });
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

/** A stream like OpenCode's: `next` waits for the next event. */
function stream() {
  const waiting = [];
  const queue = [];
  return {
    push: async (value) => {
      if (waiting.length > 0) waiting.shift()({ done: false, value });
      else queue.push(value);
      for (let i = 0; i < 10; i++) await Promise.resolve();
    },
    subscribe: () => ({
      [Symbol.asyncIterator]: () => ({
        next: () => (queue.length > 0 ? Promise.resolve({ done: false, value: queue.shift() }) : new Promise((resolve) => waiting.push(resolve))),
        return: () => new Promise(() => {}),
      }),
    }),
  };
}

/** The plugin set up on a context of OpenCode 2, for one session. */
async function setUp(options = {}) {
  const hooks = {};
  const events = stream();
  const prompts = [];
  const requests = [];
  const messages = [];
  const hook = async (name, run) => void (hooks[name] = run);
  const session = `ses_${randomUUID()}`;
  sessions.push(session);
  /** Per subagent's session, the session that started it. */
  const parents = new Map();
  const cleanup = await plugin.setup({
    options,
    location: { directory: repo },
    event: events,
    tool: { hook },
    session: {
      hook,
      get: async ({ sessionID }) => ({ id: sessionID, parentID: parents.get(sessionID) }),
      prompt: async (request) => void prompts.push(request),
      synthetic: async (request) => void requests.push(request),
      context: async () => messages,
    },
  });
  cleanups.push(cleanup);
  const call = async (tool, input, { codemode = false, error = false, content = SAVED, sessionID = session } = {}) => {
    const event = { tool, sessionID, id: randomUUID(), codemode, input };
    await hooks["execute.before"](event);
    const after = error ? { ...event, status: "error", error: { message: "failed" } } : { ...event, status: "completed", result: { content } };
    await hooks["execute.after"](after);
    return after.result?.content;
  };
  /** The turn ends with `text`: what the model is asked before the session goes idle. */
  const end = async (text) => {
    messages.push({ type: "assistant", content: [{ type: "text", text: "Earlier." }, { type: "text", text }] });
    requests.length = 0;
    await hooks["experimental.idle"]({ sessionID: session, background: [] });
    return requests.map((request) => request.text);
  };
  const api = (route, value) => answers.set(`/api/sessions/${session}/${route}`, value);
  /** A subagent's session of `parent`. */
  const subagent = (parent = session) => {
    const child = `ses_${randomUUID()}`;
    parents.set(child, parent);
    return child;
  };
  return { session, subagent, call, end, api, events, prompts, requests, cleanup, hooks };
}

const checkpoint = (context) => ({ context, threshold: 200_000, handoffs: 0 });
const standard = () => {
  mkdirSync(join(repo, "docs"), { recursive: true });
  writeFileSync(join(repo, "docs", "design.md"), "# Design\n\nCards, not text dumps.\n");
  return { standards: [{ doc: "docs/design.md", files: ["web/**/*.tsx"], except: [], shots: false }] };
};
const panel = () => ({ path: join(repo, "web", "Panel.tsx") });

describe("a tool call", () => {
  it("gets the nudge after its result, a text result and a list alike", async () => {
    const { call, api } = await setUp();
    api("checkpoint", checkpoint(205_000));
    expect(await call("shell", { command: "ls" })).toEqual([...SAVED, { type: "text", text: expect.stringMatching(/^\n\n<system-reminder>\nContext is now ~205k tokens/) }]);
    expect(await call("shell", { command: "ls" })).toEqual(SAVED);
    api("checkpoint", checkpoint(260_000));
    expect(await call("shell", { command: "ls" }, { content: "a.ts" })).toMatch(/^a\.ts\n\n<system-reminder>\nContext is now ~260k tokens/);
  });

  it("stays as it is without Even Keel, and when it failed", async () => {
    const { call, api } = await setUp();
    expect(await call("shell", { command: "ls" })).toEqual(SAVED);
    api("checkpoint", checkpoint(205_000));
    expect(await call("shell", { command: "ls" }, { error: true })).toBeUndefined();
    vi.stubGlobal("fetch", async () => Promise.reject(new Error("offline")));
    expect(await call("shell", { command: "ls" })).toEqual(SAVED);
  });

  it("is refused: git switched off, Even Keel's own address, a red check before the merge", { timeout: 30_000 }, async () => {
    execFileSync("git", ["init", "-q", "-b", "abc-12/task"], { cwd: repo });
    const { call, api } = await setUp();
    api("check", { commands: [], branch: "main", git: false, ownAddress: true });
    await expect(call("shell", { command: "git status" })).rejects.toThrow(/git is turned off for this project/);
    await expect(call("shell", { command: "curl http://even-keel.test:80/api/chain/start" })).rejects.toThrow(/Even Keel's own address/);
    api("check", { commands: ['node -e "process.exit(4)"'], branch: "main" });
    await expect(call("shell", { command: "git merge --no-edit abc-12/task" })).rejects.toThrow(/exited with code 4/);
    await expect(call("shell", { command: "git merge main" })).resolves.toEqual(SAVED);
  });

  it("of a subagent, nested too, is refused by what Even Keel says of the session that started it", async () => {
    const { subagent, call, api } = await setUp();
    api("check", { commands: [], branch: "main", git: false, ownAddress: true });
    const child = subagent();
    for (const sessionID of [child, subagent(child)]) {
      await expect(call("shell", { command: "git status" }, { sessionID })).rejects.toThrow(/git is turned off for this project/);
      await expect(call("shell", { command: "curl http://even-keel.test:80/api/state" }, { sessionID })).rejects.toThrow(/Even Keel's own address/);
    }
  });

  it("gets a standard's document after a read and is refused the first edit without it, again after a compaction", async () => {
    const { session, call, api, events } = await setUp();
    api("standards", standard());
    await expect(call("edit", panel())).rejects.toThrow(/Cards, not text dumps\./);
    await expect(call("edit", panel())).resolves.toEqual(SAVED);
    await events.push({ type: "session.compaction.ended", data: { sessionID: session } });
    expect(await call("read", panel())).toEqual([...SAVED, { type: "text", text: expect.stringContaining("Cards, not text dumps.") }]);
  });
});

describe("a call nested in the execute tool", () => {
  it("gives its document to the call it ran in, and asks for no nudge and no mail", async () => {
    const { session, call, api } = await setUp();
    api("standards", standard());
    expect(await call("read", panel(), { codemode: true })).toEqual(SAVED);
    expect(asked).toEqual([`/api/sessions/${session}/standards`]);
    expect(await call("execute", { code: "" }, { content: "done" })).toContain("Cards, not text dumps.");
    expect(await call("execute", { code: "" }, { content: "done" })).toBe("done");
  });

  it("is refused as a direct one", async () => {
    const { call, api } = await setUp();
    api("standards", standard());
    await expect(call("edit", panel(), { codemode: true })).rejects.toThrow(/Cards, not text dumps\./);
  });
});

describe("the chat's messages", () => {
  const steered = (sessionID, text) => ({ sessionID, text, metadata: { evenKeel: { mail: text } }, delivery: "steer" });

  it("go into the session as the user's own line after a direct call", async () => {
    const { session, call, api, prompts } = await setUp();
    api("mail", { message: "Use the other parser." });
    expect(await call("shell", { command: "ls" })).toEqual(SAVED);
    expect(prompts).toEqual([steered(session, "Use the other parser.")]);
  });

  it.each(["session.execution.succeeded", "session.execution.failed", "session.execution.interrupted"])("are asked every two seconds from the run's start to %s", async (type) => {
    vi.useFakeTimers();
    const { session, events } = await setUp();
    const mails = () => asked.filter((path) => path.endsWith("/mail")).length;
    await vi.advanceTimersByTimeAsync(4_000);
    expect(mails()).toBe(0);
    await events.push({ type: "session.execution.started", data: { sessionID: session } });
    await vi.advanceTimersByTimeAsync(4_000);
    expect(mails()).toBe(2);
    await events.push({ type, data: { sessionID: session } });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(mails()).toBe(2);
  });

  it("are asked from the first call on when the run's start was missed, and no more once the plugin is unloaded", async () => {
    vi.useFakeTimers();
    const { call, cleanup } = await setUp();
    await call("shell", { command: "ls" });
    const mails = () => asked.filter((path) => path.endsWith("/mail")).length;
    await vi.advanceTimersByTimeAsync(2_000);
    expect(mails()).toBe(2);
    await cleanup();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(mails()).toBe(2);
  });
});

describe("the CHECKPOINT line", () => {
  const NOTE = "# Handoff note\n\nDone: the parser.";
  const note = () => ({ path: join(repo, ".temp", "handoff.md") });

  it("is asked for a note given as the last text, in Even Keel's session only", async () => {
    const other = await setUp();
    expect(await other.end(NOTE)).toEqual([]);
    const { end, api } = await setUp();
    api("checkpoint", checkpoint(205_000));
    expect(await end(`${NOTE}\n\nCHECKPOINT:`)).toEqual([]);
    expect(await end(NOTE)).toEqual([MESSAGE_NOTE_REQUEST]);
  });

  it("is asked once: a model that ignores it does not loop", async () => {
    const { end, api } = await setUp();
    api("checkpoint", checkpoint(205_000));
    expect(await end(NOTE)).toHaveLength(1);
    expect(await end(NOTE)).toEqual([]);
  });

  it("is asked for a note file Even Keel sees at the turn's end, and never without a note", async () => {
    const { call, end, api } = await setUp();
    api("note", { note: true });
    expect(await end("Ready.")).toEqual([]);
    await call("write", note());
    expect(await end("Ready.")).toEqual([writtenNoteRequest(".temp/handoff.md")]);
  });

  // The transcript names only `execute`, so Even Keel's answer about the note is "no".
  it("is asked for a note kept from inside the execute tool", async () => {
    const { call, end, api } = await setUp();
    api("checkpoint", checkpoint(100_000));
    api("note", { note: false });
    await call("plugin_tasks_tasks_handoff_write", { text: "Done." }, { codemode: true });
    await call("execute", { code: "" });
    await call("shell", { command: "ls" });
    await call("shell", { command: "ls" });
    expect(await end("Kept.")).toEqual([writtenNoteRequest("handoff_write")]);
  });

  it("is not asked three calls after the note, nor for a kept note Even Keel denies on a direct call", async () => {
    const { call, end, api } = await setUp();
    api("checkpoint", checkpoint(100_000));
    api("note", { note: false });
    await call("plugin_tasks_tasks_handoff_write", { text: "Done." }, { codemode: true });
    for (let i = 0; i < 4; i++) await call("shell", { command: "ls" });
    expect(await end("Going on.")).toEqual([]);
    await call("plugin_tasks_tasks_handoff_write", { text: "Done." });
    expect(await end("Kept.")).toEqual([]);
  });

  it("lets the turn end when OpenCode or Even Keel fails", async () => {
    const { hooks, session } = await setUp();
    vi.stubGlobal("fetch", async () => Promise.reject(new Error("offline")));
    await expect(hooks["experimental.idle"]({ sessionID: session })).resolves.toBeUndefined();
  });
});

it("leaves its load mark once it is set up, and a mark it cannot write breaks nothing", async () => {
  await setUp({ loaded: join(repo, "mark") });
  expect(existsSync(join(repo, "mark"))).toBe(true);
  await expect(setUp({ loaded: join(repo, "gone", "mark") })).resolves.toBeDefined();
});
