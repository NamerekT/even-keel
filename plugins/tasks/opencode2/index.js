// ../opencode/tasks.mjs for OpenCode 2, which loads a folder and calls `setup` of its default export.
import { calibrationContext } from "../hooks/calibration-context.mjs";
import { remindAfter } from "../hooks/opencode2.mjs";

const WRITES = /^plugin_tasks_tasks_(tasks_create|task_update)$/;

export default {
  id: "even-keel.tasks",
  setup: (ctx) =>
    remindAfter(ctx, async ({ sessionID, tool, input }, directory) => {
      if (!WRITES.test(tool)) return null;
      const context = await calibrationContext(sessionID, tool, input, directory).catch(() => null);
      if (context?.refused === true) throw new Error(context.text);
      return context?.text ?? null;
    }),
};
