#!/usr/bin/env node
// A record of the project memory changed on the same lines on two machines (BTN-1686): Even Keel's sync keeps the
// newer version in the file and lists the open conflicts, with the other version, in the memory folder's
// `.git/even-keel-conflicts.json` (`CONFLICTS_FILE`, src/memory/git/conflicts.ts). A read or an edit of a file of that
// folder brings them into the context: every one at the first touch in the session, one again whenever its own file is
// touched, until the record is saved after the conflict. A save that leaves the text as it was is marked in
// `.git/even-keel-saved.json` for the next sync to end the conflict (BTN-1746). It reads only the local folder, so it
// works without the hub.
// The global configuration's copy `~/.claude-config` (BTN-1690) keeps its conflicts the same way, its files in subfolders.
// A skill of it loaded by the `Skill` tool or by a typed `/<name>` counts as a read of its `SKILL.md`, and the
// `CLAUDE.md` of `~/.claude` or of an account folder, which lies outside the copy, as the copy's `CLAUDE.md` (BTN-2850).
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { contextOutput } from "./evenkeel.mjs";
import { writtenFiles } from "./shell-writes.mjs";

export const CONFLICTS_FILE = join(".git", "even-keel-conflicts.json");
/** The conflicts sessions saved with the text unchanged (BTN-1746): `SAVED_FILE` of src/memory/git/conflicts.ts. */
export const SAVED_FILE = join(".git", "even-keel-saved.json");
const SAVES = new Set(["Edit", "Write", "MultiEdit"]);
const SHELLS = new Set(["Bash", "PowerShell"]);
const MARKS_DIR = join(tmpdir(), "even-keel-memory-conflicts");
const CONFIG_STORE = ".claude-config";
const CLAUDE_MD = "CLAUDE.md";
/** What the global folder and the copy last exchanged: `STATE_FILE` of src/memory/git/config-files.ts. */
const EXCHANGE_FILE = join(".git", "even-keel-config-files.json");

const hashOf = (text) => createHash("sha256").update(text).digest("hex");
const ownEnv = () => ({ home: homedir(), configDir: process.env.CLAUDE_CONFIG_DIR });
const samePath = (a, b) => (process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b);

function hashAt(path) {
  try {
    return hashOf(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

function readJson(path, fallback) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return fallback;
  }
}

function savedIn(folder) {
  const saved = readJson(join(folder, SAVED_FILE), { saved: [] }).saved;
  return Array.isArray(saved) ? saved : [];
}

/**
 * The open conflicts of the folder whose file is still as the conflict left it and not saved since (`SAVED_FILE`);
 * a person's ones (`human`) are not a session's.
 */
export function pendingIn(folder) {
  const conflicts = readJson(join(folder, CONFLICTS_FILE), { conflicts: [] }).conflicts;
  if (!Array.isArray(conflicts)) return [];
  const saved = savedIn(folder);
  return conflicts.filter((conflict) => {
    if (conflict.human === true) return false;
    if (saved.some((mark) => mark?.file === conflict.file && mark?.hash === conflict.hash)) return false;
    return typeof conflict.note === "string" && hashAt(join(folder, conflict.file)) === conflict.hash;
  });
}

/** A save that left the file of an open conflict as it was: marked, so Even Keel's next sync ends the conflict. */
function markSaved({ folder, target, file }) {
  const conflict = pendingIn(folder).find((each) => resolve(folder, each.file) === target);
  if (conflict === undefined) return;
  // A `CLAUDE.md` outside the copy may be stale: it ends the conflict only with the conflict's own text.
  if (file !== target && hashAt(file) !== conflict.hash) return;
  writeFileSync(join(folder, SAVED_FILE), JSON.stringify({ saved: [...savedIn(folder), { file: conflict.file, hash: conflict.hash }] }));
}

/** The path with every link resolved; a file not made yet — through its nearest existing folder. */
function realOf(path) {
  let rest = "";
  for (let at = path; ; ) {
    try {
      return join(realpathSync(at), rest);
    } catch {
      const up = dirname(at);
      if (up === at) return path;
      rest = join(basename(at), rest);
      at = up;
    }
  }
}

/**
 * The working copy a file lies in: the first folder up from its real path with a `.git`. A skill opened through
 * `~/.claude/skills/<name>` or an account folder's link lies in the global configuration's copy (BTN-1690).
 */
function folderOf(file) {
  for (let at = dirname(file); ; ) {
    if (existsSync(join(at, ".git"))) return at;
    const up = dirname(at);
    if (up === at) return null;
    at = up;
  }
}

/** Whether the path names a `CLAUDE.md` the CLI reads as the user's own: of the global folder or of an account's. */
function claudeMdOf(path, { home, configDir }) {
  if (!samePath(basename(path), CLAUDE_MD)) return null;
  const at = realOf(dirname(path));
  if (samePath(at, realOf(join(home, ".claude")))) return "global";
  if (samePath(dirname(at), realOf(join(home, ".claude-accounts")))) return "account";
  return configDir && samePath(at, realOf(resolve(configDir))) ? "account" : null;
}

/**
 * Where a session's path lies for the conflicts: the working copy `folder`, the file there (`target`) and the file the
 * path really names. The CLI's `CLAUDE.md` stands for the global configuration copy's one while the two are exchanged,
 * which they are not on a machine with its own configuration.
 */
function placeOf(path, env) {
  const file = realOf(path);
  const claudeMd = claudeMdOf(path, env);
  if (claudeMd !== null) {
    const store = realOf(join(env.home, CONFIG_STORE));
    if (readJson(join(store, EXCHANGE_FILE), {})?.[CLAUDE_MD] !== undefined) return { folder: store, target: join(store, CLAUDE_MD), file, claudeMd };
  }
  const folder = folderOf(file);
  return folder === null ? null : { folder, target: file, file };
}

/** The skill a call loads: by the `Skill` tool, or by a message typed as `/<name>`, which makes no tool call (BTN-2851). */
function loadedSkill(input) {
  if (input?.hook_event_name !== "UserPromptSubmit") return input?.tool_name === "Skill" ? input.tool_input?.skill : undefined;
  return /^\/(\S+)/.exec(input.prompt)?.[1];
}

/** The `SKILL.md` of a skill the global configuration's copy keeps, by its name; else null. */
function skillFile(name, home) {
  if (typeof name !== "string" || name.startsWith(".") || !/^[^\\/:]+$/.test(name)) return null;
  const path = join(home, CONFIG_STORE, "skills", name, "SKILL.md");
  return existsSync(path) ? path : null;
}

/**
 * The files a shell command saved: those the CLI saw change (`bashEditDiff`) and those its text writes — a save that
 * left the text as it was is in no diff.
 */
function savedByShell(input, env) {
  const changed = input.tool_response?.bashEditDiff?.changedFiles;
  const cwd = input.cwd || ".";
  const paths = [...(Array.isArray(changed) ? changed : []), ...writtenFiles(input.tool_input?.command, resolve(cwd))];
  for (const path of new Set(paths)) {
    if (typeof path !== "string" || path === "") continue;
    const place = placeOf(resolve(cwd, path), env);
    if (place !== null) markSaved(place);
  }
}

/**
 * The text for the context of this tool call, or null; `marks` keeps what the session was told. A save done (after an
 * edit tool) says nothing: it ends its file's conflict, by a commit when it changed the text, else by `markSaved`.
 */
export function conflictsFor(input, marksDir = MARKS_DIR, env = ownEnv()) {
  if (SHELLS.has(input?.tool_name)) {
    if (input.hook_event_name === "PostToolUse") savedByShell(input, env);
    return null;
  }
  const skill = loadedSkill(input);
  const path = skill === undefined ? input?.tool_input?.file_path : skillFile(skill, env.home);
  if (typeof path !== "string" || path === "" || typeof input.session_id !== "string") return null;
  const place = placeOf(resolve(input.cwd || ".", path), env);
  if (place === null) return null;
  const { folder, target, file } = place;
  if (input.hook_event_name === "PostToolUse" && SAVES.has(input.tool_name)) {
    markSaved(place);
    return null;
  }
  const pending = pendingIn(folder);
  if (pending.length === 0) return null;
  const marksFile = join(marksDir, `${input.session_id.replace(/[^\w.-]/g, "_")}.json`);
  const told = new Set(readJson(marksFile, []));
  const due = pending.filter((conflict) => {
    const key = `${folder}\0${conflict.file}\0${conflict.hash}`;
    const touched = resolve(folder, conflict.file) === target;
    if (told.has(key) && !touched) return false;
    told.add(key);
    return true;
  });
  if (due.length === 0) return null;
  try {
    mkdirSync(marksDir, { recursive: true });
    writeFileSync(marksFile, JSON.stringify([...told]));
  } catch {}
  const notes = due.map((conflict) => conflict.note);
  if (place.claudeMd === "account" && due.some((conflict) => conflict.file === CLAUDE_MD))
    notes.push(`${file} is an account folder's copy of CLAUDE.md, overwritten at that account's next launch: merge into ${join(env.home, ".claude", CLAUDE_MD)}, not into it.`);
  return notes.join("\n\n");
}

function main() {
  let input;
  try {
    input = JSON.parse(readFileSync(0, "utf8"));
  } catch {
    return;
  }
  const text = conflictsFor(input);
  if (text !== null) process.stdout.write(JSON.stringify(contextOutput(input.hook_event_name, text)));
}

// A broken memory folder must never break the tool call.
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    main();
  } catch {}
}
