import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { masksCover, ruleBody, rulePaths, rulesIn } from "./rules.mjs";

// What CLI 2.1.353 did with each of these rules: whether it was loaded with the session, its masks as the
// `InstructionsLoaded` hook gave them (`null` — never loaded by a file, so never named), the files that loaded it.
const { files, rules } = JSON.parse(readFileSync(new URL("./rules.fixture.json", import.meta.url), "utf8"));

describe("rules files as the CLI reads them", () => {
  it.each(rules.map((rule) => [rule.name, rule]))("%s", (_, rule) => {
    const masks = rulePaths(rule.text);
    expect(masks.length === 0).toBe(rule.always);
    if (rule.masks !== null) expect(masks).toEqual(rule.masks);
    const loads = !rule.always && ruleBody(rule.text) !== "";
    expect(loads ? files.filter((file) => masksCover(masks, file)) : []).toEqual(rule.files);
  });
});

describe("masksCover", () => {
  it("takes the last line that matches, and a covered folder with all inside", () => {
    expect(masksCover(["*.ts", "!*.test.ts"], "src/a.test.ts")).toBe(false);
    expect(masksCover(["!a.ts", "*.ts"], "a.ts")).toBe(true);
    expect(masksCover(["src", "!src/a.ts"], "src/a.ts")).toBe(true);
  });

  it("keeps a class off the slash and an odd mask off everything", () => {
    expect(masksCover(["a[.-0]c"], "a/c")).toBe(false);
    expect(masksCover(["a[z-a]"], "az")).toBe(false);
    expect(masksCover(["a\\"], "a")).toBe(false);
    expect(masksCover([], "a")).toBe(false);
  });
});

describe("rulePaths", () => {
  it("stops expanding braces at the budget instead of hanging", () => {
    const list = Array.from({ length: 1200 }, (_, i) => `a${i}.{x,y}`).join(", ");
    expect(rulePaths(`---\npaths: "${list}"\n---\n`).length).toBeLessThan(2500);
    expect(rulePaths(`---\npaths: "${"{a,b}".repeat(24)}"\n---\n`).length).toBeLessThanOrEqual(1000);
  });

  it("reads a value under its key and a quoted one over two lines", () => {
    expect(rulePaths("---\npaths:\n  src/a.ts\n---\n")).toEqual(["src/a.ts"]);
    expect(rulePaths('---\npaths: "a.ts,\n  b.ts"\n---\n')).toEqual(["a.ts", "b.ts"]);
  });
});

it("gives the rule's text without its frontmatter", () => {
  expect(ruleBody('---\r\npaths: "*.ts"\r\n---\r\n\r\nBe brief.\r\n')).toBe("Be brief.");
  expect(ruleBody("Be brief.\n")).toBe("Be brief.");
});

it("lists *.md at any depth, hidden ones too, and nothing else", () => {
  const dir = mkdtempSync(join(tmpdir(), "rules-"));
  for (const file of ["b.md", "a/deep/c.md", ".hidden/h.md", ".dot.md", "readme.txt", "upper.MD"]) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), "X");
  }
  expect(rulesIn(dir)).toEqual([".dot.md", ".hidden/h.md", "a/deep/c.md", "b.md"]);
  expect(rulesIn(join(dir, "none"))).toEqual([]);
});
