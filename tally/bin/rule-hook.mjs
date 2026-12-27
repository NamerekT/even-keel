#!/usr/bin/env node
// Claude Code hook: a session that edits a rule file is asked to log why in the rule history (tally/src/rule-hook.ts).
// Usage in ~/.claude/settings.json, PostToolUse with the matcher "Edit|MultiEdit|Write|Bash|PowerShell" and Stop:
//   node "<main checkout>/tally/bin/rule-hook.mjs"
// It never rejects an edit; a Stop can be blocked once per file. Any error ends it silently.
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// Edits of files that cannot be rules end here, before TypeScript is loaded.
const MAYBE_RULE = /\.claude|\.githooks|(?:claude|agents)\.md$/i
const NAMES_RULE = /\.claude|\.githooks|(?:claude|agents)\.md/i

const maybeRule = (input) => {
  const { file_path: path, command } = input.tool_input ?? {}
  if (typeof path === 'string') return MAYBE_RULE.test(path)
  if (typeof command !== 'string') return false
  const diff = input.tool_response?.bashEditDiff
  const changed = [...(diff?.changedFiles ?? []), ...(diff?.files ?? []).map((file) => file?.filePath)]
  return NAMES_RULE.test(command) || changed.some((each) => typeof each === 'string' && MAYBE_RULE.test(each))
}

try {
  const input = JSON.parse(readFileSync(0, 'utf8'))
  if (input.hook_event_name !== 'PostToolUse' || maybeRule(input)) {
    const { tsImport } = await import('tsx/esm/api')
    const { runHook } = await tsImport('../src/rule-hook.ts', import.meta.url)
    const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
    const output = runHook(input, { root, env: process.env, home: homedir() })
    if (output !== null) process.stdout.write(JSON.stringify(output))
  }
} catch {
  // A broken hook must not stand in a session's way.
}
