// What the hooks ask Even Keel about a session, shared by the hook commands of Claude Code, Codex and Copilot and by
// OpenCode's plugin (../opencode/agent-bridge.mjs): the checkpoint nudge due now, the chat's waiting messages, the
// check before a merge, the project's standards and whether the turn wrote the handoff note at its end.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { noteIn } from "./handoff.mjs";
import { markOf, nudge, planOf, spentMarkOf } from "./nudges.mjs";

export const STATE_DIR = join(tmpdir(), "claude-context-checkpoint");

const base = () => (process.env.EVEN_KEEL_URL || "http://127.0.0.1:4747").replace(/\/+$/, "");

/**
 * A hook's output that puts `text` into the model's context. Copilot drops `hookSpecificOutput.additionalContext` on
 * PostToolUse and takes a top-level `additionalContext` on every event; Even Keel marks its sessions with
 * EVEN_KEEL_AGENT. Claude Code and Codex get the shape of their own docs.
 */
export function contextOutput(hookEvent, text, env = process.env) {
  if (env.EVEN_KEEL_AGENT === "copilot") return { additionalContext: text };
  return { hookSpecificOutput: { hookEventName: hookEvent, additionalContext: text } };
}

/** The marks of the session's last nudge: of its context and of the tokens it has spent. */
function loadMarks(sessionId) {
  try {
    const { mark = 0, spent = 0 } = JSON.parse(readFileSync(join(STATE_DIR, `${sessionId}.json`), "utf8"));
    return { mark, spent };
  } catch {
    return { mark: 0, spent: 0 };
  }
}

function saveMarks(sessionId, marks) {
  mkdirSync(STATE_DIR, { recursive: true });
  writeFileSync(join(STATE_DIR, `${sessionId}.json`), JSON.stringify(marks));
}

/** Even Keel's checkpoint answer for the session; null — Even Keel did not start it (404) or is not there. */
async function checkpointAnswer(sessionId) {
  const url = `${base()}/api/sessions/${encodeURIComponent(sessionId)}/checkpoint`;
  const response = await fetch(url, { signal: AbortSignal.timeout(2000) });
  return response.ok ? response.json() : null;
}

/** null — Even Keel did not start this session, or does not know its context yet. */
async function askCheckpoint(sessionId) {
  const answer = await checkpointAnswer(sessionId);
  return typeof answer?.context === "number" ? answer : null;
}

/** Whether Even Keel started the session: only its chain hands a task over by the CHECKPOINT line. */
export async function chainSession(sessionId) {
  return (await checkpointAnswer(sessionId)) !== null;
}

/**
 * The nudge due after this tool call, or null: none is due, or Even Keel did not start the session. The marks of the
 * last nudge are kept per session in `claude-context-checkpoint/` under the system temp folder.
 */
export async function checkpointNote(sessionId, env = process.env) {
  const answer = await askCheckpoint(sessionId);
  if (answer === null) return null;
  const plan = planOf(env, answer);
  const now = { mark: markOf(answer.context, plan), spent: spentMarkOf(answer.spent, answer.context, plan) };
  const last = loadMarks(sessionId);
  if (now.mark !== last.mark || now.spent !== last.spent) saveMarks(sessionId, now);
  if (now.mark <= last.mark && now.spent <= last.spent) return null;
  return nudge(answer.context, Math.max(last.mark, last.spent), plan, answer.spent);
}

/**
 * The user's decision on a tool call the session waits to have approved: `{ behavior: "allow" }` or
 * `{ behavior: "deny", message }`; undefined — not yet; null — Even Keel did not start the session, or the dialog
 * the hook started at `since` (ms) was answered elsewhere.
 */
export async function decisionOf(sessionId, tool, input, since) {
  const response = await fetch(`${base()}/api/sessions/${encodeURIComponent(sessionId)}/permission`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ tool, input, since }),
    signal: AbortSignal.timeout(2000),
  });
  if (response.status === 404) return null;
  if (!response.ok) return undefined;
  return (await response.json())?.decision ?? undefined;
}

/**
 * The project's check before the session merges its task branch, its standards (../hooks/standards.mjs) and the
 * project's main branch (`main` when Even Keel does not name one). No commands — Even Keel did not start this session,
 * the project has none, or a CI will judge main. `git: false` — the project's git is off (./gitban.mjs);
 * `ownAddress` — its Protection refuses requests to Even Keel's own address (./addressban.mjs); `outsider` — the task
 * came from an outsider's issue, and its merge asks `outsiderHeld` first (BTN-1207).
 */
export async function checkOf(sessionId) {
  const response = await fetch(`${base()}/api/sessions/${encodeURIComponent(sessionId)}/check`, { signal: AbortSignal.timeout(2000) });
  if (!response.ok) return { commands: [], standards: [], rules: [], main: "main", git: true, ownAddress: false, outsider: false };
  const body = await response.json();
  const commands = Array.isArray(body?.commands) ? body.commands.filter((command) => typeof command === "string" && command.trim() !== "") : [];
  return {
    commands,
    standards: standardsIn(body),
    rules: rulesNamed(body),
    main: typeof body?.branch === "string" && body.branch !== "" ? body.branch : "main",
    git: body?.git !== false,
    ownAddress: body?.ownAddress === true,
    outsider: body?.outsider === true,
  };
}

/**
 * Of an outsider's task branch's changed `files`, those Even Keel holds for a person, the chain paused on them
 * (BTN-1207); `null` — Even Keel gave no answer.
 */
export async function outsiderHeld(sessionId, files) {
  const response = await fetch(`${base()}/api/sessions/${encodeURIComponent(sessionId)}/outsider`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ files }),
    signal: AbortSignal.timeout(2000),
  });
  if (!response.ok) return null;
  const body = await response.json();
  return Array.isArray(body?.held) ? body.held.filter((file) => typeof file === "string") : null;
}

/** Tells Even Keel the project's check before the merge passed on `tree` (EKR-103); a failure is the caller's to swallow. */
export async function reportCheck(sessionId, tree, commands) {
  await fetch(`${base()}/api/sessions/${encodeURIComponent(sessionId)}/check`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ tree, commands }),
    signal: AbortSignal.timeout(2000),
  });
}

function standardsIn(body) {
  if (!Array.isArray(body?.standards)) return [];
  return body.standards.filter((standard) => typeof standard?.doc === "string" && standard.doc !== "" && Array.isArray(standard.files));
}

/**
 * The rules files with switches (./rule-gate.mjs): of a Claude session those the hooks hold, of another agent's every
 * one switched, with `on: false` for one turned off. An older Even Keel names none of the latter.
 */
function rulesNamed(body) {
  if (!Array.isArray(body?.rules)) return [];
  return body.rules.filter((rule) => typeof rule?.file === "string" && rule.file !== "" && (rule.place === "user" || rule.place === "project"));
}

/** The project's standards and the switches of its rules files; null — Even Keel did not start this session. */
export async function gatesOf(sessionId) {
  const response = await fetch(`${base()}/api/sessions/${encodeURIComponent(sessionId)}/standards`, { signal: AbortSignal.timeout(2000) });
  if (!response.ok) return null;
  const body = await response.json();
  return { standards: standardsIn(body), rules: rulesNamed(body) };
}

/**
 * The project's git switch and Protection's `ownAddress` (./gitban.mjs, ./addressban.mjs) as `checkOf` has them, and
 * `refuse` — the push and delete groups of Protection that are on (./protectban.mjs); a session `/check` does not know
 * asks `/standards`, which answers a project chat too (BTN-2202). An older Even Keel's `/standards` names none of
 * them, so `/check` goes first.
 */
export async function guardsOf(sessionId) {
  const answer = async (route) => {
    const response = await fetch(`${base()}/api/sessions/${encodeURIComponent(sessionId)}/${route}`, { signal: AbortSignal.timeout(2000) });
    return response.ok ? await response.json() : null;
  };
  const body = (await answer("check")) ?? (await answer("standards"));
  return { git: body?.git !== false, ownAddress: body?.ownAddress === true, refuse: Array.isArray(body?.refuse) ? body.refuse : [] };
}

/**
 * The full test run the session already has in the background, `{ id, since, others }`, when `command` in the folder
 * `cwd` would begin the same one; null — none, or not known for sure. The wait covers the machine's list of processes
 * (up to 2 s on Windows) and leaves the hook's 10 s time for its other questions.
 */
export async function runningTestsOf(sessionId, command, cwd) {
  if (typeof cwd !== "string" || cwd === "") return null;
  const response = await fetch(`${base()}/api/sessions/${encodeURIComponent(sessionId)}/tests`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ command, cwd }),
    signal: AbortSignal.timeout(5000),
  });
  return response.ok ? ((await response.json())?.running ?? null) : null;
}

/**
 * The note the session's turn wrote among its last tool calls, as `.temp/handoff….md`, or null: none, or no Even Keel.
 * Even Keel reads the transcript of any agent; one before BTN-964 names no path, and its note is the shared one.
 */
export async function noteAtEnd(sessionId) {
  const response = await fetch(`${base()}/api/sessions/${encodeURIComponent(sessionId)}/note`, { signal: AbortSignal.timeout(5000) });
  if (!response.ok) return null;
  const answer = await response.json();
  return answer?.note === true ? noteIn(answer.path) : null;
}

/**
 * What Even Keel has for the session on `event`: `message` — the text of what waited in the chat, now delivered;
 * `context` — a note of Even Keel's own for the context at a tool call (the request for the README badge's status
 * line, the note after a `PushNotification` or a `SendUserFile` call named by `tool`, `failed` when it
 * ended with an error). Each null when there is none, both when Even Keel
 * did not start the session, which is `served: false`. `inbox` — Even Keel knows no inbox for the session (it restarted since the session's
 * start) and asks for it again.
 */
export async function hookMailOf(sessionId, event, tool, failed = false) {
  const response = await fetch(`${base()}/api/sessions/${encodeURIComponent(sessionId)}/mail`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ event, ...(typeof tool === "string" && { tool, ...(failed && { failed }) }) }),
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) return { served: false, message: null, context: null, inbox: false };
  const body = await response.json();
  const text = (value) => (typeof value === "string" && value !== "" ? value : null);
  return { served: true, message: text(body?.message), context: text(body?.context), inbox: body?.inbox === true };
}

/**
 * Tells Even Keel the session's inbox socket and its token, so the chat's messages go straight into the session
 * instead of waiting for a tool call or a stop and a resume. Even Keel keeps them in memory only.
 */
export async function reportInbox(sessionId, socket, token) {
  await fetch(`${base()}/api/sessions/${encodeURIComponent(sessionId)}/inbox`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ socket, token }),
    signal: AbortSignal.timeout(2000),
  });
}

/** The text of what waited for the session, now delivered on `event`, or null: nothing waits, or Even Keel did not start it. */
export async function mailOf(sessionId, event) {
  return (await hookMailOf(sessionId, event)).message;
}
