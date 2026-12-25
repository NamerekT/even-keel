// When the agent-bridge hook nudges and what it says: the thresholds from the environment, what Even Keel
// answered about the session, and the marks a context size and the tokens spent fall on.
import { NOTE_HEAD } from "./handoff.mjs";

const DEFAULTS = {
  first: 200_000,
  step: 50_000,
  late: 250_000,
  lateStep: 25_000,
  hard: 300_000,
  maxHandoffs: 3,
  spentStep: 2_000_000,
};
const VARIABLES = {
  spentStep: "CHECKPOINT_SPENT_STEP_TOKENS",
  first: "CHECKPOINT_FIRST_TOKENS",
  step: "CHECKPOINT_STEP_TOKENS",
  late: "CHECKPOINT_LATE_TOKENS",
  lateStep: "CHECKPOINT_LATE_STEP_TOKENS",
  hard: "CHECKPOINT_HARD_TOKENS",
  maxHandoffs: "CHECKPOINT_MAX_HANDOFFS",
};

const positive = (value) => (Number.isFinite(value) && value > 0 ? value : null);

/**
 * `answer` is what Even Keel said about the session, or null: outside a chain, or with no Even Keel at all.
 * Its `late` and `hard` are what the session's context window allows: they only bring the thresholds down.
 * A task that has had its handoffs is held: nothing below the hard threshold, since every further handoff
 * costs a recovery that the shorter context no longer pays back. A `source` of `off` — the project turned
 * handoffs by context off and leaves the context to the agent's own compaction: no nudge at any size.
 * `spentLimit` is the tokens read in all the session is asked at, from a context of `spentFloor` on; null — it is asked
 * by its context alone: a pinned threshold, or an Even Keel or a machine that does not count the tokens.
 */
export function planOf(env, answer) {
  const plan = { ...DEFAULTS };
  for (const [key, name] of Object.entries(VARIABLES)) plan[key] = positive(Number(env[name])) ?? plan[key];
  if (answer && answer.source !== "default") plan.first = positive(answer.first) ?? plan.first;
  for (const key of ["late", "hard"]) plan[key] = Math.min(plan[key], positive(answer?.[key]) ?? plan[key]);
  plan.handoffs = positive(answer?.handoffs) ?? 0;
  plan.held = plan.handoffs >= plan.maxHandoffs;
  if (plan.held) plan.first = Math.max(plan.first, plan.hard);
  plan.off = answer?.source === "off";
  plan.spentLimit = positive(answer?.spentLimit);
  plan.spentFloor = positive(answer?.spentFloor) ?? 0;
  return plan;
}

/** The mark of the tokens a session has read in all, 0 when they ask for nothing. */
export function spentMarkOf(spent, context, plan) {
  if (plan.off || plan.held || plan.spentLimit === null || positive(spent) === null) return 0;
  if (context < plan.spentFloor || spent < plan.spentLimit) return 0;
  return plan.spentLimit + Math.floor((spent - plan.spentLimit) / plan.spentStep) * plan.spentStep;
}

export function markOf(context, plan) {
  if (plan.off || context < plan.first) return 0;
  if (context >= plan.late) return plan.late + Math.floor((context - plan.late) / plan.lateStep) * plan.lateStep;
  const mark = plan.first + Math.floor((context - plan.first) / plan.step) * plan.step;
  return mark > plan.first && plan.late - mark < plan.lateStep ? mark - plan.step : mark;
}

const WHAT =
  "what is done, what is left, the current hypotheses, what was already tried and ruled out, the files " +
  "and symbols that matter, the exact next command";

/**
 * The note is the turn's last message (BTN-2124): a tool call for it and a report after it would cost one more request
 * that re-reads the whole context. The note file and `handoff_write` still work, but are not asked for.
 */
const HOW =
  "leave the working tree as it is (no commit needed) and end your turn with the handoff note as your last " +
  `message: its first line \`${NOTE_HEAD}\`, then ${WHAT}, and its last line \`CHECKPOINT:\` alone. Call no tool ` +
  "for it and write no report besides it: Even Keel gives that message whole to a fresh session, which picks the " +
  "work up at a fraction of the cost.";

/** `last` is the mark of the previous nudge, 0 when there was none; `spent` — the tokens read in all, null when not known. */
export function nudge(context, last, plan, spent = null) {
  const total = positive(spent) === null ? "" : `: ~${(spent / 1_000_000).toFixed(1)}M tokens read in this session so far`;
  const size = `Context is now ~${Math.round(context / 1000)}k tokens, and every further turn re-reads all of it${total}. `;
  if (last > 0) {
    return (
      size +
      "You were already asked for a checkpoint and carried on. Make it now, or, if the change you " +
      `are in the middle of does not build yet, as soon as it builds: ${HOW} ` +
      "That the next step needs what is loaded right now is not a reason to carry on: put what it " +
      "needs into the note. Carry on only if all that is left is the merge and the final report."
    );
  }
  if (plan.held) {
    return (
      size +
      `This task has already been handed over ${plan.handoffs} times, and every handoff costs the next ` +
      "session its recovery, so you were not asked for a checkpoint earlier. At this size it pays off " +
      `again: make one now, or, if the change you are in the middle of does not build yet, as soon as it builds: ${HOW} ` +
      "Carry on only if all that is left is the merge and the final report."
    );
  }
  return (
    size +
    "If the code for the current step is written and what comes next is a loop of checks " +
    "(repeated test runs, trace-and-fix debugging, engine checks, screenshots) or the wrap-up " +
    `(docs, review, merge), make a checkpoint before it: ${HOW} ` +
    "If you are in the middle of a change that does not build yet, or the next step needs " +
    "what is loaded right now, carry on and checkpoint at the next stable point instead."
  );
}
