// A second full test run beside the session's first one in the same folder (BTN-2423): both share the processor, both
// take longer, and nobody needs the first any more. Whether a command is a full run and whether the first one is still
// alive is Even Keel's to say (`src/sessions/test-run-guard.ts`); here is only a coarse sieve, so that it is not asked
// about every command, and the words of the refusal.

const RUNNER = /\b(?:vitest|jest|mocha|pytest|py\.test|tox)\b/;
const MANAGER = /\b(?:npm|pnpm|yarn|bun|node|dotnet|cargo|go)\b/;
const SCRIPT = /\b(?:tests?|nextest|run|run-script|t)\b/;
// yarn and pnpm run a script by its bare name.
const BARE = /\b(?:yarn|pnpm)\s+[\w-]/;

/** A command that may hold a full test run; every one that does passes the sieve. */
export function mayRunTests(command) {
  const text = String(command ?? "");
  return RUNNER.test(text) || (MANAGER.test(text) && SCRIPT.test(text)) || BARE.test(text);
}

function startedAt(since) {
  const time = new Date(since);
  return Number.isNaN(time.getTime()) ? "" : ` since ${time.toTimeString().slice(0, 5)}`;
}

export function refusalOf({ id, since, others }) {
  return (
    `Even Keel: a full test run of this session is already going in this folder${startedAt(since)}, in the background command ${id}, so this command did not run: two at once only slow each other down. ` +
    `Wait for the notice that ${id} has ended and read its result. If the code changed since and that result is of no use, stop it with TaskStop (task_id "${id}") and run this command again.` +
    (others === true ? " Nothing of this command ran: its other steps can be run now without the full test run." : "")
  );
}

/** The refusal text for `command`, or null: no full test run in it, none under way, or Even Keel did not answer. */
export async function testRefusal(command, askRunning) {
  if (!mayRunTests(command)) return null;
  const running = await Promise.resolve()
    .then(askRunning)
    .catch(() => null);
  return typeof running?.id === "string" && running.id !== "" ? refusalOf(running) : null;
}
