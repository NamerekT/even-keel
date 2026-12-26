// The HTML files a message names by a path, as they are on the disk, and the reminder about them (./named-page.mjs).
import { statSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const END = /\.(?:xhtml|html?)(?![\p{L}\p{N}_\-/\\]|\.[\p{L}\p{N}])/giu;
/** What a path may stand right after. */
const BEFORE = /[\s`"'«»“”„‘’<>()[\]{}|*=,;—–]/u;
const MOST_NAMES = 40;
const MOST_WORDS = 12;
const LONGEST = 300;

/**
 * The files, whole paths in the order they are named. A path with spaces has no sign of where it begins, so each place
 * before the extension is tried, the farthest first, until one is a file; `folders` — where a relative one is looked for.
 */
export function namedPages(text, folders) {
  const found = new Set();
  const tried = new Map();
  let names = 0;
  for (const line of String(text).split(/\r?\n/)) {
    for (const match of line.matchAll(END)) {
      if (++names > MOST_NAMES) return [...found];
      const end = match.index + match[0].length;
      for (const start of startsOf(line, match.index)) {
        const named = line.slice(start, end);
        if (!tried.has(named)) tried.set(named, fileOf(named, folders));
        const path = tried.get(named);
        if (path === undefined) continue;
        found.add(path);
        break;
      }
    }
  }
  return [...found];
}

function startsOf(line, end) {
  const starts = [];
  const last = Math.max(0, end - LONGEST);
  for (let at = end; at >= last && starts.length < MOST_WORDS; at--) {
    if ((at === 0 || BEFORE.test(line[at - 1])) && !/\s/.test(line[at])) starts.push(at);
  }
  return starts.reverse();
}

function fileOf(named, folders) {
  for (const spelled of spellings(named)) {
    // A share of the network would be asked for over it.
    if (/^[\\/]{2}/.test(spelled)) continue;
    for (const folder of folders) {
      const path = resolve(folder, spelled);
      if (isFile(path)) return path;
    }
  }
  return undefined;
}

function spellings(named) {
  if (/^file:/i.test(named)) return attempt(() => [fileURLToPath(named)]);
  // `resolve` drops the part before a way up without a look: "See ../a.html" would be a.html.
  if (named.includes("://") || /\s\S*\.\.[\\/]/.test(named)) return [];
  const path = process.platform === "win32" ? named.replace(/^\/([a-z])\//i, "$1:/") : named;
  return [path, ...(path.includes("%") ? attempt(() => [decodeURIComponent(path)]) : [])];
}

function attempt(work) {
  try {
    return work();
  } catch {
    return [];
  }
}

function isFile(path) {
  try {
    return statSync(path, { throwIfNoEntry: false })?.isFile() === true;
  } catch {
    return false;
  }
}

/** What the session is told; `files` — their paths as `tab_open` takes them. */
export function reminder(files) {
  const said = "The user has already read your message: do not write it again, a line about what you opened is enough.";
  if (files.length === 1) {
    const [file] = files;
    return `You named ${file} by its path only. If the user is to look at it, open it with tab_open (file: ${JSON.stringify(file)}): they see it beside the chat. If it is not for them to look at, end the turn as it is. ${said}`;
  }
  return `You named these files by their paths only:\n${files.map((file) => `- ${file}`).join("\n")}\nIf the user is to look at one, open it with tab_open (file: its path), each in a tab of its own: they see it beside the chat. If they are not for them to look at, end the turn as it is. ${said}`;
}
