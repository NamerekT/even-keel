#!/usr/bin/env node
// Stop hook: a chat's session that ends its turn naming an HTML file by its path is reminded once a file that it can
// open it in a tab beside the chat. Only a reminder: the session decides. Which of the files `tab_open` would take and
// no tab shows is Even Keel's to say (`POST /api/sessions/<id>/pages`); a file git keeps is the project's code.
import { execFile } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { namedPages, reminder } from "./named.mjs";

const MARKS = join(tmpdir(), "even-keel-named-pages");

async function main() {
  const input = JSON.parse(readFileSync(0, "utf8"));
  if (!input || input.stop_hook_active || input.agent_id) return;
  const { session_id: session, last_assistant_message: message } = input;
  if (typeof session !== "string" || !/^[\w-]+$/.test(session) || typeof message !== "string") return;
  const folders = [input.cwd, process.env.CLAUDE_PROJECT_DIR].filter((folder) => typeof folder === "string" && folder !== "");
  const named = namedPages(message, folders);
  if (named.length === 0) return;

  const told = toldOf(session);
  const pages = (await unshownOf(session, named)).filter(({ path }) => !told.includes(path));
  const inGit = await Promise.all(pages.map(({ path }) => isTracked(path)));
  const left = pages.filter((_, index) => !inGit[index]);
  if (left.length === 0) return;
  // Ahead of the words: with no mark kept they would come at every turn.
  mkdirSync(MARKS, { recursive: true });
  writeFileSync(join(MARKS, `${session}.json`), JSON.stringify([...told, ...left.map(({ path }) => path)]));
  process.stdout.write(JSON.stringify({ decision: "block", reason: reminder(left.map(({ file }) => file)) }));
}

/** Of `files`, those the session can open and no tab of it shows: `{ path, file }`, the real path and the one from its folder. */
async function unshownOf(session, files) {
  const base = (process.env.EVEN_KEEL_URL || "http://127.0.0.1:4747").replace(/\/+$/, "");
  const response = await fetch(`${base}/api/sessions/${encodeURIComponent(session)}/pages`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ files }),
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) return [];
  const pages = (await response.json())?.pages;
  return Array.isArray(pages) ? pages.filter((page) => typeof page?.path === "string" && typeof page.file === "string") : [];
}

function toldOf(session) {
  try {
    const told = JSON.parse(readFileSync(join(MARKS, `${session}.json`), "utf8"));
    return Array.isArray(told) ? told : [];
  } catch {
    return [];
  }
}

function isTracked(path) {
  return new Promise((resolve) => {
    const args = ["--literal-pathspecs", "ls-files", "--error-unmatch", "--", basename(path)];
    execFile("git", args, { cwd: dirname(path), windowsHide: true, timeout: 3000 }, (error) => resolve(error === null));
  });
}

// No Even Keel, or no answer in time, must never keep the session from stopping.
main().catch(() => {});
