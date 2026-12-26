import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

// The hook as the agents run it: the script, the event's JSON on stdin, Even Keel on EVEN_KEEL_URL.
const HOOKS = dirname(fileURLToPath(import.meta.url));
let server;
let url;
let folder;
let temp;
/** What Even Keel was asked, and which of the files it says stand in no tab. */
let asked;
let unshown;

beforeAll(async () => {
  server = createServer(async (request, response) => {
    let text = "";
    for await (const chunk of request) text += chunk;
    asked.push({ method: request.method, url: request.url, body: JSON.parse(text) });
    if (unshown === undefined) return void response.writeHead(404).end();
    response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ pages: unshown(asked.at(-1).body.files) }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  url = `http://127.0.0.1:${server.address().port}`;
  folder = mkdtempSync(join(tmpdir(), "even-keel-named-page-"));
  temp = mkdtempSync(join(tmpdir(), "even-keel-named-marks-"));
  mkdirSync(join(folder, ".temp"));
  for (const file of ["kept.html", "mock.html", ".temp/a.html", ".temp/b.html"]) writeFileSync(join(folder, file), "<h1>x</h1>");
  execFileSync("git", ["init", "-q"], { cwd: folder });
  execFileSync("git", ["add", "kept.html"], { cwd: folder });
});
afterAll(() => {
  server.close();
  for (const dir of [folder, temp]) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});
beforeEach(() => {
  asked = [];
  unshown = (files) => files.map((path) => ({ path, file: path.slice(folder.length + 1).replaceAll("\\", "/") }));
});

function run(input, env = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [join(HOOKS, "named-page.mjs")], { env: { ...process.env, EVEN_KEEL_URL: url, TEMP: temp, TMP: temp, TMPDIR: temp, ...env } });
    let stdout = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.on("close", (code) => resolve({ code, stdout }));
    child.stdin.end(typeof input === "string" ? input : JSON.stringify(input));
  });
}
const stop = (message, extra = {}) => ({ session_id: randomUUID(), hook_event_name: "Stop", cwd: folder, stop_hook_active: false, last_assistant_message: message, ...extra });
const SILENT = { code: 0, stdout: "" };

describe("named-page", () => {
  it("goes on with the turn over a page file that is in no tab", async () => {
    const input = stop("The mock is ready: `.temp/a.html`");
    const { stdout } = await run(input);
    expect(JSON.parse(stdout)).toEqual({ decision: "block", reason: expect.stringContaining('tab_open (file: ".temp/a.html")') });
    expect(asked).toEqual([{ method: "POST", url: `/api/sessions/${input.session_id}/pages`, body: { files: [join(folder, ".temp", "a.html")] } }]);
  });

  it("reminds of a file once a session, and of a new one beside it", async () => {
    const session_id = randomUUID();
    expect((await run(stop("`.temp/a.html`", { session_id }))).stdout).not.toBe("");
    expect(await run(stop("`.temp/a.html` again", { session_id }))).toEqual(SILENT);
    const { reason } = JSON.parse((await run(stop("`.temp/a.html` and `.temp/b.html`", { session_id }))).stdout);
    expect(reason).toContain(".temp/b.html");
    expect(reason).not.toContain(".temp/a.html");
    expect((await run(stop("`.temp/a.html`"))).stdout).not.toBe("");
  });

  it("names several files in one reminder", async () => {
    const { reason } = JSON.parse((await run(stop("`.temp/a.html`, `.temp/b.html`"))).stdout);
    expect(reason).toContain("- .temp/a.html\n- .temp/b.html");
  });

  it("passes a file of git: it is the project's code", async () => {
    expect(await run(stop("Changed kept.html"))).toEqual(SILENT);
    const { reason } = JSON.parse((await run(stop("Changed kept.html, see mock.html"))).stdout);
    expect(reason).not.toContain("kept.html");
  });

  it("passes what Even Keel says is shown, outside the folder or not a chat's", async () => {
    unshown = () => [];
    const session_id = randomUUID();
    expect(await run(stop("`.temp/a.html`", { session_id }))).toEqual(SILENT);
    // Nothing was said of it, so its one reminder is still ahead.
    unshown = (files) => files.map((path) => ({ path, file: "a.html" }));
    expect((await run(stop("`.temp/a.html`", { session_id }))).stdout).not.toBe("");
  });

  it("asks nothing without a page file in the message, in a turn a hook went on with, or in a subagent", async () => {
    expect(await run(stop("Done: notes.md"))).toEqual(SILENT);
    expect(await run(stop("`gone.html`"))).toEqual(SILENT);
    expect(await run(stop("`mock.html`", { stop_hook_active: true }))).toEqual(SILENT);
    expect(await run(stop("`mock.html`", { agent_id: "a1" }))).toEqual(SILENT);
    expect(await run(stop(undefined))).toEqual(SILENT);
    expect(asked).toEqual([]);
  });

  it("lets the session stop when Even Keel is away, older or answers nonsense", async () => {
    expect(await run(stop("`mock.html`"), { EVEN_KEEL_URL: "http://127.0.0.1:1" })).toEqual(SILENT);
    unshown = undefined;
    expect(await run(stop("`mock.html`"))).toEqual(SILENT);
    unshown = () => "nonsense";
    expect(await run(stop("`mock.html`"))).toEqual(SILENT);
    expect(await run("not JSON")).toEqual(SILENT);
  });

  it("is a Stop hook of the package", () => {
    const { hooks } = JSON.parse(readFileSync(join(HOOKS, "hooks.json"), "utf8"));
    expect(Object.keys(hooks)).toEqual(["Stop"]);
    const script = /hooks\/([\w-]+\.mjs)/.exec(hooks.Stop[0].hooks[0].command)[1];
    expect(existsSync(join(HOOKS, script))).toBe(true);
  });
});
