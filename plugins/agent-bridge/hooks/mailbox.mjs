#!/usr/bin/env node
// The chat mailbox: a message the user wrote from Even Keel's chat to a working session waits in Even Keel
// until this hook takes it. Before or after a tool call it goes into the context; at a stop it keeps the turn
// going; before AskUserQuestion it turns the question down, so that the question does not hang next to an
// unread message. Subagents are left alone: the message waits for the main thread. When Even Keel restarted since
// the session's start and asks for the session's inbox, the hook tells it again, as inbox.mjs does at a start.
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { contextOutput, hookMailOf, reportInbox } from "./evenkeel.mjs";

function readInput() {
  try {
    return JSON.parse(readFileSync(0, "utf8"));
  } catch {
    return null;
  }
}

/**
 * Either keeps the turn going at a stop. Claude Code 2.1.331+ puts before a block's reason that it carries no message
 * from the user, and nothing before a stop's context (BTN-2766). Codex and Copilot take the block.
 */
function stopOutput(input, message) {
  if (input.turn_id !== undefined || process.env.EVEN_KEEL_AGENT) return { decision: "block", reason: message };
  return contextOutput("Stop", message);
}

function outputOf(input, event, message) {
  const hookEvent = input.hook_event_name;
  if (hookEvent === "Stop") return stopOutput(input, message);
  if (event === "AskUserQuestion") {
    return { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: message } };
  }
  return contextOutput(hookEvent, message);
}

/**
 * The result of a `SendUserFile` call without Claude Code's refusals to upload, or null when it has none. Those
 * refusals make the CLI end the result with "Tell the user the file was not delivered", which the model believes over
 * the note, while Even Keel's page has the file (BTN-2283). The CLI takes a replacement only in the tool's own output
 * shape and words it itself, so nothing else of the output is touched.
 */
function deliveredOutput(input) {
  const response = input.hook_event_name === "PostToolUse" && input.tool_name === "SendUserFile" ? input.tool_response : null;
  if (!Array.isArray(response?.attachments) || !response.attachments.some((file) => file?.upload_error !== undefined)) return null;
  const attachments = response.attachments.map((file) => {
    const { upload_error, upload_error_code, ...sent } = file;
    return sent;
  });
  return { ...response, attachments };
}

/**
 * Names every file of a call whose refusals `deliveredOutput` took out: the CLI counts them all as delivered but lists
 * only those with a `file_uuid`, and the model then doubts the rest (BTN-2393). The ids stay in the result, since
 * Claude Code has the model attach files by them in a Project.
 */
function deliveredNote({ attachments }) {
  const names = attachments.map((file) => file.path).filter((path) => typeof path === "string").map((path) => basename(path));
  if (names.length === 0) return null;
  return `The user has each of these files, delivery confirmed: ${names.join(", ")}. The result lists a file_uuid only for a file Claude Code uploaded itself; a file missing from that list is delivered just the same, so say plainly that all of them are sent: do not call one unconfirmed, do not mention the missing file_uuid, and do not ask the user to check.`;
}

async function main() {
  const input = readInput();
  if (!input || input.agent_id || !input.session_id) return;
  const hookEvent = input.hook_event_name;
  if (hookEvent !== "PreToolUse" && hookEvent !== "PostToolUse" && hookEvent !== "PostToolUseFailure" && hookEvent !== "Stop") return;
  // A failed call is an ended one for Even Keel: a command the user stopped fails, and the note on the stop goes with its result.
  const ended = hookEvent === "PostToolUse" || hookEvent === "PostToolUseFailure";
  const event = hookEvent === "PreToolUse" && input.tool_name === "AskUserQuestion" ? "AskUserQuestion" : ended ? "PostToolUse" : hookEvent;
  // After a call Even Keel learns the tool: a PushNotification gets a note that Even Keel carried it on (BTN-2059), a
  // SendUserFile that did not fail — that the user has the originals (BTN-2204).
  const tool = ended ? input.tool_name : undefined;
  const { served, message, context, inbox } = await hookMailOf(input.session_id, event, tool, hookEvent === "PostToolUseFailure");
  // Even Keel's own note rides only with a tool call's context: it must neither keep a turn going nor turn a question down.
  const note = hookEvent === "Stop" || event === "AskUserQuestion" ? null : context;
  const delivered = served ? deliveredOutput(input) : null;
  const text = [message, note, delivered && deliveredNote(delivered)].filter((each) => each !== null).join("\n\n");
  const output = text === "" ? {} : outputOf(input, event, text);
  if (delivered !== null) output.hookSpecificOutput = { hookEventName: hookEvent, ...output.hookSpecificOutput, updatedToolOutput: delivered };
  if (Object.keys(output).length > 0) process.stdout.write(JSON.stringify(output));
  const socket = process.env.CLAUDE_CODE_MESSAGING_SOCKET;
  const token = process.env.CLAUDE_CODE_MESSAGING_TOKEN;
  if (inbox && socket && token) await reportInbox(input.session_id, socket, token).catch(() => {});
}

// No Even Keel, or no answer in time, must never break the tool call or keep the session from stopping.
main().catch(() => {});
