import { describe, expect, it } from "vitest";
import { markOf, nudge, planOf } from "./nudges.mjs";

const marksOf = (plan, sizes) => sizes.map((size) => markOf(size, plan));

describe("planOf", () => {
  it("starts at 200k on its own, with the later nudges where they were", () => {
    expect(planOf({}, null)).toEqual({
      first: 200_000,
      step: 50_000,
      late: 250_000,
      lateStep: 25_000,
      hard: 300_000,
      maxHandoffs: 3,
      handoffs: 0,
      held: false,
      off: false,
      note: ".temp/handoff.md",
    });
  });

  it("is off when Even Keel says handoffs by context are off", () => {
    expect(planOf({}, { first: 187_000, source: "off", handoffs: 0 })).toMatchObject({ off: true });
    expect(planOf({ CHECKPOINT_FIRST_TOKENS: "120000" }, { first: 187_000, source: "calibrated", handoffs: 0 }).off).toBe(false);
  });

  it("takes thresholds from the environment and ignores what is not a positive number", () => {
    const env = { CHECKPOINT_FIRST_TOKENS: "120000", CHECKPOINT_STEP_TOKENS: "x", CHECKPOINT_HARD_TOKENS: "-1", CHECKPOINT_MAX_HANDOFFS: "5" };
    expect(planOf(env, null)).toMatchObject({ first: 120_000, step: 50_000, hard: 300_000, maxHandoffs: 5 });
  });

  it("takes a calibrated or pinned threshold from Even Keel over the environment", () => {
    const env = { CHECKPOINT_FIRST_TOKENS: "120000" };
    expect(planOf(env, { first: 187_000, source: "calibrated", handoffs: 1 })).toMatchObject({ first: 187_000, handoffs: 1, held: false });
    expect(planOf(env, { first: 160_000, source: "config", handoffs: 0 }).first).toBe(160_000);
  });

  it("keeps its own threshold when Even Keel has only the default", () => {
    expect(planOf({ CHECKPOINT_FIRST_TOKENS: "120000" }, { first: 200_000, source: "default", handoffs: 0 }).first).toBe(120_000);
    expect(planOf({}, { first: "many", source: "calibrated", handoffs: 0 }).first).toBe(200_000);
  });

  it("holds the nudges until the hard threshold once the task has had its handoffs", () => {
    expect(planOf({}, { first: 187_000, source: "calibrated", handoffs: 2 })).toMatchObject({ first: 187_000, held: false });
    expect(planOf({}, { first: 187_000, source: "calibrated", handoffs: 3 })).toMatchObject({ first: 300_000, handoffs: 3, held: true });
    expect(planOf({ CHECKPOINT_MAX_HANDOFFS: "1" }, { first: 200_000, source: "default", handoffs: 1 })).toMatchObject({ first: 300_000, held: true });
  });

  it("brings the late and hard thresholds down to what the session's window allows, never up", () => {
    const window = { first: 180_000, source: "window", late: 212_000, hard: 237_000 };
    expect(planOf({}, { ...window, handoffs: 0 })).toMatchObject({ first: 180_000, late: 212_000, hard: 237_000 });
    expect(planOf({}, { ...window, handoffs: 3 })).toMatchObject({ first: 237_000, held: true });
    expect(planOf({ CHECKPOINT_LATE_TOKENS: "200000" }, { ...window, handoffs: 0 }).late).toBe(200_000);
    expect(planOf({}, { first: 200_000, source: "default", late: 850_000, hard: 950_000, handoffs: 0 })).toMatchObject({ late: 250_000, hard: 300_000 });
    expect(planOf({}, { first: 999_999, source: "config", late: null, hard: null, handoffs: 0 })).toMatchObject({ late: 250_000, hard: 300_000 });
  });
});

describe("markOf", () => {
  it("marks the first threshold, the late one and every late step past it", () => {
    const plan = planOf({}, null);
    expect(marksOf(plan, [199_999, 200_000, 249_999, 250_000, 274_999, 275_000, 301_000])).toEqual([0, 200_000, 200_000, 250_000, 250_000, 275_000, 300_000]);
  });

  it("steps between the first threshold and the late one", () => {
    const plan = planOf({ CHECKPOINT_FIRST_TOKENS: "150000" }, null);
    expect(marksOf(plan, [149_000, 150_000, 199_000, 200_000, 250_000])).toEqual([0, 150_000, 150_000, 200_000, 250_000]);
  });

  it("skips a step that lands right before the late threshold", () => {
    const plan = planOf({}, { first: 193_000, source: "calibrated", handoffs: 0 });
    expect(marksOf(plan, [193_000, 243_000, 249_999, 250_000])).toEqual([193_000, 193_000, 193_000, 250_000]);
    expect(markOf(240_000, planOf({ CHECKPOINT_FIRST_TOKENS: "240000" }, null))).toBe(240_000);
  });

  it("is silent below the hard threshold for a held task", () => {
    const plan = planOf({}, { first: 187_000, source: "calibrated", handoffs: 3 });
    expect(marksOf(plan, [250_000, 299_999, 300_000, 330_000])).toEqual([0, 0, 300_000, 325_000]);
  });

  it("never marks a context while handoffs by context are off, a held task's hard threshold included", () => {
    const sizes = [150_000, 200_000, 250_000, 300_000, 999_999, 2_000_000];
    expect(marksOf(planOf({}, { first: 187_000, source: "off", late: 212_000, hard: 237_000, handoffs: 0 }), sizes)).toEqual(sizes.map(() => 0));
    expect(marksOf(planOf({}, { first: 187_000, source: "off", handoffs: 3 }), sizes)).toEqual(sizes.map(() => 0));
  });

  it("keeps every nudge inside a 250k window", () => {
    const plan = planOf({}, { first: 180_000, source: "window", late: 212_000, hard: 237_000, handoffs: 0 });
    expect(marksOf(plan, [179_999, 180_000, 211_999, 212_000, 237_000])).toEqual([0, 180_000, 180_000, 212_000, 237_000]);
    const held = planOf({}, { first: 180_000, source: "window", late: 212_000, hard: 237_000, handoffs: 3 });
    expect(marksOf(held, [236_999, 237_000])).toEqual([0, 237_000]);
  });

  it("asks before a 250k window compacts at 218k, a held task too (EKR-206)", () => {
    const answer = { first: 173_000, source: "window", late: 173_000, hard: 173_000 };
    expect(marksOf(planOf({}, { ...answer, handoffs: 0 }), [172_999, 173_000, 197_999, 198_000, 217_000])).toEqual([0, 173_000, 173_000, 198_000, 198_000]);
    const held = planOf({}, { ...answer, handoffs: 3 });
    expect(held).toMatchObject({ first: 173_000, held: true });
    expect(marksOf(held, [172_999, 190_000])).toEqual([0, 173_000]);
  });
});

describe("nudge", () => {
  it("lets the session pick the moment the first time and not after", () => {
    const plan = planOf({}, null);
    expect(nudge(201_400, 0, plan)).toMatch(/^Context is now ~201k tokens.*checkpoint at the next stable point instead\.$/s);
    expect(nudge(251_000, 200_000, plan)).toMatch(/You were already asked for a checkpoint and carried on/);
  });

  it("tells a held task why it was not asked earlier", () => {
    const plan = planOf({}, { first: 187_000, source: "calibrated", handoffs: 4 });
    const text = nudge(300_500, 0, plan);
    expect(text).toMatch(/already been handed over 4 times/);
    expect(text).not.toMatch(/next stable point/);
    expect(nudge(326_000, 300_000, plan)).toMatch(/You were already asked/);
  });

  it("names the note Even Keel gives for the task, the shared one otherwise (BTN-964)", () => {
    const own = planOf({}, { first: 200_000, source: "default", handoffs: 0, note: ".temp/handoff-ABC-12.md" });
    for (const last of [0, 200_000]) {
      const text = nudge(251_000, last, own);
      expect(text).toContain("write `.temp/handoff-ABC-12.md`");
      expect(text).toContain("`CHECKPOINT: .temp/handoff-ABC-12.md`");
      expect(text).not.toContain(".temp/handoff.md");
    }
    expect(nudge(201_000, 0, planOf({}, null))).toContain("`CHECKPOINT: .temp/handoff.md`");
    expect(planOf({}, { first: 200_000, source: "default", handoffs: 0, note: "../../secrets.md" }).note).toBe(".temp/handoff.md");
  });

  it("asks for the note through the tasks tool and a bare CHECKPOINT line when Even Keel names it (BTN-1046)", () => {
    const kept = planOf({}, { first: 200_000, source: "default", handoffs: 0, note: "handoff_write" });
    for (const last of [0, 200_000]) {
      const text = nudge(251_000, last, kept);
      expect(text).toContain("tasks tool `handoff_write`");
      expect(text).toContain("`CHECKPOINT:` alone");
      expect(text).not.toContain(".temp/handoff");
    }
  });
});
