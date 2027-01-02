import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CONFLICTS_FILE, conflictsFor, SAVED_FILE } from "./memory-conflicts.mjs";

const HOOKS = dirname(fileURLToPath(import.meta.url));
let root;
let folder;
let marks;

const hashOf = (text) => createHash("sha256").update(text).digest("hex");
const KEPT = "---\nname: tone\n---\n\nNewer.\n";

function conflict(file, kept = KEPT) {
  writeFileSync(join(folder, file), kept);
  return { file, commit: "c1", other: "c0", since: "2026-11-24T20:46:00Z", hash: hashOf(kept), otherText: "Older.\n", note: `merge ${file}` };
}

function listConflicts(...conflicts) {
  mkdirSync(join(folder, ".git"), { recursive: true });
  writeFileSync(join(folder, CONFLICTS_FILE), JSON.stringify({ conflicts }));
}

describe("a shell command", () => {
  const shell = (command, response) => ({ session_id: "s-1", cwd: folder, hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command }, tool_response: response });

  it.each([
    ["writes it by its text", "echo same > tone.md", {}],
    ["is seen to change it by the CLI", "node save.mjs", { bashEditDiff: { changedFiles: ["tone.md"] } }],
  ])("counts as a save when it %s", (_, command, response) => {
    listConflicts(conflict("tone.md"));
    expect(conflictsFor(shell(command, response), marks)).toBeNull();
    expect(JSON.parse(readFileSync(join(folder, SAVED_FILE), "utf8")).saved).toHaveLength(1);
  });
});

const touch = (file,session = "s-1", event = "PostToolUse", tool = "Read") => ({
  session_id: session,
  cwd: root,
  hook_event_name: event,
  tool_name: tool,
  tool_input: { file_path: join(folder, file) },
});

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "even-keel-memory-hook-"));
  folder = join(root, "memory");
  marks = join(root, "marks");
  mkdirSync(folder);
  writeFileSync(join(folder, "other.md"), "Other record.\n");
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("the memory conflicts hook", () => {
  it("gives every open conflict at the first touch of the folder, then one again when its own file is touched", () => {
    listConflicts(conflict("tone.md"), conflict("pace.md"));
    expect(conflictsFor(touch("other.md"), marks)).toBe("merge tone.md\n\nmerge pace.md");
    expect(conflictsFor(touch("other.md"), marks)).toBeNull();
    expect(conflictsFor(touch("pace.md", "s-1", "PreToolUse", "Edit"), marks)).toBe("merge pace.md");
    expect(conflictsFor(touch("other.md", "s-2"), marks)).toBe("merge tone.md\n\nmerge pace.md");
  });

  it("says nothing of a record saved after the conflict, of a folder without conflicts or of a call without a file", () => {
    listConflicts(conflict("tone.md"));
    writeFileSync(join(folder, "tone.md"), "Merged.\n");
    expect(conflictsFor(touch("tone.md"), marks)).toBeNull();
    rmSync(join(folder, CONFLICTS_FILE));
    expect(conflictsFor(touch("tone.md"), marks)).toBeNull();
    expect(conflictsFor({ session_id: "s-1", tool_input: { command: "ls" } }, marks)).toBeNull();
  });

  it("finds the global configuration's conflicts for a skill file opened through a link, and leaves a person's ones out (BTN-1690)", () => {
    const skill = join(folder, "skills", "review");
    mkdirSync(skill, { recursive: true });
    mkdirSync(join(folder, "hooks"));
    listConflicts(conflict(join("skills", "review", "SKILL.md").replace(/\\/g, "/")), { ...conflict("hooks/guard.mjs"), human: true });
    const linked = join(root, "home", ".claude", "skills", "review");
    mkdirSync(dirname(linked), { recursive: true });
    symlinkSync(skill, linked, process.platform === "win32" ? "junction" : "dir");
    const through = (file, session) => ({ ...touch("x", session), tool_input: { file_path: join(linked, file) } });
    expect(conflictsFor(through("SKILL.md", "s-1"), marks)).toBe("merge skills/review/SKILL.md");
    expect(conflictsFor(through("SKILL.md", "s-1"), marks)).toBe("merge skills/review/SKILL.md");
    expect(conflictsFor(through("new.md", "s-2"), marks)).toBe("merge skills/review/SKILL.md");
  });

  it("marks a conflict saved when a session saves its file unchanged, and tells of it no more (BTN-1746)", () => {
    listConflicts(conflict("tone.md"), conflict("pace.md"), { ...conflict("guard.mjs"), human: true });
    expect(conflictsFor(touch("tone.md", "s-1", "PostToolUse", "Write"), marks)).toBeNull();
    expect(JSON.parse(readFileSync(join(folder, SAVED_FILE), "utf8"))).toEqual({ saved: [{ file: "tone.md", hash: hashOf(KEPT) }] });
    expect(conflictsFor(touch("other.md", "s-2"), marks)).toBe("merge pace.md");
    conflictsFor(touch("tone.md", "s-1", "PostToolUse", "Edit"), marks);
    conflictsFor(touch("guard.mjs", "s-1", "PostToolUse", "Write"), marks);
    writeFileSync(join(folder, "pace.md"), "Merged.\n");
    conflictsFor(touch("pace.md", "s-1", "PostToolUse", "MultiEdit"), marks);
    expect(JSON.parse(readFileSync(join(folder, SAVED_FILE), "utf8")).saved).toEqual([{ file: "tone.md", hash: hashOf(KEPT) }]);
  });

  describe("the global configuration outside its copy (BTN-2850)", () => {
    let home;
    let store;
    let env;

    const call = (tool, toolInput, session = "s-1") => conflictsFor({ session_id: session, cwd: root, hook_event_name: "PostToolUse", tool_name: tool, tool_input: toolInput }, marks, env);
    const read = (path, session) => call("Read", { file_path: path }, session);
    const write = (path) => call("Write", { file_path: path });
    const put = (path, text) => {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, text);
      return path;
    };
    const saved = () => (existsSync(join(store, SAVED_FILE)) ? JSON.parse(readFileSync(join(store, SAVED_FILE), "utf8")).saved : []);
    const exchanged = (state) => writeFileSync(join(store, ".git", "even-keel-config-files.json"), JSON.stringify(state));

    beforeEach(() => {
      home = join(root, "home");
      store = join(home, ".claude-config");
      env = { home, configDir: undefined };
      folder = store;
      mkdirSync(join(store, "skills", "review"), { recursive: true });
    });

    it("tells of a skill's conflict when the skill is loaded by name, and again at its next load", () => {
      put(join(store, "skills", "review", "SKILL.md"), KEPT);
      listConflicts(conflict("skills/review/SKILL.md"));
      expect(call("Skill", { skill: "review" })).toBe("merge skills/review/SKILL.md");
      expect(call("Skill", { skill: "review", args: "x" })).toBe("merge skills/review/SKILL.md");
    });

    it("tells of a skill's conflict when a message typed as /name loads the skill (BTN-2851)", () => {
      put(join(store, "skills", "review", "SKILL.md"), KEPT);
      listConflicts(conflict("skills/review/SKILL.md"));
      const typed = (prompt) => conflictsFor({ session_id: "s-1", cwd: root, hook_event_name: "UserPromptSubmit", prompt }, marks, env);
      expect(typed("/review")).toBe("merge skills/review/SKILL.md");
      expect(typed("/review the diff\nand the docs")).toBe("merge skills/review/SKILL.md");
      for (const other of ["review", "see /review", "/unknown", "/review/notes.md is stale", "/plugin:review"]) expect(typed(other), other).toBeNull();
    });

    it("says nothing of a skill the copy does not keep", () => {
      listConflicts(conflict("CLAUDE.md"));
      put(join(store, "secret", "SKILL.md"), KEPT);
      expect(call("Skill", { skill: "unknown" })).toBeNull();
      expect(call("Skill", { skill: "plugin:review" })).toBeNull();
      expect(call("Skill", { skill: "../secret" })).toBeNull();
      expect(call("Skill", {})).toBeNull();
    });

    it.each([
      ["the global folder", [".claude"]],
      ["an account folder", [".claude-accounts", "work"]],
    ])("takes the CLAUDE.md of %s for the copy's one", (_, parts) => {
      listConflicts(conflict("CLAUDE.md"));
      exchanged({ "CLAUDE.md": {} });
      const own = put(join(home, ...parts, "CLAUDE.md"), KEPT);
      expect(read(own)).toContain("merge CLAUDE.md");
      expect(read(own)).toContain("merge CLAUDE.md");
      expect(write(own)).toBeNull();
      expect(saved()).toEqual([{ file: "CLAUDE.md", hash: hashOf(KEPT) }]);
      expect(read(own, "s-2")).toBeNull();
    });

    it("tells a session that an account folder's CLAUDE.md is not where to save, and not one of the global folder", () => {
      listConflicts(conflict("CLAUDE.md"));
      exchanged({ "CLAUDE.md": {} });
      const global = join(home, ".claude", "CLAUDE.md");
      expect(read(put(join(home, ".claude-accounts", "work", "CLAUDE.md"), KEPT))).toContain(global);
      expect(read(put(global, KEPT))).toBe("merge CLAUDE.md");
    });

    it("knows the session's own account folder, wherever it lies", () => {
      listConflicts(conflict("CLAUDE.md"));
      exchanged({ "CLAUDE.md": {} });
      env.configDir = join(root, "elsewhere");
      expect(read(put(join(env.configDir, "CLAUDE.md"), KEPT))).toContain("merge CLAUDE.md");
    });

    it("does not end the conflict by a save of a CLAUDE.md whose text is not the conflict's", () => {
      listConflicts(conflict("CLAUDE.md"));
      exchanged({ "CLAUDE.md": {} });
      write(put(join(home, ".claude-accounts", "work", "CLAUDE.md"), "Stale.\n"));
      expect(saved()).toEqual([]);
    });

    it("counts a shell command's save of the global CLAUDE.md", () => {
      listConflicts(conflict("CLAUDE.md"));
      exchanged({ "CLAUDE.md": {} });
      const own = put(join(home, ".claude", "CLAUDE.md"), KEPT);
      call("Bash", { command: `echo Newer > "${own.replace(/\\/g, "/")}"` });
      expect(saved()).toHaveLength(1);
    });

    it("leaves a machine's own CLAUDE.md alone while it is not exchanged with the copy", () => {
      listConflicts(conflict("CLAUDE.md"));
      exchanged({});
      expect(read(put(join(home, ".claude", "CLAUDE.md"), KEPT))).toBeNull();
    });
  });

  it("puts the notes into the context of Claude Code's tool call", async () => {
    listConflicts(conflict("tone.md"));
    const output = await new Promise((resolve) => {
      const child = spawn(process.execPath, [join(HOOKS, "memory-conflicts.mjs")], { env: { ...process.env, EVEN_KEEL_AGENT: "", TMPDIR: root, TEMP: root, TMP: root } });
      let stdout = "";
      child.stdout.on("data", (chunk) => (stdout += chunk));
      child.on("close", () => resolve(stdout));
      child.stdin.end(JSON.stringify(touch("tone.md", "s-spawn")));
    });
    expect(JSON.parse(output)).toEqual({ hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: "merge tone.md" } });
  });
});
