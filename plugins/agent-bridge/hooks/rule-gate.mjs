// The switches of Claude Code's rules files (BTN-2183): "Strict" refuses an edit of a file under a rule's masks, with
// the rule's text as the reason, while the session has not had it; "Shots" holds the merge, as a standard's does
// (standards.mjs). Claude Code loads a rule itself at a read of such a file and says so to the `InstructionsLoaded` hook,
// which leaves a mark here, so the text is not given twice. Even Keel names the rules as `{ place, file, on, strict,
// shots, except }`: `place` — `user` (the machine's own `rules/`) or `project` (`.claude/rules` of the session's folder).
// The text and the masks come from the file itself; a rule without masks is loaded with the session and has no gate.
// Codex and OpenCode load no rules, and Copilot only the repository's, after a `view` (BTN-2185): there the hooks bring
// the text themselves (`rulesOn`), of every rule on disk but those Even Keel names as turned off.
import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { masksCover, ruleBody, rulePaths, rulesIn } from "./rules.mjs";
import { callOf, markFile, mergeNote, placeOf } from "./standards.mjs";

/** The user's rules: the folder Even Keel names to an agent other than Claude Code, else the account folder's. */
function userRules() {
  if (process.env.EVEN_KEEL_RULES_DIR) return process.env.EVEN_KEEL_RULES_DIR;
  if (process.env.CLAUDE_CONFIG_DIR) return join(process.env.CLAUDE_CONFIG_DIR, "rules");
  const own = join(homedir(), ".claude", "rules");
  return existsSync(own) ? own : join(homedir(), ".claude-config", "rules");
}

const projectRules = (root) => join(root, ".claude", "rules");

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
 * the rule, `path` its file, `covers` its masks and `guards` the masks less the exceptions, for "Strict" and "Shots".
 * A rule gone, empty, turned off or without masks is left out.
 */
export function ruleStandards(root, rules, userDir = userRules()) {
  return (rules ?? []).flatMap((rule) => {
    if (rule.on === false) return [];
    const path = join(rule.place === "user" ? userDir : projectRules(root), rule.file);
    const raw = readText(path);
    const text = raw === null ? "" : ruleBody(raw);
    const masks = text === "" ? [] : rulePaths(raw);
    if (masks.length === 0) return [];
    const covers = (file) => masksCover(masks, file);
    const guards = (file) => covers(file) && !masksCover(rule.except ?? [], file);
    return [{ doc: `${rule.place === "user" ? "~/.claude/rules" : ".claude/rules"}/${rule.file}`, path, text, covers, guards, strict: rule.strict === true, shots: rule.shots === true }];
  });
}

/** `ruleStandards` of every rules file of the user and the project: one Even Keel does not name is on, with no switch. */
export function rulesOnDisk(root, named, userDir = userRules()) {
  const keyed = new Map((named ?? []).map((rule) => [`${rule.place}:${rule.file}`, rule]));
  const listed = (place, dir) => rulesIn(dir).map((file) => keyed.get(`${place}:${file}`) ?? { place, file });
  return ruleStandards(root, [...listed("user", userDir), ...listed("project", projectRules(root))], userDir);
}

/** The call's files by the working copy they lie in (`placeOf`): `[copy, files]`, the paths from the copy's root. */
function copiesOf(call, root) {
  const copies = new Map();
  for (const place of call.paths.map((path) => placeOf(root, path))) {
    if (place !== null) copies.set(place.root, [...(copies.get(place.root) ?? []), place.file]);
  }
  return [...copies];
}
const block = (rule, lead) => `${lead}${mergeNote(rule, rule.text)}\n\n<rule path="${rule.doc}">\n${rule.text}\n</rule>`;
const refused = (rule, file) =>
  block(rule, `Not yet: \`${file}\` falls under the rule \`${rule.doc}\`, which this session has not had. Read it below, plan the change by it, then make the edit again.`);
const given = (rule, file) =>
  block(rule, `\`${file}\` falls under the rule \`${rule.doc}\`. Follow it in any change of such files; it is below, so there is no need to read it again.`);

/** The reason to refuse the edit `tool` is about to make, or null; the rules it gives are marked as had. */
export const rulesAt = (tool, input, root, rules, marks, userDir) => rulesRefusal(callOf(tool, input), root, rules, marks, userDir);

/** A copy of a user's rule that Even Keel made (`src/copilot/rules.ts`): its path inside `rules/`. */
const COPY = /\/even-keel-rules\/[0-9a-f]+\/\.claude\/rules\/(.+)$/;
const OWN = ".claude/rules/";

/** Marks as had the rules files a read was of: a project's file, or the copy of a user's rule. */
export function rulesViewed(call, root, marks, userDir = userRules()) {
  for (const path of call.paths) {
    const copy = COPY.exec(path.replace(/\\/g, "/"))?.[1];
    const place = copy === undefined ? placeOf(root, path) : null;
    if (copy !== undefined) marks.add(join(userDir, copy));
    else if (place?.file.startsWith(OWN)) marks.add(join(place.root, place.file));
  }
}

/** `rulesAt` of a call already read: an edit made by a shell command is one too. */
export function rulesRefusal(call, root, rules, marks, userDir) {
  if (call?.kind !== "edit") return null;
  const parts = copiesOf(call, root).flatMap(([copy, files]) =>
    ruleStandards(copy, rules, userDir).flatMap((rule) => {
      const file = rule.strict ? files.find(rule.guards) : undefined;
      if (file === undefined || marks.has(rule.path)) return [];
      marks.add(rule.path);
      return [refused(rule, file)];
    }),
  );
  return parts.length === 0 ? null : parts.join("\n\n");
}

/**
 * What a call (`callOf`, `shellCall`) gets from the rules of an agent that does not load them: `{ give }` — the text for
 * the context, `{ deny }` — the reason to refuse an edit of a file a strict rule guards, with every rule due; null —
 * none is due. What is given is marked as had. `named` — the switches Even Keel gave.
 * `held` — only a refusal: OpenCode takes no text before a call, so the rest comes after it. `loads` — the CLI brings
 * the rule with this call itself, once a session: the text is given only of a rule a compaction dropped.
 */
export function rulesOn(call, root, named, marks, { held = false, loads = false, userDir } = {}) {
  const found = new Map();
  for (const [copy, files] of call === null ? [] : copiesOf(call, root)) {
    for (const rule of rulesOnDisk(copy, named, userDir)) {
      const file = files.find(rule.covers);
      if (file === undefined || marks.has(rule.path)) continue;
      const guarded = call.kind === "edit" && rule.strict ? files.find(rule.guards) : undefined;
      // A user's rule is one file for every copy.
      if (found.get(rule.path)?.guarded === undefined) found.set(rule.path, { rule, file, guarded });
    }
  }
  const due = [...found.values()];
  const deny = due.some(({ guarded }) => guarded !== undefined);
  if (due.length === 0 || (held && !deny)) return null;
  const told = loads ? due.filter(({ rule }) => marks.dropped(rule.path)) : due;
  for (const { rule } of due) marks.add(rule.path);
  if (told.length === 0) return null;
  const text = told.map(({ rule, file, guarded }) => (guarded === undefined ? given(rule, file) : refused(rule, guarded))).join("\n\n");
  return deny ? { deny: text } : { give: text };
}

/**
 * The rules files a session (or one of its subagents) has had, a line each in `dir`: several rules load at once, each
 * with a hook process of its own, so a mark is appended and never rewrites the others.
 */
export function rulesHad(dir, session, agent) {
  const file = markFile(dir, session, agent, "rules.txt");
  const marked = (line) => (readText(file) ?? "").split("\n").includes(line);
  return {
    has: (path) => marked(keyOf(path)),
    /** Had before a compaction (`dropRulesHad`). */
    dropped: (path) => marked(DROPPED + keyOf(path)),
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

const DROPPED = "dropped ";

/** The same for a CLI that does not load them again (Copilot): the rules count as not had, but stay known as dropped. */
export function dropRulesHad(dir, session) {
  const file = markFile(dir, session, undefined, "rules.txt");
  const lines = (readText(file) ?? "").split("\n").filter((line) => line !== "");
  if (lines.length === 0) return;
  writeFileSync(file, [...new Set(lines.map((line) => (line.startsWith(DROPPED) ? line : DROPPED + line)))].join("\n") + "\n");
}
