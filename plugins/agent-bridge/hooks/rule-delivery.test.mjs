import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { rulesOn } from "./rule-gate.mjs";
import { shellCall } from "./standards.mjs";

// The rules files in the sessions of the agents that do not read them (BTN-2185): the hooks bring the text.
const HOOKS = dirname(fileURLToPath(import.meta.url));
const PATCH = "*** Begin Patch\n*** Update File: src/a.ts\n@@\n-a\n+b\n*** End Patch";

let dir;
let root;
let user;

const put = (base, file, text) => {
  mkdirSync(dirname(join(base, file)), { recursive: true });
  writeFileSync(join(base, file), text);
};

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "rule-delivery-"));
  root = join(dir, "repo");
  user = join(dir, "user-rules");
  put(root, "src/a.ts", "export const a = 1\n");
  put(root, "src/a.test.ts", "a\n");
  put(root, ".claude/rules/style.md", '---\npaths: "src/**/*.ts"\n---\nNo default exports.\n');
  put(root, ".claude/rules/always.md", "Always there.\n");
  put(user, "ts/shared.md", '---\npaths: "**/*.ts"\n---\nShared text.\n');
});

afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));

const style = (fields = {}) => ({ place: "project", file: "style.md", strict: false, shots: false, except: [], ...fields });
const shared = (fields = {}) => ({ place: "user", file: "ts/shared.md", strict: false, shots: false, except: [], ...fields });

describe("shellCall", () => {
  it("counts the files a command names as read and the files of a patch in it as edited", () => {
    const paths = (command) => shellCall(command, root)?.paths.map((path) => path.replace(/\\/g, "/").slice(root.length + 1));
    expect(shellCall("cat src/a.ts", root).kind).toBe("read");
    expect(paths("cat src/a.ts | head")).toEqual(["src/a.ts"]);
    expect(paths("Get-Content -Path 'src\\a.ts'")).toEqual(process.platform === "win32" ? ["src/a.ts"] : undefined);
    expect(paths(`bash -lc "sed -n '1,20p' src/a.ts"`)).toEqual(["src/a.ts"]);
    expect(paths("cat > src/new.ts <<'EOF'\nx\nEOF")).toEqual(["src/new.ts"]);
    expect(shellCall(`apply_patch <<'EOF'\n${PATCH}\nEOF`, root)).toEqual({ kind: "edit", paths: [join(root, "src/a.ts")] });
    expect(shellCall("ls src && npm test 2>&1", root)).toBeNull();
    expect(shellCall(undefined, root)).toBeNull();
  });
});

describe("rulesOn", () => {
  it("gives one rule once for a call that names files of two copies of the repository", () => {
    put(root, ".claude/worktrees/x/.git", `gitdir: ${join(root, ".git", "worktrees", "x")}\n`);
    const had = new Set();
    const marks = { has: (path) => had.has(path), dropped: () => false, add: (path) => had.add(path) };
    const call = { kind: "read", paths: [join(root, "src/a.ts"), join(root, ".claude/worktrees/x/src/a.ts")] };
    const { give } = rulesOn(call, root, [style({ on: false })], marks, { userDir: user });
    expect(give.split("Shared text.")).toHaveLength(2);
  });
});

describe("the rules Even Keel brings", () => {
  const answers = new Map();
  const sessions = [];
  let server;
  let url;
  beforeAll(async () => {
    server = createServer((request, response) => {
      const body = answers.get(request.url);
      if (body === undefined) response.writeHead(404).end();
      else response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(body));
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    url = `http://127.0.0.1:${server.address().port}`;
  });
  afterAll(() => {
    server.close();
    for (const id of sessions) for (const kind of ["rules.txt", "standards.json"]) rmSync(join(tmpdir(), "claude-context-checkpoint", `${id}.${kind}`), { force: true });
  });

  const sessionOf = (rules, standards = []) => {
    const id = randomUUID();
    sessions.push(id);
    answers.set(`/api/sessions/${id}/standards`, { standards, rules });
    return id;
  };
  const hook = (script, agent, session, event, extra) =>
    new Promise((resolve) => {
      const env = { ...process.env, EVEN_KEEL_URL: url, EVEN_KEEL_AGENT: agent, EVEN_KEEL_RULES_DIR: user, CLAUDE_PROJECT_DIR: undefined };
      const child = spawn(process.execPath, [join(HOOKS, script)], { env });
      let stdout = "";
      child.stdout.on("data", (chunk) => (stdout += chunk));
      child.on("close", () => resolve(stdout === "" ? null : JSON.parse(stdout)));
      child.stdin.end(JSON.stringify({ session_id: session, cwd: root, hook_event_name: event, ...extra }));
    });

  describe("Codex", () => {
    const shell = (session, command) => hook("git-ban.mjs", "codex", session, "PreToolUse", { tool_name: "Bash", tool_input: { command } });
    const patch = (session) => hook("standard-gate.mjs", "codex", session, "PreToolUse", { tool_name: "apply_patch", tool_input: { command: PATCH } });

    it("gets a rule with the first shell call that names such a file, once and again after a compaction", async () => {
      const session = sessionOf([]);
      const given = await shell(session, "cat src/a.ts");
      expect(given.hookSpecificOutput.permissionDecision).toBeUndefined();
      expect(given.hookSpecificOutput.additionalContext).toContain("No default exports.");
      expect(given.hookSpecificOutput.additionalContext).toContain("Shared text.");
      expect(given.hookSpecificOutput.additionalContext).not.toContain("Always there.");
      expect(await shell(session, "cat src/a.ts")).toBeNull();
      expect(await patch(session)).toBeNull();
      await hook("standard-gate.mjs", "codex", session, "SessionStart", { source: "compact" });
      expect((await shell(session, "cat src/a.ts")).hookSpecificOutput.additionalContext).toContain("Shared text.");
    }, 30_000);

    it("gets it with a first edit that runs, and a refused one under a strict rule", async () => {
      const loose = await patch(sessionOf([]));
      expect(loose.hookSpecificOutput.permissionDecision).toBeUndefined();
      expect(loose.hookSpecificOutput.additionalContext).toContain("No default exports.");
      const strict = await patch(sessionOf([style({ strict: true })]));
      expect(strict.hookSpecificOutput).toMatchObject({ permissionDecision: "deny", permissionDecisionReason: expect.stringContaining("Not yet: `src/a.ts` falls under the rule") });
      expect(strict.hookSpecificOutput.permissionDecisionReason).toContain("Shared text.");
    }, 30_000);

    it("takes a patch in a shell command for an edit, for a strict rule and for a standard", async () => {
      put(root, "docs/design.md", "Use the tokens.\n");
      const command = `apply_patch <<'EOF'\n${PATCH}\nEOF`;
      const session = sessionOf([style({ strict: true })], [{ doc: "docs/design.md", files: ["src/**"], except: [], shots: false }]);
      const refused = await shell(session, command);
      expect(refused.hookSpecificOutput.permissionDecision).toBe("deny");
      expect(refused.hookSpecificOutput.permissionDecisionReason).toContain("No default exports.");
      expect(refused.hookSpecificOutput.permissionDecisionReason).toContain("Use the tokens.");
      expect(await shell(session, command)).toBeNull();
    }, 30_000);

    it("gets no rule turned off, and an exception keeps the edit from being refused", async () => {
      expect(await shell(sessionOf([style({ on: false }), shared({ on: false })]), "cat src/a.ts")).toBeNull();
      const excepted = await patch(sessionOf([style({ strict: true, except: ["src/a.ts"] }), shared({ on: false })]));
      expect(excepted.hookSpecificOutput.permissionDecision).toBeUndefined();
      expect(excepted.hookSpecificOutput.additionalContext).toContain("No default exports.");
    }, 30_000);

    it("leaves a session Even Keel did not start and one of Claude Code alone", async () => {
      expect(await shell(randomUUID(), "cat src/a.ts")).toBeNull();
      expect(await hook("git-ban.mjs", undefined, sessionOf([]), "PreToolUse", { tool_name: "Bash", tool_input: { command: "cat src/a.ts" } })).toBeNull();
    }, 30_000);
  });

  describe("Copilot", () => {
    const edit = (session) => hook("standard-gate.mjs", "copilot", session, "PreToolUse", { tool_name: "Edit", tool_input: { path: join(root, "src/a.ts"), old_str: "1", new_str: "2" } });

    it("is not given after a view the rule the CLI loads itself, and an edit then passes", async () => {
      const session = sessionOf([style({ strict: true })]);
      expect(await hook("standard-gate.mjs", "copilot", session, "PostToolUse", { tool_name: "view", tool_input: { path: join(root, "src/a.ts") } })).toBeNull();
      expect(await edit(session)).toBeNull();
    }, 30_000);

    const viewOf = (session, path, extra = {}) => hook("standard-gate.mjs", "copilot", session, "PostToolUse", { tool_name: "view", tool_input: { path, ...extra } });

    it("has had the rule it viewed, the user's copy or the project's file, and is not given it again (BTN-2855)", async () => {
      const copy = join(dir, "account", "even-keel-rules", "0123456789abcdef", ".claude", "rules", "ts", "shared.md");
      put(dir, "account/even-keel-rules/0123456789abcdef/.claude/rules/ts/shared.md", "Shared text.\n");
      const session = sessionOf([style({ strict: true }), shared({ strict: true })]);
      expect(await viewOf(session, copy)).toBeNull();
      expect(await viewOf(session, join(root, ".claude/rules/style.md"))).toBeNull();
      expect(await edit(session)).toBeNull();
      await hook("standard-gate.mjs", "copilot", session, "PreCompact", { trigger: "auto" });
      expect(await viewOf(session, copy)).toBeNull();
      const refused = (await edit(session)).hookSpecificOutput.permissionDecisionReason;
      expect(refused).toContain("No default exports.");
      expect(refused).not.toContain("Shared text.");
    }, 30_000);

    it("has not had a rule it viewed only some lines of", async () => {
      const session = sessionOf([style({ strict: true })]);
      await viewOf(session, join(root, ".claude/rules/style.md"), { view_range: [1, 2] });
      expect((await edit(session)).hookSpecificOutput.permissionDecisionReason).toContain("No default exports.");
    }, 30_000);

    it("gets the rule with an edit without a view, refused only under a strict one", async () => {
      expect((await edit(sessionOf([]))).additionalContext).toContain("No default exports.");
      expect((await edit(sessionOf([style({ strict: true })]))).hookSpecificOutput.permissionDecision).toBe("deny");
    }, 30_000);

    it("gets back after a compaction the rules and the standards it had, which the CLI does not load again", async () => {
      put(root, "docs/design.md", "Use the tokens.\n");
      const view = (session) => hook("standard-gate.mjs", "copilot", session, "PostToolUse", { tool_name: "view", tool_input: { path: join(root, "src/a.ts") } });
      const compact = (session, agent = "copilot") => hook("standard-gate.mjs", agent, session, "PreCompact", { trigger: "auto" });
      const session = sessionOf([shared({ on: false })], [{ doc: "docs/design.md", files: ["src/**"], except: [], shots: false }]);
      expect((await view(session)).additionalContext).not.toContain("No default exports.");
      await compact(session);
      const again = (await view(session)).additionalContext;
      expect(again).toContain("No default exports.");
      expect(again).toContain("Use the tokens.");
      expect(again).not.toContain("Shared text.");
      expect(await view(session)).toBeNull();
      await compact(session);
      expect((await edit(session)).hookSpecificOutput.permissionDecisionReason).toContain("No default exports.");

      const fresh = sessionOf([]);
      await compact(fresh);
      expect(await view(fresh)).toBeNull();
    }, 30_000);

    it("is the only agent whose marks go before a compaction: the others have an event after it", async () => {
      const session = sessionOf([]);
      await hook("git-ban.mjs", "codex", session, "PreToolUse", { tool_name: "Bash", tool_input: { command: "cat src/a.ts" } });
      await hook("standard-gate.mjs", "codex", session, "PreCompact", { trigger: "auto" });
      expect(await hook("git-ban.mjs", "codex", session, "PreToolUse", { tool_name: "Bash", tool_input: { command: "cat src/a.ts" } })).toBeNull();
    }, 30_000);
  });

  describe("OpenCode", () => {
    let kept;
    let plugin;
    beforeEach(async () => {
      kept = { url: process.env.EVEN_KEEL_URL, dir: process.env.EVEN_KEEL_RULES_DIR };
      Object.assign(process.env, { EVEN_KEEL_URL: url, EVEN_KEEL_RULES_DIR: user });
      plugin = await (await import("../opencode/agent-bridge.mjs")).server({ client: {}, directory: root });
    });
    afterEach(() => {
      for (const [name, value] of [["EVEN_KEEL_URL", kept.url], ["EVEN_KEEL_RULES_DIR", kept.dir]]) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    });
    const call = async (sessionID, tool, args) => {
      const output = { output: "" };
      await plugin["tool.execute.before"]({ sessionID, tool }, { args });
      await plugin["tool.execute.after"]({ sessionID, tool, args }, output);
      return output.output;
    };
    const file = () => ({ filePath: join(root, "src/a.ts") });

    it("gets a rule after the read, the shell call or the edit of such a file, once until a compaction", async () => {
      const session = sessionOf([]);
      expect(await call(session, "read", file())).toContain("No default exports.");
      expect(await call(session, "read", file())).toBe("");
      await plugin.event({ event: { type: "session.compacted", properties: { sessionID: session } } });
      expect(await call(session, "bash", { command: "cat a.ts", workdir: join(root, "src") })).toContain("Shared text.");
      expect(await call(sessionOf([]), "write", file())).toContain("No default exports.");
    });

    it("refuses the first edit under a strict rule and gives no rule turned off", async () => {
      const session = sessionOf([style({ strict: true }), shared({ on: false })]);
      await expect(call(session, "edit", file())).rejects.toThrow(/Not yet: `src\/a\.ts` falls under the rule[^]*No default exports\./);
      expect(await call(session, "edit", file())).toBe("");
    });
  });
});
