import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { writtenFiles } from "./shell-writes.mjs";

const cwd = resolve("/repo");
const at = (...paths) => paths.map((path) => resolve(cwd, path));

describe("writtenFiles", () => {
  it.each([
    ["sed -i 's/a/b/' src/a.ts", ["src/a.ts"]],
    ["sed -i.bak -e 's/a/b/' -e 's/c/d/' src/a.ts src/b.ts", ["src/a.ts", "src/b.ts"]],
    ["sed --in-place 's|a;b|c|' src/a.ts && git status", ["src/a.ts"]],
    ["perl -pi -e 's/a/b/' src/a.ts", ["src/a.ts"]],
    ["echo x > out.txt 2>/dev/null", ["out.txt"]],
    ["cat <<'EOF' >> notes.md\nrm > not-this\nEOF", ["notes.md"]],
    ["printf x | tee -a one two >/dev/null", ["one", "two"]],
    ["cp a.txt b.txt", ["b.txt"]],
    ["cd src && sed -i s/a/b/ a.ts", ["src/a.ts"]],
    ["LC_ALL=C sudo sed -i s/a/b/ a.ts", ["a.ts"]],
    ["Set-Content -Path src/a.ts -Value x", ["src/a.ts"]],
  ])("names what %s writes", (command, files) => {
    expect(writtenFiles(command, cwd)).toEqual(at(...files));
  });

  it.each([
    "cat src/a.ts",
    "sed -n 1,5p src/a.ts",
    "sed 's/a/b/' src/a.ts",
    "grep -rn 'a > b' src/a.ts",
    'node -e "x => y" src/a.ts',
    "ls 2>&1 | head",
    "echo x > $OUT",
    "sed -i s/a/b/ src/*.ts",
    "cp a.txt",
    "git commit -m 'sed -i x > y'",
  ])("names nothing of %s", (command) => {
    expect(writtenFiles(command, cwd)).toEqual([]);
  });
});
