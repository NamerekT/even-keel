// ../opencode/huly.mjs for OpenCode 2, which loads a folder and calls `setup` of its default export.
import { calibrationContext } from "../hooks/calibration-context.mjs";
import { marksRefusal } from "../hooks/marks.mjs";
import { remindAfter } from "../hooks/opencode2.mjs";

const WRITES = /^plugin_huly_huly_(create|update|add)_/;

export default {
  id: "even-keel.huly",
  setup: (ctx) =>
    remindAfter(ctx, async ({ sessionID, tool, input }) => {
      if (!WRITES.test(tool)) return null;
      const reason = marksRefusal(input);
      if (reason !== null) throw new Error(reason);
      const context = await calibrationContext(sessionID, tool, input).catch(() => null);
      if (context?.refused === true) throw new Error(context.text);
      return context?.text ?? null;
    }),
};
