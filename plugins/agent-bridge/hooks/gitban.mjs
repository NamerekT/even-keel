// Whether a shell command calls git, and what a session of a project whose git is off is told when it does.
// The agents' native deny rules match the start of a command; this finds git in any part of a compound command,
// behind a wrapper (`env`, `sudo`) and in the command line given to another shell (`bash -c "git …"`).
import { commandsOf, nameOf } from "./command-words.mjs";

/**
 * git in the place of a command anywhere in `command`: with any arguments and global options, as `git.exe` or by a
 * path. A command that only names git (`grep git`, `cat .git/config`, `echo "git status"`) is not a call.
 */
export function callsGit(command) {
  const text = String(command ?? "");
  return /git/i.test(text) && commandsOf(text).some(([program]) => nameOf(program) === "git");
}

export const REFUSAL =
  "Even Keel: git is turned off for this project, so this call did not run. " +
  "The project's folder is not a repository of its own: do the task without git, and do not retry it through another shell or a script.";

/**
 * The refusal text for `command` in a session of a project whose git is off, or null: no git in it, the project has
 * git, or Even Keel did not answer. `checkOf` asks Even Keel only for a command that calls git.
 */
export async function gitRefusal(command, checkOf) {
  if (!callsGit(command)) return null;
  const check = await Promise.resolve()
    .then(checkOf)
    .catch(() => null);
  return check?.git === false ? REFUSAL : null;
}
