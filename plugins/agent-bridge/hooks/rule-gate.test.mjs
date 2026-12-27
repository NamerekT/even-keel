import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { clearRulesHad, rulesAt, rulesHad, ruleStandards } from "./rule-gate.mjs";
import { standardsRefusal } from "./standards.mjs";

const HOOKS = dirname(fileURLToPath(import.meta.url));
const STYLE = '---\npaths:\n  - "src/**/*.{ts,tsx}"\n---\n\n# Style\n\nNo default exports.\n\n## The check\n\n- Are the names clear?\n';

let dir;
let root;
let home;

const put = (base, file, text) => {
  mkdirSync(dirname(join(base, file)), { recursive: true });
  writeFileSync(join(base, file), text);
};

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "rule-gate-"));
  root = join(dir, "repo");
  home = join(dir, "home");
  put(root, ".claude/rules/style.md", STYLE);
  put(home, "rules/ts/shared.md", '---\npaths: "**/*.ts"\n---\nShared text.\n');
});

afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));

const style = (fields = {}) => ({ place: "project", file: "style.md", strict: true, shots: false, except: [], ...fields });
const shared = (fields = {}) => ({ place: "user", file: "ts/shared.md", strict: true, shots: false, except: [], ...fields });
const edit = (file, rules, marks = rulesHad(join(dir, "marks"), "s-1")) => rulesAt("Edit", { file_path: join(root, file) }, root, rules, marks, join(home, "rules"));

describe("rulesAt", () => {
  it("refuses the first edit of a file under a strict rule with the rule's text, then lets it pass", () => {
    const refused = edit("src/a.tsx", [style()]);
    expect(refused).toContain("`src/a.tsx` falls under the rule `.claude/rules/style.md`");
    expect(refused).toContain("No default exports.");
    expect(refused).not.toContain("paths:");
    expect(edit("src/b.ts", [style()])).toBeNull();
  });

  it("takes the user's rules from the account folder and gives two rules in one refusal", () => {
    const refused = edit("src/a.ts", [style(), shared()]);
    expect(refused).toContain("`~/.claude/rules/ts/shared.md`");
    expect(refused).toContain("Shared text.");
    expect(refused).toContain("No default exports.");
  });

  it("passes a read, a file outside the masks, the folder or under an exception, and a rule that is not strict", () => {
    const marks = rulesHad(join(dir, "marks"), "s-1");
    expect(rulesAt("Read", { file_path: join(root, "src/a.ts") }, root, [style()], marks, join(home, "rules"))).toBeNull();
    expect(edit("docs/a.md", [style()])).toBeNull();
    expect(rulesAt("Edit", { file_path: join(dir, "src/a.ts") }, root, [style()], marks, join(home, "rules"))).toBeNull();
    expect(edit("src/a.test.ts", [style({ except: ["*.test.ts"] })])).toBeNull();
    expect(edit("src/a.ts", [style({ strict: false, shots: true })])).toBeNull();
    expect(edit("src/a.ts", [style({ except: ["*.test.ts"] })])).not.toBeNull();
  });

  it("holds nothing by a rule that is gone, has no text or no masks", () => {
    put(root, ".claude/rules/empty.md", '---\npaths: "**/*.ts"\n---\n');
    put(root, ".claude/rules/always.md", "Always loaded.\n");
    expect(edit("src/a.ts", ["gone.md", "empty.md", "always.md"].map((file) => style({ file })))).toBeNull();
  });
});

describe("rulesHad", () => {
  it("keeps a subagent's marks apart and takes them with a compaction of the session only", () => {
    const marks = join(dir, "marks");
    const file = join(root, ".claude/rules/style.md");
    rulesHad(marks, "s-1", "agent-1").add(file);
    expect(rulesHad(marks, "s-1").has(file)).toBe(false);
    rulesHad(marks, "s-1").add(file);
    expect(rulesHad(marks, "s-1").has(file)).toBe(true);
    clearRulesHad(marks, "s-1");
    expect(rulesHad(marks, "s-1").has(file)).toBe(false);
    expect(rulesHad(marks, "s-1", "agent-1").has(file)).toBe(true);
  });
});

describe("shots of a rule", () => {
  it("names the answers file only when the rule has questions (BTN-2396)", () => {
    expect(edit("src/a.ts", [style({ shots: true })])).toContain(".temp/style-check.md");
    const plain = edit("src/a.ts", [shared({ shots: true })]);
    expect(plain).toContain(".temp/shot/");
    expect(plain).not.toContain("shared-check.md");
    expect(plain).not.toContain("The check");
  });

  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" });

  it("holds the merge until the shots and the answers are there", async () => {
    git("init", "-q", "-b", "main");
    git("config", "user.name", "John Doe");
    git("config", "user.email", "john@example.com");
    git("add", ".");
    git("commit", "-qm", "start");
    git("checkout", "-qb", "task");
    put(root, "src/a.ts", "export const a = 1\n");
    git("add", ".");
    git("commit", "-qm", "work");
    const refusal = (fields) => standardsRefusal(root, "main", ruleStandards(root, [style({ strict: false, ...fields })], join(home, "rules")));
    expect(await refusal({ shots: false })).toBeNull();
    expect(await refusal({ shots: true, except: ["src/**"] })).toBeNull();
    expect(await refusal({ shots: true })).toMatch(/`\.claude\/rules\/style\.md`: no shots in/);
    const at = (file, seconds) => utimesSync(join(root, file), new Date(), new Date(Date.now() + seconds * 1000));
    const shots = /no shots in `([^`]+)\/`/.exec(await refusal({ shots: true }))[1];
    put(root, `${shots}/a.png`, "x");
    at(`${shots}/a.png`, 10);
    expect(await refusal({ shots: true })).toContain("Are the names clear?");
    put(root, ".temp/style-check.md", "- Are the names clear? Yes.\n");
    at(".temp/style-check.md", 20);
    expect(await refusal({ shots: true })).toBeNull();
  }, 20_000);
});

describe("the hook with rules", { timeout: 30_000 }, () => {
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
    for (const id of sessions) for (const name of [id, `${id}.agent-1`]) rmSync(join(tmpdir(), "claude-context-checkpoint", `${name}.rules.txt`), { force: true });
  });

  const sessionOf = (rules) => {
    const id = randomUUID();
    sessions.push(id);
    answers.set(`/api/sessions/${id}/standards`, { standards: [], rules });
    answers.set(`/api/sessions/${id}/check`, { commands: [], branch: "main", standards: [], rules });
    return id;
  };
  const run = (session, event, extra) =>
    new Promise((resolve) => {
      const env = { ...process.env, EVEN_KEEL_URL: url, EVEN_KEEL_AGENT: undefined, CLAUDE_CONFIG_DIR: home, CLAUDE_PROJECT_DIR: root };
      const child = spawn(process.execPath, [join(HOOKS, "standard-gate.mjs")], { env });
      let stdout = "";
      child.stdout.on("data", (chunk) => (stdout += chunk));
      child.on("close", () => resolve(stdout === "" ? null : JSON.parse(stdout)));
      child.stdin.end(JSON.stringify({ session_id: session, cwd: root, hook_event_name: event, ...extra }));
    });
  const tryEdit = (session, extra = {}) => run(session, "PreToolUse", { tool_name: "Edit", tool_input: { file_path: join(root, "src/a.ts") }, ...extra });
  const loaded = (session, file, extra = {}) => run(session, "InstructionsLoaded", { load_reason: "path_glob_match", file_path: file, ...extra });

  it("denies an edit once and again after a compaction", async () => {
    const session = sessionOf([style(), shared()]);
    const refused = await tryEdit(session);
    expect(refused.hookSpecificOutput).toMatchObject({ permissionDecision: "deny", permissionDecisionReason: expect.stringContaining("No default exports.") });
    expect(refused.hookSpecificOutput.permissionDecisionReason).toContain("Shared text.");
    expect(await tryEdit(session)).toBeNull();
    await run(session, "SessionStart", { source: "compact" });
    expect(await tryEdit(session)).not.toBeNull();
  });

  it("denies an edit once in a worktree the session entered itself, by the masks and the rule of that copy (BTN-2391)", async () => {
    const worktree = ".claude/worktrees/x";
    put(root, `${worktree}/.git`, `gitdir: ${join(root, ".git", "worktrees", "x")}\n`);
    put(root, `${worktree}/.claude/rules/style.md`, STYLE.replace("No default exports.", "The copy's text."));
    const editThere = (session) => tryEdit(session, { cwd: join(root, worktree), tool_input: { file_path: join(root, worktree, "src/a.ts") } });
    const session = sessionOf([style()]);
    const refused = await editThere(session);
    expect(refused.hookSpecificOutput).toMatchObject({ permissionDecision: "deny", permissionDecisionReason: expect.stringContaining("`src/a.ts` falls under the rule") });
    expect(refused.hookSpecificOutput.permissionDecisionReason).toContain("The copy's text.");
    expect(await editThere(session)).toBeNull();
    const other = sessionOf([style()]);
    await loaded(other, join(root, worktree, ".claude", "rules", "style.md"));
    expect(await editThere(other)).toBeNull();
  });

  it("lets the edit through once the CLI said it loaded the rule, for the session and for a subagent apart", async () => {
    const session = sessionOf([style()]);
    const rule = join(root, ".claude", "rules", "style.md");
    await loaded(session, rule, { agent_id: "agent-1" });
    expect(await tryEdit(session, { agent_id: "agent-1" })).toBeNull();
    expect(await tryEdit(session)).not.toBeNull();
    const other = sessionOf([style()]);
    await loaded(other, rule);
    expect(await tryEdit(other)).toBeNull();
  });

  it("sends back a turn that asks for a pull request while the shots are missing", async () => {
    const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" });
    git("init", "-q", "-b", "main");
    git("config", "user.name", "John Doe");
    git("config", "user.email", "john@example.com");
    git("commit", "-qm", "start", "--allow-empty");
    git("checkout", "-qb", "task");
    put(root, "src/a.ts", "export const a = 1\n");
    git("add", ".");
    git("commit", "-qm", "work");
    const session = sessionOf([style({ strict: false, shots: true })]);
    const stop = { stop_hook_active: false, last_assistant_message: "Done.\n\nPULL REQUEST: ABC-1 the work" };
    expect(await run(session, "Stop", stop)).toMatchObject({ decision: "block", reason: expect.stringContaining(".claude/rules/style.md") });
  }, 20_000);
});
