#!/usr/bin/env node
// PreToolUse on SendUserFile: Even Keel's page gives the user the original of a file a session sends, up to 1 GB
// whatever its type. A larger one is refused before the call, so the session does not take it for sent. The file is
// looked at here, on the session's machine; Even Keel is asked only about a call over the limit, and a session it does
// not serve is left alone.
import { readFileSync, statSync } from "node:fs";
import { basename, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { gatesOf } from "./evenkeel.mjs";

/** The same as `SHARE_LIMIT` of `src/sessions/share.ts` (a test compares them). */
export const SHARE_LIMIT = 1024 ** 3;

function sizeOf(path) {
  try {
    const info = statSync(path);
    return info.isFile() ? info.size : 0;
  } catch {
    return 0;
  }
}

/** Of a file over the limit: one just over it must not read as "1.00 GB". */
const gigabytes = (bytes) => Math.max(1.01, bytes / SHARE_LIMIT).toFixed(2);

/** The refusal of a call with files over the limit, or null. */
export function shareRefusal(input) {
  const files = input?.tool_name === "SendUserFile" ? input.tool_input?.files : undefined;
  if (!Array.isArray(files)) return null;
  const over = files
    .filter((file) => typeof file === "string" && file !== "")
    .map((file) => ({ file, size: sizeOf(resolve(input.cwd || process.cwd(), file)) }))
    .filter(({ size }) => size > SHARE_LIMIT);
  if (over.length === 0) return null;
  const [it, lies] = over.length === 1 ? ["it", "the file lies"] : ["them", "the files lie"];
  const named = over.map(({ file, size }) => `${basename(file)} (${gigabytes(size)} GB)`).join(", ");
  return (
    `Even Keel gives the user a file up to 1 GB, and this call has ${named}, so nothing of the call was sent. ` +
    `Do not send ${it} again: tell the user where ${lies}. Other files of the call can go without ${it}.`
  );
}

async function main() {
  const input = JSON.parse(readFileSync(0, "utf8"));
  const refusal = shareRefusal(input);
  if (refusal === null || (await gatesOf(input.session_id)) === null) return;
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: refusal } }));
}

// No Even Keel, or no answer in time, must never break the tool call.
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main().catch(() => {});
