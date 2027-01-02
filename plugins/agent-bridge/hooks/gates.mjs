// What a hook command answers to a tool call from the project's standards (standards.mjs) and the rules files
// (rule-gate.mjs), by the session's agent: Claude Code loads the rules itself and is only held to the strict ones;
// Copilot loads the repository's after a `view`, so a view only marks them as had, and the user's come from Even
// Keel's folder the same way (src/copilot/rules.ts), but once a session: after a compaction the text comes from here.
// Codex loads none, and its reads are shell calls.
import { contextOutput, gatesOf, STATE_DIR } from "./evenkeel.mjs";
import { rulesHad, rulesOn, rulesRefusal, rulesViewed } from "./rule-gate.mjs";
import { writtenFiles } from "./shell-writes.mjs";
import { callOf, due, givenStore, shellCall, standardsOn } from "./standards.mjs";

/** The agent Even Keel marked the session with; none — Claude Code, or a session started by hand. */
const agentOf = () => process.env.EVEN_KEEL_AGENT;

const denial = (reason) => ({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason } });

async function answer(input, root, moment, call) {
  const gates = await gatesOf(input.session_id);
  if (gates === null) return null;
  const standard = standardsOn(moment, call, root, gates.standards, givenStore(STATE_DIR, input.session_id, input.agent_id));
  const marks = rulesHad(STATE_DIR, input.session_id, input.agent_id);
  const agent = agentOf();
  // Copilot is told to `view` a rule's file; one it viewed whole is not to come again (BTN-2855).
  if (agent === "copilot" && call.kind === "read" && input.tool_input?.view_range === undefined) rulesViewed(call, root, marks);
  const deny = agent === undefined ? rulesRefusal(call, root, gates.rules, marks) : null;
  const rule = agent === undefined ? null : rulesOn(call, root, gates.rules, marks, { loads: agent === "copilot" && call.kind === "read" });
  const texts = [standard?.deny, standard?.give, deny, rule?.deny, rule?.give].filter((text) => typeof text === "string").join("\n\n");
  if (texts === "") return null;
  return typeof (standard?.deny ?? deny ?? rule?.deny) === "string" ? denial(texts) : contextOutput(moment === "after" ? "PostToolUse" : "PreToolUse", texts);
}

/** The answer to a read (`PostToolUse`) or an edit (`PreToolUse`), or null. */
export async function toolAnswer(input, root) {
  const moment = input.hook_event_name === "PostToolUse" ? "after" : "before";
  const call = callOf(input.tool_name, input.tool_input);
  return due(moment, call) ? answer(input, root, moment, call) : null;
}

/**
 * The answer to a shell call before it runs. Codex reads its files and may patch them through the shell; of Claude Code
 * only what the command plainly writes is held, as an edit; of another agent null.
 */
export async function shellAnswer(input, command, root) {
  const agent = agentOf();
  const cwd = input.cwd || root;
  if (agent === "codex") {
    const call = shellCall(command, cwd);
    return call === null ? null : answer(input, root, "before", call);
  }
  if (agent !== undefined) return null;
  const paths = writtenFiles(command, cwd);
  return paths.length === 0 ? null : answer(input, root, "before", { kind: "edit", paths });
}
