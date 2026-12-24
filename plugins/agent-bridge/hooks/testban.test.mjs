import { describe, expect, it } from "vitest";
import { mayRunTests, testRefusal } from "./testban.mjs";

describe("mayRunTests", () => {
  it.each(["npm test", "npm t", "npm run -s verify", "npx vitest run", "yarn verify", "pnpm verify", "bun run test", "cd a && python -m pytest", "cargo nextest run", "go test ./...", "node --test", "dotnet test"])("asks about: %s", (command) => {
    expect(mayRunTests(command)).toBe(true);
  });

  it.each(["git status", "ls test", "cat src/a.ts", "npm install", "node a.mjs", "sleep 5", "", undefined])("does not ask about: %s", (command) => {
    expect(mayRunTests(command)).toBe(false);
  });
});

describe("testRefusal", () => {
  const running = { id: "b1", since: "2026-01-01T12:00:00.000Z", others: false };

  it("names the first run, its time and both ways out", async () => {
    const text = await testRefusal("npm test", async () => running);
    expect(text).toMatch(/already going in this folder since \d\d:\d\d, in the background command b1/);
    expect(text).toContain("Wait for the notice that b1 has ended");
    expect(text).toContain('TaskStop (task_id "b1")');
    expect(text).not.toContain("other steps");
    expect(await testRefusal("npm run typecheck && npm test", async () => ({ ...running, since: "", others: true }))).toMatch(/in this folder, in the.*other steps can be run now/s);
  });

  it("lets the command run without an answer, and does not ask about one without tests", async () => {
    for (const answer of [async () => null, async () => undefined, async () => ({}), () => Promise.reject(new Error("no Even Keel"))]) expect(await testRefusal("npm test", answer)).toBeNull();
    let asked = false;
    expect(await testRefusal("git status", async () => ((asked = true), running))).toBeNull();
    expect(asked).toBe(false);
  });
});
