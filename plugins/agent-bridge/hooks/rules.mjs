// Claude Code's rules files (`~/.claude/rules`, `.claude/rules`): which files a folder holds, the masks of a file's
// `paths` and what they match, as the CLI itself reads them (measured on CLI 2.1.353, `rules.fixture.json`). The service
// imports this file too (the build copies it into `dist/`), so it has no dependencies and no side effects.
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";

/** More masks than this in one file, and the braces of the rest stay as written; the CLI has the same budget. */
const MASK_LIMIT = 1000;
const DEPTH_LIMIT = 20;
const KEY = /^(?:"((?:[^"\\]|\\.)*)"|'((?:[^']|'')*)'|([^\s#"'[\]{},&*!|>%@`-][^:#]*?|-[^\s:][^:]*?))\s*:(?:\s+|$)/;
/** What the CLI quotes before it reads a frontmatter again that YAML could not read. */
const NEEDS_QUOTES = /[{}[\]*&#!|>%@`]|: /;

class Unreadable extends Error {}

/** The YAML between the file's first line `---` and the next line that starts with it; `null` — no frontmatter. */
export function frontmatterOf(text) {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  if (!/^---\s*$/.test(lines[0] ?? "")) return null;
  const end = lines.findIndex((line, index) => index > 0 && /^---(?:\s|$)/.test(line));
  return end < 0 ? null : { yaml: lines.slice(1, end).join("\n"), body: lines.slice(end + 1).join("\n") };
}

/** The rule as the model reads it: without its frontmatter. The CLI never loads an empty one. */
export const ruleBody = (text) => (frontmatterOf(text)?.body ?? text.replace(/^\uFEFF/, "")).trim();

function quoted(text, from) {
  const mark = text[from];
  let value = "";
  for (let i = from + 1; i < text.length; i++) {
    const char = text[i];
    if (mark === "'" && char === "'" && text[i + 1] === "'") {
      value += "'";
      i++;
    } else if (mark === '"' && char === "\\") {
      const next = text[++i];
      value += next === "n" ? "\n" : next === "t" ? "\t" : (next ?? "");
    } else if (char === mark) return { value: value.replace(/\s*\n\s*/g, " "), end: i + 1 };
    else value += char;
  }
  throw new Unreadable();
}

const uncommented = (text) => text.replace(/(^|\s)#.*$/, "$1").trim();

function onlyComment(rest) {
  if (rest.split("\n").some((line) => uncommented(line) !== "")) throw new Unreadable();
}

/** A plain scalar's value: a string, or anything else for null, a number or a bool, which `paths` ignores. */
function plain(raw) {
  const text = uncommented(raw);
  if (text === "" || text === "~" || /^(?:null|Null|NULL|true|True|TRUE|false|False|FALSE)$/.test(text) || /^[-+]?(?:\d[\d_]*)?\.?\d+(?:[eE][-+]?\d+)?$/.test(text)) return null;
  // A tag or an anchor alone holds no text; an alias has nothing to point at, `@`, `%` and a backtick open no scalar.
  if (text[0] === "!" || text[0] === "&") return null;
  if (/^[*@%`]/.test(text) || /^[|>]/.test(text)) throw new Unreadable();
  return text;
}

/** `[a, "b", [c]]` from `from`: its strings, a nested collection as `null`. */
function flow(text, from) {
  const close = text[from] === "[" ? "]" : "}";
  const items = [];
  let item = "";
  let held = false;
  const push = () => {
    if (held || item.trim() !== "") items.push(held ? held.value : /:(\s|$)/.test(item) ? null : plain(item.replace(/\s*\n\s*/g, " ")));
    item = "";
    held = false;
  };
  for (let i = from + 1; i < text.length; i++) {
    const char = text[i];
    if (char === close) {
      push();
      return { items: close === "]" ? items : null, end: i + 1 };
    }
    if (char === ",") push();
    else if (char === "#" && /\s/.test(text[i - 1])) {
      while (i + 1 < text.length && text[i + 1] !== "\n") i++;
    } else if (item.trim() === "" && !held && (char === '"' || char === "'")) {
      const read = quoted(text, i);
      held = { value: read.value };
      i = read.end - 1;
    } else if (item.trim() === "" && !held && (char === "[" || char === "{")) {
      held = { value: null };
      i = flow(text, i).end - 1;
    } else if ("[]{}".includes(char) || (held && !/\s/.test(char))) throw new Unreadable();
    else item += char;
  }
  throw new Unreadable();
}

/** One node of block YAML: `text` is its lines, the first after `key:` or `- `. Strings, lists of them, `null` otherwise. */
function node(text) {
  const start = text.search(/\S/);
  if (start < 0) return null;
  const char = text[start];
  if (char === "#") return node(text.slice(start).replace(/^[^\n]*/, ""));
  if (char === '"' || char === "'") {
    const read = quoted(text, start);
    onlyComment(text.slice(read.end));
    return read.value;
  }
  if (char === "[" || char === "{") {
    const read = flow(text, start);
    onlyComment(text.slice(read.end));
    return read.items;
  }
  const lines = text.slice(start).split("\n");
  if (/^[|>][-+0-9]*\s*(?:#.*)?$/.test(lines[0])) {
    const held = lines.slice(1).map((line) => line.trim());
    return held.join(char === "|" ? "\n" : " ").trim();
  }
  if (/^-(?:\s|$)/.test(lines[0])) return items(text.slice(text.lastIndexOf("\n", start) + 1));
  if (/^\?\s/.test(lines[0])) return null;
  if (text.slice(0, start).includes("\n") && KEY.test(lines[0])) return null;
  const folded = lines.map(uncommented).filter((line) => line !== "").join(" ");
  if (/:(\s|$)/.test(folded)) throw new Unreadable();
  return plain(folded);
}

function items(text) {
  const lines = text.split("\n").filter((line) => line.trim() !== "" && !line.trim().startsWith("#"));
  const indent = lines[0].match(/^\s*/)[0].length;
  const found = [];
  for (const line of lines) {
    const depth = line.match(/^\s*/)[0].length;
    if (depth === indent && /^\s*-(?:\s|$)/.test(line)) found.push(line.slice(indent + 1));
    else if (depth > indent) found.push(`${found.pop()}\n${line}`);
    else throw new Unreadable();
  }
  // An item that is itself a map (`- a: b`) is no mask.
  return found.map((item) => (KEY.test(item.trimStart()) ? null : node(item)));
}

/** The value of the top-level key `paths`; any key YAML could not read throws, as it costs the whole frontmatter. */
function pathsIn(yaml) {
  const entries = [];
  for (const line of yaml.split("\n")) {
    const key = /^[\s#]/.test(line) ? null : line.match(KEY);
    const last = entries.at(-1);
    if (key !== null) entries.push({ name: key[1] ?? key[2] ?? key[3].trim(), text: line.slice(key[0].length) });
    else if (last !== undefined) last.text += `\n${line}`;
    else if (uncommented(line) !== "") throw new Unreadable();
  }
  let paths = null;
  for (const { name, text } of entries) {
    const value = node(text);
    if (name === "paths") paths = value;
  }
  return paths;
}

/** Every value YAML may stumble on in quotes, the way the CLI writes them for its second try. */
const withQuotes = (yaml) =>
  yaml
    .split("\n")
    .map((line) => {
      const [, key, value] = line.match(/^([a-zA-Z_-]+):\s+(.+)$/) ?? [];
      if (value === undefined || /^"[^]*"$/.test(value) || /^'[^]*'$/.test(value) || !NEEDS_QUOTES.test(value)) return line;
      return `${key}: "${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
    })
    .join("\n");

/** The parts of `text` between commas outside braces. */
function parts(text) {
  const found = [""];
  let depth = 0;
  for (const char of text) {
    if (char === "{") depth++;
    else if (char === "}") depth = Math.max(0, depth - 1);
    if (char === "," && depth === 0) found.push("");
    else found[found.length - 1] += char;
  }
  return found;
}

function expanded(mask) {
  const open = mask.indexOf("{");
  if (open < 0) return [mask];
  let depth = 0;
  for (let i = open; i < mask.length; i++) {
    if (mask[i] === "{") depth++;
    else if (mask[i] === "}" && --depth === 0) {
      const inside = mask.slice(open + 1, i);
      const rest = expanded(mask.slice(i + 1));
      // A range has no comma to choose by: the CLI keeps `{1..3}` as written.
      const choices = /^[^,{}]*\.\.[^,{}]*$/.test(inside) ? [`{${inside}}`] : parts(inside).flatMap((part) => expanded(part.trim()));
      if (choices.length * rest.length > MASK_LIMIT) return [mask];
      return choices.flatMap((choice) => rest.map((end) => mask.slice(0, open) + choice + end));
    }
  }
  return [mask];
}

/** The masks of the rule's `paths`, braces expanded; empty — it has none and is loaded with the session. */
export function rulePaths(text) {
  const yaml = frontmatterOf(text)?.yaml;
  if (yaml === undefined) return [];
  let value = null;
  try {
    value = pathsIn(yaml);
  } catch (error) {
    if (!(error instanceof Unreadable)) throw error;
    try {
      value = pathsIn(withQuotes(yaml));
    } catch (again) {
      if (!(again instanceof Unreadable)) throw again;
    }
  }
  const strings = (Array.isArray(value) ? value : [value]).filter((each) => typeof each === "string");
  let masks = [];
  for (const mask of strings.flatMap(parts).map((each) => each.trim()).filter((each) => each !== "")) masks = masks.concat(masks.length < MASK_LIMIT ? expanded(mask) : [mask]);
  masks = masks.map((mask) => (mask.endsWith("/**") ? mask.slice(0, -3) : mask)).filter((mask) => mask !== "");
  return masks.every((mask) => mask === "**") ? [] : masks;
}

/** The regex source of a `.gitignore` line without its `!`, its leading and trailing slash; `null` — it matches nothing. */
function lineSource(line) {
  let source = "";
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (char === "\\") {
      if (i + 1 >= line.length) return null;
      source += escaped(line[++i]);
    } else if (char === "*") {
      let stars = 1;
      while (line[i + stars] === "*") stars++;
      const alone = stars === 2 && (i === 0 || line[i - 1] === "/");
      if (alone && line[i + 2] === "/") {
        source += "(?:[^/]+/)*";
        i += 2;
      } else if (alone && i + 2 === line.length) {
        source += ".+";
        i += 1;
      } else {
        source += (i === 0 || line[i - 1] === "/") && (i + stars === line.length || line[i + stars] === "/") ? "[^/]+" : "[^/]*";
        i += stars - 1;
      }
    } else if (char === "?") source += "[^/]";
    else if (char === "[") {
      // No negation: the CLI takes the `!` or `^` of `[!a]` for one more character of the class.
      const set = line.slice(i).match(/^\[((?:\\.|[^\]\\])+)\]/);
      if (set === null) return null;
      source += `(?!/)[${set[1].replace(/[[^]|\\(?![\\\]-])/g, "\\$&")}]`;
      i += set[0].length - 1;
    } else source += escaped(char);
  }
  return source;
}

const escaped = (char) => char.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");

function lineOf(mask) {
  if (mask.startsWith("#")) return null;
  const negative = mask.startsWith("!");
  let line = negative ? mask.slice(1) : mask;
  const folder = line.endsWith("/");
  if (folder) line = line.slice(0, -1);
  const rooted = line.includes("/");
  if (line.startsWith("/")) line = line.slice(1);
  const source = line === "" ? null : lineSource(line);
  if (source === null) return null;
  try {
    return { negative, regex: new RegExp(`^${rooted ? "" : "(?:.*/)?"}${source}${folder ? "/" : "/?"}$`, "i") };
  } catch {
    return null;
  }
}

/** Whether the masks cover `file`, a `/`-separated path from the session's folder: `.gitignore`'s rules, in any case. */
export function masksCover(masks, file) {
  const lines = masks.map(lineOf).filter((line) => line !== null);
  const names = file.split("/");
  // A folder that matches takes everything inside, whatever a later `!` says of it.
  return names.some((_, index) => {
    const path = names.slice(0, index + 1).join("/") + (index < names.length - 1 ? "/" : "");
    return lines.reduce((covered, { negative, regex }) => (regex.test(path) ? !negative : covered), false);
  });
}

/** The rules files under `dir`, `/`-separated and relative to it, sorted: `*.md` at any depth, hidden and linked ones too. */
export function rulesIn(dir) {
  const found = [];
  const walk = (folder, prefix, depth) => {
    let names;
    try {
      names = readdirSync(folder);
    } catch {
      return;
    }
    for (const name of names) {
      let stat;
      try {
        stat = statSync(join(folder, name));
      } catch {
        continue;
      }
      if (stat.isDirectory()) {
        if (depth < DEPTH_LIMIT) walk(join(folder, name), `${prefix}${name}/`, depth + 1);
      } else if (name.endsWith(".md")) found.push(`${prefix}${name}`);
    }
  };
  walk(dir, "", 0);
  return found.sort();
}
