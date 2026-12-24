// The files a task branch brings into main, for the checks before its merge.
import { execFile } from "node:child_process";

const OUTPUT_BYTES = 64 * 1024 * 1024;

function records(cwd, args) {
  return new Promise((resolve) => {
    execFile("git", ["--no-optional-locks", ...args], { cwd, encoding: "utf8", windowsHide: true, maxBuffer: OUTPUT_BYTES }, (error, stdout) =>
      resolve(error ? null : stdout.split("\0").filter((record) => record !== "")),
    );
  });
}

/**
 * The files the branch at `root` changed against `main`, or null when git cannot tell; a moved file counts under both
 * its names. `pending` adds what is not committed yet, staged, changed or new: a hook runs before its command, and
 * `git commit … && git merge …` commits them after the look (EKR-256).
 */
export async function changedFiles(root, main, pending) {
  const [committed, status] = await Promise.all([
    records(root, ["diff", "--name-only", "--no-renames", "-z", `${main}...HEAD`]),
    pending ? records(root, ["status", "--porcelain", "--no-renames", "--untracked-files=all", "-z"]) : [],
  ]);
  if (committed === null || status === null) return null;
  // A record of `status` is two letters of state, a space and the path.
  return [...new Set([...committed, ...status.map((record) => record.slice(3))])];
}
