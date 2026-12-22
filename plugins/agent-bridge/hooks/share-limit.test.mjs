import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SHARE_LIMIT as SERVICE_LIMIT } from "../../../src/sessions/share.ts";
import { SHARE_LIMIT, shareRefusal } from "./share-limit.mjs";

const HOOKS = dirname(fileURLToPath(import.meta.url));
const asked = [];
let dir;
let server;
let url;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "share-limit-"));
  for (const [name, size] of [["small.txt", 5], ["whole.mp4", SHARE_LIMIT], ["long run.mp4", Math.round(1.4 * SHARE_LIMIT)], ["over.zip", SHARE_LIMIT + 1]]) {
    writeFileSync(join(dir, name), "");
    truncateSync(join(dir, name), size);
  }
  server = createServer((request, response) => {
    asked.push(request.url);
    if (request.url === "/api/sessions/served/standards") response.writeHead(200, { "content-type": "application/json" }).end("{}");
    else response.writeHead(404).end();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  url = `http://127.0.0.1:${server.address().port}`;
});

afterAll(() => {
  server.close();
  rmSync(dir, { recursive: true, force: true });
});

const call = (files, session = "served") => ({
  session_id: session,
  cwd: dir,
  hook_event_name: "PreToolUse",
  tool_name: "SendUserFile",
  tool_input: { files, status: "normal" },
});

function run(input, evenKeel = url) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [join(HOOKS, "share-limit.mjs")], { env: { ...process.env, EVEN_KEEL_URL: evenKeel } });
    let stdout = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.on("close", (code) => resolve({ code, stdout }));
    child.stdin.end(JSON.stringify(input));
  });
}

describe("the limit on a file a session sends (BTN-2204)", () => {
  it("is the service's own", () => {
    expect(SHARE_LIMIT).toBe(SERVICE_LIMIT);
  });

  it("lets files up to the limit through, and a path that is no file: the tool answers for it", () => {
    expect(shareRefusal(call(["small.txt", "whole.mp4", "gone.txt", "."]))).toBeNull();
    expect(shareRefusal({ ...call(["over.zip"]), tool_name: "Read" })).toBeNull();
    expect(shareRefusal({ ...call([]), tool_input: { files: "over.zip" } })).toBeNull();
  });

  it("names each file over it with its size, by a relative or an absolute path", () => {
    const text = shareRefusal(call(["small.txt", "long run.mp4", join(dir, "over.zip")]));
    expect(text).toContain("long run.mp4 (1.40 GB)");
    expect(text).toContain("over.zip (1.01 GB)");
    expect(text).toContain("up to 1 GB");
    expect(text).toContain("Do not send them again: tell the user where the files lie.");
    expect(text).not.toContain("small.txt");
  });

  it("refuses the call of a session Even Keel serves, and leaves any other alone", async () => {
    const { stdout } = await run(call(["over.zip"]));
    expect(JSON.parse(stdout)).toEqual({
      hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: shareRefusal(call(["over.zip"])) },
    });
    expect(await run(call(["over.zip"], "by-hand"))).toEqual({ code: 0, stdout: "" });
    expect(await run(call(["over.zip"]), "http://127.0.0.1:9")).toEqual({ code: 0, stdout: "" });
  });

  it("does not ask Even Keel about a file under the limit", async () => {
    asked.length = 0;
    expect(await run(call(["small.txt"]))).toEqual({ code: 0, stdout: "" });
    expect(asked).toEqual([]);
  });
});
