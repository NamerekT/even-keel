import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import huly from "../../huly/opencode2/index.js";
import tasks from "../opencode2/index.js";

const sessions = [];
const data = {
  project: "ABC", closed: 10, estimated: 10, thin: false, scope: "project", recent: [],
  steps: [5, 10, 20, 40, 80].map((minutes) => ({ minutes, closed: 10, thin: false, median: minutes === 40 ? 20 : minutes, low: 5, high: 20 })),
};
const answer = () => vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ state: "ok", data }) })));

afterEach(() => {
  vi.unstubAllGlobals();
  for (const session of sessions.splice(0)) for (const project of ["ABC", "BTN"]) rmSync(join(tmpdir(), "even-keel-calibration", `${session}-${project}`), { force: true });
});

/** The plugin set up on a context of OpenCode 2, and a call run through its hooks as OpenCode runs one. */
async function setUp(plugin, options = {}, directory = join("repo", "work")) {
  const hooks = {};
  await plugin.setup({ options, location: { directory }, tool: { hook: async (name, run) => void (hooks[name] = run) } });
  const session = randomUUID();
  sessions.push(session);
  const call = async (tool, input, { codemode = false, error = false, content = [{ type: "text", text: "saved" }] } = {}) => {
    const event = { tool, sessionID: session, id: randomUUID(), codemode, input };
    await hooks["execute.before"](event);
    const after = error ? { ...event, status: "error", error: { message: "failed" } } : { ...event, status: "completed", result: { content } };
    await hooks["execute.after"](after);
    return after.result?.content;
  };
  return { call };
}

const cases = [
  { name: "tasks", plugin: tasks, tool: "plugin_tasks_tasks_task_update", fits: { key: "ABC-12", estimate: 10 }, off: { key: "ABC-12", estimate: 40 } },
  { name: "huly", plugin: huly, tool: "plugin_huly_huly_update_issue", fits: { project: "ABC", estimation: 0.17 }, off: { project: "ABC", estimation: 0.67 } },
];
const shown = { type: "text", text: expect.stringContaining("Estimate calibration, project ABC") };

describe.each(cases)("the $name plugin for OpenCode 2", ({ plugin, tool, fits, off }) => {
  it("adds calibration after a direct call's result, once", async () => {
    answer();
    const { call } = await setUp(plugin);
    expect(await call(tool, fits)).toEqual([{ type: "text", text: "saved" }, shown]);
    expect(await call(tool, fits)).toEqual([{ type: "text", text: "saved" }]);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("keeps the text of a nested call for the tool it runs in", async () => {
    answer();
    const { call } = await setUp(plugin);
    expect(await call(tool, fits, { codemode: true })).toEqual([{ type: "text", text: "saved" }]);
    expect(await call("execute", { code: "" }, { content: "done" })).toMatch(/^done\n\n<system-reminder>\nEstimate calibration/);
    expect(await call("execute", { code: "" }, { content: "done" })).toBe("done");
  });

  it("keeps the text past a call that failed", async () => {
    answer();
    const { call } = await setUp(plugin);
    await call(tool, fits, { error: true });
    expect(await call("shell", { command: "ls" })).toEqual([{ type: "text", text: "saved" }, shown]);
  });

  it("refuses a mismatched estimate once, a nested call too", async () => {
    answer();
    const { call } = await setUp(plugin);
    await expect(call(tool, off, { codemode: true })).rejects.toThrow("This call was refused once");
    expect(await call(tool, off, { codemode: true })).toEqual([{ type: "text", text: "saved" }]);
  });

  it("leaves other tools alone, and every call without Even Keel", async () => {
    answer();
    const { call } = await setUp(plugin);
    expect(await call("shell", fits)).toEqual([{ type: "text", text: "saved" }]);
    expect(fetch).not.toHaveBeenCalled();
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    expect(await call(tool, off)).toEqual([{ type: "text", text: "saved" }]);
  });

  it("leaves its load mark, and a mark it cannot write breaks nothing", async () => {
    const dir = mkdtempSync(join(tmpdir(), "load-mark-"));
    try {
      await setUp(plugin, { loaded: join(dir, "mark") });
      expect(existsSync(join(dir, "mark"))).toBe(true);
      await expect(setUp(plugin, { loaded: join(dir, "gone", "mark") })).resolves.toBeDefined();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

it("takes the project of the tasks tool from the session's worktree", async () => {
  answer();
  const { call } = await setUp(tasks, {}, join("repo", ".claude", "worktrees", "btn-7"));
  await call("plugin_tasks_tasks_tasks_create", { tasks: [{ title: "x", estimate: 10 }] });
  expect(fetch.mock.calls[0][0]).toMatch(/\/BTN\/calibration$/);
});

it("refuses Huly's broken marks before asking for calibration", async () => {
  answer();
  const { call } = await setUp(huly);
  await expect(call("plugin_huly_huly_update_issue", { project: "ABC", estimation: 0.67, description: "**see `Core`**" })).rejects.toThrow("Not sent");
  expect(fetch).not.toHaveBeenCalled();
});

// A package goes to a session alone, so neither can import the other's helper.
it("has one text of the helper in both packages", () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
  expect(read("../../huly/hooks/opencode2.mjs")).toBe(read("./opencode2.mjs"));
});
