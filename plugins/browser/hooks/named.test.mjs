import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { namedPages, reminder } from "./named.mjs";

let folder;
const at = (...parts) => join(folder, ...parts);
const FILES = ["mock.html", "old.htm", "page.xhtml", "notes.md", "new mock.html", "my mocks/first try.html", ".temp/a (1).html", ".temp/макет.html", "sub/deep.html"];

beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), "even-keel-named-"));
  for (const dir of ["my mocks", ".temp", "sub", "dir.html"]) mkdirSync(at(dir));
  for (const file of FILES) writeFileSync(at(...file.split("/")), "x");
});
afterAll(() => rmSync(folder, { recursive: true, force: true }));

const named = (text, cwd = folder) => namedPages(text, [cwd]);

describe("namedPages", () => {
  it.each([
    ["a bare name", "The mock is mock.html.", "mock.html"],
    ["backticks", "Ready: `.temp/макет.html`", ".temp/макет.html"],
    ["a link", "See [the mock](sub/deep.html).", "sub/deep.html"],
    ["a link with a line", "See [the mock](sub/deep.html#L12)", "sub/deep.html"],
    ["an escaped link", "See [the mock](my%20mocks/first%20try.html)", "my mocks/first try.html"],
    ["a link in angle brackets", "See [the mock](<my mocks/first try.html>)", "my mocks/first try.html"],
    ["spaces in backticks", "Ready: `my mocks/first try.html`", "my mocks/first try.html"],
    ["spaces with nothing around the path", "Макет лежит в my mocks/first try.html, посмотри", "my mocks/first try.html"],
    ["parentheses in the name", "Open `.temp/a (1).html`", ".temp/a (1).html"],
    ["bold", "**mock.html** is ready", "mock.html"],
    ["quotes", "Файл «sub/deep.html» готов", "sub/deep.html"],
    ["a line of the file", "mock.html:12", "mock.html"],
    ["a leading ./", "./sub/deep.html", "sub/deep.html"],
    ["a command in a code block", "```\nstart mock.html\n```", "mock.html"],
    [".htm", "old.htm", "old.htm"],
    [".xhtml", "page.xhtml", "page.xhtml"],
    ["the longer name of two that exist", "Here: new mock.html", "new mock.html"],
  ])("finds %s", (_, text, file) => {
    expect(named(text)).toEqual([at(...file.split("/"))]);
  });

  it("finds a whole path, with slashes of either kind, and a file: address", () => {
    const whole = at("my mocks", "first try.html");
    expect(named(`Saved to ${whole}`, tmpdir())).toEqual([whole]);
    expect(named(`Saved to \`${whole.replaceAll(sep, "/")}\``, tmpdir())).toEqual([whole]);
    expect(named(pathToFileURL(whole).href, tmpdir())).toEqual([whole]);
  });

  it.runIf(process.platform === "win32")("finds backslashes and Git Bash's drives", () => {
    expect(named("`sub\\deep.html`")).toEqual([at("sub", "deep.html")]);
    const bash = at("mock.html").replaceAll("\\", "/").replace(/^([A-Za-z]):/, (_, drive) => `/${drive.toLowerCase()}`);
    expect(named(bash, tmpdir()).map((path) => path.toLowerCase())).toEqual([at("mock.html").toLowerCase()]);
  });

  it("goes by the folder of the session after the shell's own", () => {
    expect(namedPages("deep.html and mock.html", [at("sub"), folder])).toEqual([at("sub", "deep.html"), at("mock.html")]);
  });

  it("names several files once each, in their order", () => {
    expect(named("| `sub/deep.html` | mock.html |\n[again](sub/deep.html)")).toEqual([at("sub", "deep.html"), at("mock.html")]);
  });

  it.each([
    ["a file that is not there", "`gone.html`"],
    ["a folder", "dir.html"],
    ["another kind of file", "notes.md"],
    ["a longer extension", "mock.html.bak, mock.htmlx, mock.html/inner"],
    ["an address", "http://localhost:5173/mock.html and https://example.com/sub/deep.html"],
    ["the extension alone", "an .html file"],
    ["a share of the network", "\\\\server\\share\\mock.html"],
    ["words before a way up", "See ../mock.html"],
    ["nothing", ""],
  ])("passes %s", (_, text) => {
    expect(named(text, folder)).toEqual([]);
  });

  it("does not take long over a long line", () => {
    const since = Date.now();
    expect(named(`${"word ".repeat(50_000)}gone.html ${"x.html ".repeat(5_000)}`)).toEqual([]);
    expect(Date.now() - since).toBeLessThan(2_000);
  });
});

describe("reminder", () => {
  it("names one file with the call that opens it, and that the message is read already", () => {
    const text = reminder([".temp/mock.html"]);
    expect(text).toMatch(/^You named \.temp\/mock\.html by its path only\./);
    expect(text).toContain('tab_open (file: ".temp/mock.html")');
    expect(text).toMatch(/end the turn as it is/);
    expect(text).toMatch(/has already read your message: do not write it again/);
  });

  it("lists several in one", () => {
    const text = reminder(["a.html", "b.html"]);
    expect(text).toContain("- a.html\n- b.html");
    expect(text.match(/tab_open/g)).toHaveLength(1);
  });
});
