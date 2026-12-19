import { describe, expect, it } from "vitest";
import { messageNoteOf } from "../../../src/sessions/transcript.js";
import { hasMark, isKeptCall, isMessageNote, KEPT, markOf, noteIn } from "./handoff.mjs";

describe("isMessageNote", () => {
  it("knows a note exactly where Even Keel reads one (BTN-2180)", () => {
    const body = "\n\nDone: the parser.";
    const texts = {
      [`# Handoff note${body}`]: true,
      [`status: handing over\n**Handoff note**${body}`]: true,
      [`Handing over.\n\n# Handoff note${body}`]: true,
      [`Handing over.\n\n\`\`\`\nnpm test\n\`\`\`\n## Handoff note — BTN-1${body}\n\nCHECKPOINT:`]: true,
      [`Handing over.\r\n***Handoff note:***\r\nDone.`]: true,
      [`${"x".repeat(1100)}\n# Handoff note${body}`]: false,
      [`The format:\n~~~\n# Handoff note${body}\n~~~`]: false,
      [`The format:\n> # Handoff note${body}`]: false,
      [`Changed:\n**Handoff note** is read after an intro.${body}`]: false,
      [`Changed:\n# Handoff note parsing${body}`]: false,
      "Handing over.\n# Handoff note\n": false,
      "# Handoff note\n\nCHECKPOINT:": false,
      "": false,
    };
    expect(Object.fromEntries(Object.keys(texts).map((text) => [text, isMessageNote(text)]))).toEqual(texts);
    expect(Object.fromEntries(Object.keys(texts).map((text) => [text, messageNoteOf(text) !== null]))).toEqual(texts);
    expect(isMessageNote(undefined)).toBe(false);
  });
});

describe("hasMark", () => {
  it("takes the mark on the last line, with or without markdown", () => {
    expect(hasMark("Done.\n\nCHECKPOINT: .temp/handoff.md\n")).toBe(true);
    expect(hasMark("Done.\n`CHECKPOINT: .temp/handoff.md`")).toBe(true);
    expect(hasMark("**CHECKPOINT:** `.temp/handoff.md`  ")).toBe(true);
  });

  it("rejects a mark that is not the last line, and an empty message", () => {
    expect(hasMark("CHECKPOINT: .temp/handoff.md\nDetails are in the note.")).toBe(false);
    expect(hasMark("")).toBe(false);
    expect(hasMark(undefined)).toBe(false);
  });

  it("takes the bare line of a note kept with Even Keel (BTN-1046)", () => {
    expect(hasMark("Kept.\n\nCHECKPOINT:")).toBe(true);
    expect(hasMark("**CHECKPOINT:**")).toBe(true);
    expect(hasMark("CHECKPOINT:\nmore")).toBe(false);
  });
});

describe("the kept note (BTN-1046)", () => {
  it("is named by the tool, keeps its bare line and is recognized under an agent's tool names", () => {
    expect(noteIn(KEPT)).toBe("handoff_write");
    expect(markOf(KEPT)).toBe("CHECKPOINT:");
    expect(markOf(".temp/handoff.md")).toBe("CHECKPOINT: .temp/handoff.md");
    for (const name of ["handoff_write", "tasks_handoff_write", "mcp__plugin_tasks_tasks__handoff_write", "tasks.handoff_write"]) {
      expect(isKeptCall(name)).toBe(true);
    }
    expect(isKeptCall("handoff_write_old")).toBe(false);
    expect(isKeptCall(undefined)).toBe(false);
  });
});
