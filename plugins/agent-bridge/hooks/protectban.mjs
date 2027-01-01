// Whether a shell command is a force push, a mirror or delete push or a recursive delete of a wide target, and what a
// session is told when the project's Protection group for it is on (BTN-2758). The agents' native deny rules compare
// the text of a command, so a quoted flag or `env git` goes past them; here its words are compared. The native rules
// stay beside it. A guardrail, not a sandbox: a script, `find -delete`, a pipeline's objects or a git alias is not
// looked into.
import { posix } from "node:path";
import { commandsOf, nameOf } from "./command-words.mjs";

/** The groups as the page labels them. */
const LABELS = {
  forcePush: "Force pushes",
  mirrorPush: "Mirror pushes",
  deleteRemote: "Deleting remote branches",
  deleteRoot: "Recursive removal from a root or drive",
  deleteHome: "Recursive removal from the home folder",
  deleteParent: "Recursive removal from parent folders",
};

const GIT_VALUED = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--config-env", "--attr-source"]);
const PUSH_VALUED = new Set(["--push-option", "--repo", "--receive-pack", "--exec"]);

/** git takes a long option by any start of its name that no other option shares. */
const shortened = (word, full, least) => word.startsWith(least) && full.startsWith(word);

function pushGroups(args) {
  let at = 0;
  while (at < args.length && args[at].startsWith("-")) at += GIT_VALUED.has(args[at]) ? 2 : 1;
  if (args[at] !== "push") return [];
  const found = [];
  let options = true;
  for (let i = at + 1; i < args.length; i += 1) {
    const word = args[i];
    if (options && word === "--") options = false;
    else if (options && word.startsWith("--")) {
      const name = word.split("=")[0];
      if (name === "--force" || shortened(name, "--force-with-lease", "--force-w")) found.push("forcePush");
      else if (shortened(name, "--mirror", "--m")) found.push("mirrorPush");
      else if (shortened(name, "--delete", "--de")) found.push("deleteRemote");
      if (PUSH_VALUED.has(word)) i += 1;
    } else if (options && word.length > 1 && word.startsWith("-")) {
      // `-o` takes the rest of its cluster, or the next word, as its value.
      const value = word.indexOf("o");
      const flags = value < 0 ? word.slice(1) : word.slice(1, value);
      if (flags.includes("f")) found.push("forcePush");
      if (flags.includes("d")) found.push("deleteRemote");
      if (value === word.length - 1) i += 1;
    } else if (word.length > 1 && word.startsWith("+")) found.push("forcePush");
    else if (word.length > 1 && word.startsWith(":")) found.push("deleteRemote");
  }
  return found;
}

const HOME_PATH = /^(~|\$home(?!\w)|\$\{home\}|\$\{?env:(userprofile|home|homedrive|homepath)(?!\w)|%(userprofile|homedrive|homepath)%)/i;

/** As wide as the native rules: any path from a root, a drive, the home or the parent folder. */
function targetGroup(word) {
  const path = word.replaceAll("\\", "/");
  if (HOME_PATH.test(path)) return "deleteHome";
  if (/^(\/|[A-Za-z]:)/.test(path)) return "deleteRoot";
  const plain = posix.normalize(path);
  return plain === ".." || plain.startsWith("../") ? "deleteParent" : null;
}

/** `rm` and `Remove-Item` with its aliases in PowerShell; the last four are cmd's commands too. */
const REMOVERS = new Set(["rm", "remove-item", "ri", "rd", "rmdir", "del", "erase"]);
const CMD_REMOVERS = new Set(["rd", "rmdir", "del", "erase"]);
const CMD_SWITCHES = /^(\/[sqfap](:[a-z-]*)?)+$/i;

// Recursion alone is enough, forced or not: PowerShell's `rm -r` deletes without asking, and OpenCode runs PowerShell
// under a tool it calls `bash`, so the two cannot be told apart.
function removeGroups(name, args) {
  let recursive = false;
  let options = true;
  const targets = [];
  for (const word of args) {
    if (options && word === "--") options = false;
    else if (options && word.startsWith("--")) recursive ||= shortened(word, "--recursive", "--r");
    else if (options && CMD_REMOVERS.has(name) && CMD_SWITCHES.test(word)) recursive ||= /\/s/i.test(word);
    else if (options && word.length > 1 && word.startsWith("-")) {
      const [, flag, value] = /^-([^:]*):?(.*)$/s.exec(word);
      // PowerShell takes any start of `-Recurse`; `-Force` has an `r` too, so rm's own cluster is told by its letters.
      if (flag && "recurse".startsWith(flag.toLowerCase())) recursive ||= !/^(\$false|0)$/i.test(value);
      else if (name === "rm" && /^[rRfiIdv]+$/.test(flag)) recursive ||= /r/i.test(flag);
      // `-Path:x` and `-LiteralPath:x`.
      else if (value) targets.push(value);
    } else targets.push(...word.split(",").filter(Boolean));
  }
  return recursive ? targets.map(targetGroup).filter((group) => group !== null) : [];
}

/** The groups `command` falls in. */
export function protectedGroups(command) {
  const found = commandsOf(command).flatMap(([program, ...args]) => {
    const name = nameOf(program);
    if (name === "git") return pushGroups(args);
    return REMOVERS.has(name) ? removeGroups(name, args) : [];
  });
  return [...new Set(found)];
}

const refusalOf = (groups) =>
  `Even Keel: the project's Protection refuses this command (${groups.map((group) => `"${LABELS[group]}"`).join(", ")}), so it did not run. ` +
  "Do not retry it in another spelling, through another shell or a script. " +
  "If the task needs it, say so in your answer: the user can turn the group off in the project's Protection.";

/**
 * The refusal text for `command`, or null: it falls in no group, its groups are off, or Even Keel did not answer.
 * `checkOf` asks Even Keel only for a command of some group; its `refuse` names the groups that are on.
 */
export async function protectionRefusal(command, checkOf) {
  const found = protectedGroups(command);
  if (found.length === 0) return null;
  const check = await Promise.resolve()
    .then(checkOf)
    .catch(() => null);
  const held = found.filter((group) => check?.refuse?.includes(group));
  return held.length === 0 ? null : refusalOf(held);
}
