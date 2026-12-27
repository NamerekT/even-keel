// The files a shell command writes, judged by its text before it runs: what a refusal of a hook stands on. A false
// refusal is worse than a miss, so only a plain write is named: a redirect, `sed -i`, `perl -i`, `tee`, the target of
// `cp`/`mv`, PowerShell's `Set-Content`, `Add-Content` and `Out-File`. A script (`node -e`, `python`), a glob or a
// variable names nothing.
import { homedir } from "node:os";
import { isAbsolute, resolve } from "node:path";

const COMMAND_CHARS = 20_000;
const WRAPPERS = new Set(["sudo", "env", "command", "nohup", "time"]);
const POWERSHELL = new Set(["set-content", "add-content", "out-file"]);
const UNKNOWN = /[*?{}$`]/;

/**
 * The command as segments of words between `;`, `&&`, `||`, `|`, `&` and new lines, quotes taken off; a redirect
 * stands as `{ to }` before its target. Heredoc bodies are skipped.
 */
function segmentsOf(command) {
  const segments = [[]];
  const heredocs = [];
  let word = null;
  let heredoc = false;
  const push = () => {
    if (word === null) return;
    if (heredoc) heredocs.push(word);
    else segments.at(-1).push(word);
    heredoc = false;
    word = null;
  };
  const cut = () => {
    push();
    segments.push([]);
  };
  for (let i = 0; i < command.length; i++) {
    const char = command[i];
    if (char === "'" || char === '"') {
      const end = command.indexOf(char, i + 1);
      const stop = end < 0 ? command.length : end;
      word = (word ?? "") + command.slice(i + 1, stop);
      i = stop;
    } else if (char === "\\" && command[i + 1] === "\n") i++;
    else if (char === " " || char === "\t" || char === "\r") push();
    else if (char === "\n") {
      cut();
      while (heredocs.length > 0) {
        const mark = heredocs.shift();
        let next = command.indexOf("\n", i + 1);
        for (; next >= 0 && command.slice(i + 1, next).trim() !== mark; next = command.indexOf("\n", i + 1)) i = next;
        i = next < 0 ? command.length : next;
      }
    } else if (char === "<" && command[i + 1] === "<" && command[i + 2] !== "<") {
      push();
      i += command[i + 2] === "-" ? 2 : 1;
      heredoc = true;
    } else if (char === ">") {
      // `2>` and `&>` name a stream before the arrow; `>&2` copies one and writes no file.
      if (word !== null && /^(\d|&)$/.test(word)) word = null;
      push();
      if (command[i + 1] === ">" || command[i + 1] === "|") i++;
      if (command[i + 1] === "&") {
        i++;
        word = "&";
      } else segments.at(-1).push({ to: true });
    } else if (char === ";" || char === "|" || (char === "&" && command[i + 1] !== ">")) cut();
    else word = (word ?? "") + char;
  }
  push();
  return segments.filter((segment) => segment.length > 0);
}

/** The words that are no option and no value of one of `valued`. */
function operands(words, valued = []) {
  const found = [];
  for (let i = 0; i < words.length; i++) {
    if (valued.includes(words[i])) i++;
    else if (!words[i].startsWith("-")) found.push(words[i]);
  }
  return found;
}

function targetsOf(name, args) {
  if (name === "sed") {
    if (!args.some((arg) => /^-[a-hj-zA-Z]*i|^--in-place/.test(arg))) return [];
    const scripted = args.some((arg) => arg === "-e" || arg === "-f" || arg.startsWith("--expression"));
    return operands(args, ["-e", "-f"]).slice(scripted ? 0 : 1);
  }
  if (name === "perl") {
    if (!args.some((arg) => /^-[a-df-hj-zA-Z0-9]*i/.test(arg))) return [];
    const scripted = args.some((arg) => /^-[a-zA-Z0-9]*[eE]$/.test(arg));
    return operands(args, args.filter((arg) => /^-[a-zA-Z0-9]*[eE]$/.test(arg))).slice(scripted ? 0 : 1);
  }
  if (name === "tee") return operands(args);
  if (name === "cp" || name === "mv") {
    const files = operands(args);
    return files.length < 2 ? [] : [files.at(-1)];
  }
  if (POWERSHELL.has(name.toLowerCase())) {
    const at = args.findIndex((arg) => /^-(path|filepath|literalpath)$/i.test(arg));
    if (at >= 0) return args.slice(at + 1, at + 2);
    return args[0] === undefined || args[0].startsWith("-") ? [] : [args[0]];
  }
  return [];
}

/** A path of a command as this system names it; null when it cannot be told. */
function pathOf(word, dir) {
  let path = word.replace(/^(~|\$HOME|\$\{HOME\})(?=$|[\\/])/, homedir());
  if (path === "" || path.startsWith("-") || path === "/dev/null" || /^nul$/i.test(path) || UNKNOWN.test(path)) return null;
  if (process.platform === "win32") path = path.replace(/^\/([a-zA-Z])\//, "$1:/");
  if (dir === null && !isAbsolute(path)) return null;
  return resolve(dir ?? "/", path);
}

/** The whole paths of the files `command`, run from `cwd`, writes by what its text plainly says. */
export function writtenFiles(command, cwd) {
  if (typeof command !== "string" || typeof cwd !== "string") return [];
  const found = new Set();
  let dir = cwd;
  for (const segment of segmentsOf(command.slice(0, COMMAND_CHARS))) {
    const words = [];
    const redirected = [];
    for (let i = 0; i < segment.length; i++) {
      if (typeof segment[i] === "string") words.push(segment[i]);
      else if (typeof segment[i + 1] === "string") redirected.push(segment[++i]);
    }
    let start = 0;
    while (start < words.length && (WRAPPERS.has(words[start]) || /^\w+=/.test(words[start]))) start++;
    const name = words[start]?.split(/[\\/]/).at(-1) ?? "";
    const args = words.slice(start + 1);
    if (name === "cd") {
      dir = args[0] === undefined ? homedir() : pathOf(args[0], dir);
      continue;
    }
    for (const word of [...redirected, ...targetsOf(name, args)]) {
      const path = pathOf(word, dir);
      if (path !== null) found.add(path);
    }
  }
  return [...found];
}
