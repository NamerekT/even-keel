#!/usr/bin/env node
// PreToolUse guard on a shell call: a session of a project whose git is off in Even Keel is refused any call of git,
// also one the agent's own deny rules miss (a compound command, a wrapper, another shell). Even Keel is asked only
// when the command calls git. The same hook refuses the force pushes and recursive deletes of the project's Protection
// (./protectban.mjs, BTN-2758) and a request to Even Keel's own address while its group `ownAddress` is on
// (./addressban.mjs, BTN-1127). Codex reads its files by the shell and may patch
// them there, so its rules files and standards come from here too (./gates.mjs, BTN-2185): no second process a call.
// A second full test run beside the session's first one is refused here as well (./testban.mjs, BTN-2423).
import { readFileSync } from "node:fs";
import { addressRefusal } from "./addressban.mjs";
import { guardsOf, runningTestsOf } from "./evenkeel.mjs";
import { shellAnswer } from "./gates.mjs";
import { gitRefusal } from "./gitban.mjs";
import { protectionRefusal } from "./protectban.mjs";
import { testRefusal } from "./testban.mjs";

function readInput() {
  try {
    return JSON.parse(readFileSync(0, "utf8"));
  } catch {
    return null;
  }
}

async function main() {
  const input = readInput();
  if (!input || !input.session_id) return;
  const command = typeof input.tool_input === "string" ? input.tool_input : input.tool_input?.command;
  const check = () => guardsOf(input.session_id);
  const text =
    (await gitRefusal(command, check)) ??
    (await protectionRefusal(command, check)) ??
    (await addressRefusal(command, check)) ??
    (await testRefusal(command, () => runningTestsOf(input.session_id, command, input.cwd)));
  // An explicit denial: Codex ignores exit code 2 alone for the nested shell calls of code mode.
  const denial = text === null ? null : { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: text } };
  const output = denial ?? (await shellAnswer(input, command, process.env.CLAUDE_PROJECT_DIR || input.cwd || "."));
  if (output !== null) process.stdout.write(JSON.stringify(output));
}

// Even Keel not answering leaves the call to the agent's own rules.
main().catch(() => {});
