// The commands a shell line runs, each as its words with the quotes taken off: every part of a compound command, what
// follows a wrapper (`env`, `sudo`) and `VAR=value`, and what is given to another shell or `eval` to run. Read from
// the text alone: a script, an alias or a variable set earlier is not followed.

const WRAPPERS = new Set(["env", "sudo", "command", "exec", "time", "nohup", "xargs", "builtin", "call", "start", "nice", "timeout", "then", "do", "else", "elif", "if", "while", "until", "!"]);
const VALUED_OPTIONS = new Set(["-u", "-g", "-n", "-s", "-k", "-C", "-I"]);
const SH_FAMILY = /^(ba|z|da|k)?sh$/;
const WINDOWS_SHELL = /^(cmd|pwsh|powershell)$/;
const TEXT_OPTION = /^(\/{1,2}[ck]|-c(o(m(m(a(nd?)?)?)?)?)?|-lc|-ic)$/i;
const MAX_DEPTH = 4;

/** The program a word names: by any path, in any case, with or without `.exe`. */
export const nameOf = (word) => String(word).split(/[\\/]/).pop().toLowerCase().replace(/\.exe$/, "");

const isRun = (word) => word !== undefined && /^(git|rm|eval|(ba|z|da|k)?sh|cmd|pwsh|powershell)$/.test(nameOf(word));

/** Without the text a command is only given: heredocs (unless a shell reads them) and PowerShell's here-strings. */
function withoutBodies(text) {
  const lines = text.replace(/@(["'])[ \t]*\r?\n[\s\S]*?\r?\n\1@/g, "''").split("\n");
  const kept = [];
  for (let at = 0; at < lines.length; at += 1) {
    const line = lines[at];
    kept.push(line);
    if (/(^|[;&|(])\s*(\S*[\\/])?(ba|z|da|k)?sh(\.exe)?\b/.test(line)) continue;
    for (const [, , mark] of line.matchAll(/(?<!<)<<-?[ \t]*(["']?)([A-Za-z_]\w*)\1/g)) {
      const end = lines.findIndex((next, index) => index > at && next.trim() === mark);
      if (end > at) at = end;
    }
  }
  return kept.join("\n");
}

/** Where the bracket opened at `open` closes, or the end of the text. */
function closingOf(text, open) {
  let depth = 0;
  for (let at = open; at < text.length; at += 1) {
    if (text[at] === "(") depth += 1;
    else if (text[at] === ")" && (depth -= 1) === 0) return at;
  }
  return text.length;
}

/** The words of each command of `text`, redirects left out, and the `$(…)` found inside double quotes. */
function split(text) {
  const commands = [[]];
  const nested = [];
  let word = null;
  let redirect = false;
  const end = () => {
    if (word === null) return;
    if (!redirect) commands.at(-1).push(word);
    redirect = false;
    word = null;
  };
  const cut = () => {
    end();
    redirect = false;
    commands.push([]);
  };
  const newlineAt = (at) => text[at] === "\n" || (text[at] === "\r" && text[at + 1] === "\n");
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (char === "'") {
      const close = text.indexOf("'", i + 1);
      const stop = close < 0 ? text.length : close;
      word = (word ?? "") + text.slice(i + 1, stop);
      i = stop;
    } else if (char === '"') {
      word ??= "";
      for (i += 1; i < text.length && text[i] !== '"'; i += 1) {
        // `"C:\dir\"` in PowerShell and cmd ends the word: a backslash escapes nothing there.
        if (text[i] === "\\" && text[i + 1] === '"' && /^[A-Za-z]:\\/.test(word) && /^[\s;|&)]?$/.test(text[i + 2] ?? "")) word += text[i];
        else if (text[i] === "\\" && (text[i + 1] === '"' || text[i + 1] === "\\")) word += text[(i += 1)];
        else if (text[i] === "$" && text[i + 1] === "(") {
          const close = closingOf(text, i + 1);
          nested.push(text.slice(i + 2, close));
          word += text.slice(i, close + 1);
          i = close;
        } else word += text[i];
      }
    } else if (char === "\\" && newlineAt(i + 1)) i = text.indexOf("\n", i);
    else if (char === "`" && word === null && newlineAt(i + 1)) i = text.indexOf("\n", i);
    // `Remove-Item D:\ -Recurse`: the backslash ends a Windows path, and the space still parts the words.
    else if (char === "\\" && /^ [-/]/.test(text.slice(i + 1, i + 3)) && /^([A-Za-z]:|\.|~|\$|%)/.test(word ?? "")) word += char;
    else if (char === "\\" && /["' ;&|()]/.test(text[i + 1] ?? "")) word = (word ?? "") + text[(i += 1)];
    else if (char === " " || char === "\t" || char === "\r") end();
    else if (char === "#" && word === null) {
      const newline = text.indexOf("\n", i);
      i = newline < 0 ? text.length : newline - 1;
    } else if (char === "$" && text[i + 1] === "{") {
      const close = text.indexOf("}", i + 2);
      const stop = close < 0 ? text.length : close;
      word = (word ?? "") + text.slice(i, stop + 1);
      i = stop;
    } else if (char === "<" || char === ">") {
      // `2>` names a stream before the arrow, and `>&1` copies one: neither is a word of the command.
      if (word !== null && /^\d$/.test(word)) word = null;
      end();
      while (/[<>|&]/.test(text[i + 1] ?? "")) i += 1;
      redirect = true;
    } else if (/[;&|\n(){}`]/.test(char)) cut();
    else word = (word ?? "") + char;
  }
  end();
  return { commands, nested };
}

/** Where the command itself starts: past `VAR=value` and wrappers with their options and numbers. */
function commandAt(words) {
  let at = 0;
  let wrapped = false;
  while (at < words.length) {
    const word = words[at];
    if (/^[A-Za-z_]\w*\+?=/.test(word)) at += 1;
    else if (WRAPPERS.has(nameOf(word))) {
      wrapped = true;
      at += 1;
    } else if (wrapped && word.startsWith("-")) {
      // `sudo -u john`: the option's value is not the command.
      at += VALUED_OPTIONS.has(word) && !isRun(words[at + 1]) ? 2 : 1;
    } else if (wrapped && /^\d+(\.\d+)?[smhd]?$/.test(word)) at += 1;
    else break;
  }
  return at;
}

/** The command line `name` is told to run by its arguments, or null. */
function textRun(name, args) {
  if (name === "eval") return args.join(" ");
  const sh = SH_FAMILY.test(name);
  if (!sh && !WINDOWS_SHELL.test(name)) return null;
  const at = args.findIndex((arg) => (sh && /^-[a-z]*c$/.test(arg)) || TEXT_OPTION.test(arg));
  if (at < 0) return null;
  // sh takes one word as the command line, cmd and PowerShell everything after the option.
  const rest = args.slice(at + 1);
  return sh ? (rest.find((arg) => arg !== "--") ?? null) : rest.join(" ");
}

/** Every command `line` runs, as `[program, ...arguments]`. */
export function commandsOf(line, depth = 0) {
  if (depth > MAX_DEPTH) return [];
  const { commands, nested } = split(withoutBodies(String(line ?? "")));
  const run = commands.flatMap((words) => {
    const found = words.slice(commandAt(words));
    if (found.length === 0) return [];
    const text = textRun(nameOf(found[0]), found.slice(1));
    return text === null ? [found] : commandsOf(text, depth + 1);
  });
  return [...run, ...nested.flatMap((inner) => commandsOf(inner, depth + 1))];
}
