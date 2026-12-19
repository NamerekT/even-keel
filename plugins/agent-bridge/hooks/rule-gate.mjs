// The switches of Claude Code's rules files (BTN-2183): "Strict" refuses an edit of a file under a rule's masks, with
// the rule's text as the reason, while the session has not had it; "Shots" holds the merge, as a standard's does
// (standards.mjs). Claude Code loads a rule itself at a read of such a file and says so to the `InstructionsLoaded` hook,
// which leaves a mark here, so the text is not given twice. Even Keel names the rules as `{ place, file, strict, shots,
// except }`: `place` — `user` (the account folder's `rules/`) or `project` (`.claude/rules` of the session's folder).
// The text and the masks come from the file itself; a rule without masks is loaded with the session and has no gate.
import { appendFileSync, mkdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { masksCover, ruleBody, rulePaths } from "./rules.mjs";
import { callOf, inRoot, markFile, mergeNote } from "./standards.mjs";

const accountDir = () => process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude");

function readText(file) {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return null;
  }
}

/** One spelling of a file: the CLI may name it through the account folder's link or by its real path. */
function keyOf(file) {
  let path = file;
  try {
    path = realpathSync.native(file);
  } catch {
    // A file gone since keeps the path it was named by.
  }
  const posix = path.replace(/\\/g, "/");
  return process.platform === "win32" ? posix.toLowerCase() : posix;
}

/**
 * The rules on disk as the checks take them: a standard of `standardsRefusal`, whose `doc` is the name a message gives
 * the rule, `path` its file and `guards` its masks less the exceptions. A rule gone, empty or without masks is left out.
 */
export function ruleStandards(root, rules, home = accountDir()) {
  return (rules ?? []).flatMap((rule) => {
    const path = rule.place === "user" ? join(home, "rules", rule.file) : join(root, ".claude", "rules", rule.file);
    const raw = readText(path);
    const text = raw === null ? "" : ruleBody(raw);
    const masks = text === "" ? [] : rulePaths(raw);
    if (masks.length === 0) return [];
    const guards = (file) => masksCover(masks, file) && !masksCover(rule.except ?? [], file);
    return [{ doc: `${rule.place === "user" ? "~/.claude/rules" : ".claude/rules"}/${rule.file}`, path, text, guards, strict: rule.strict === true, shots: rule.shots === true }];
  });
}

/** The reason to refuse the edit `tool` is about to make, or null; the rules it gives are marked as had. */
export function rulesAt(tool, input, root, rules, marks, home) {
  const call = callOf(tool, input);
  if (call?.kind !== "edit") return null;
  const files = call.paths.map((path) => inRoot(root, path)).filter((file) => file !== null);
  if (files.length === 0) return null;
  const parts = ruleStandards(root, rules, home).flatMap((rule) => {
    const file = rule.strict ? files.find(rule.guards) : undefined;
    if (file === undefined || marks.has(rule.path)) return [];
    marks.add(rule.path);
    const lead = `Not yet: \`${file}\` falls under the rule \`${rule.doc}\`, which this session has not had. Read it below, plan the change by it, then make the edit again.`;
    return [`${lead}${mergeNote(rule)}\n\n<rule path="${rule.doc}">\n${rule.text}\n</rule>`];
  });
  return parts.length === 0 ? null : parts.join("\n\n");
}

/**
 * The rules files a session (or one of its subagents) has had, a line each in `dir`: several rules load at once, each
 * with a hook process of its own, so a mark is appended and never rewrites the others.
 */
export function rulesHad(dir, session, agent) {
  const file = markFile(dir, session, agent, "rules.txt");
  return {
    has: (path) => (readText(file) ?? "").split("\n").includes(keyOf(path)),
    add: (path) => {
      mkdirSync(dir, { recursive: true });
      appendFileSync(file, `${keyOf(path)}\n`);
    },
  };
}

/** A compaction drops the rules from the context: the CLI loads them again at the next read. */
export function clearRulesHad(dir, session) {
  rmSync(markFile(dir, session, undefined, "rules.txt"), { force: true });
}
