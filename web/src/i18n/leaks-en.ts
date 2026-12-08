import type { leaksRu } from './leaks-ru.js'
import { plural } from './plural.js'

const forms = (one: string, other: string) => (count: number) => plural('en', count, { one, other })
const sessions = forms('session', 'sessions')
const tasks = forms('task', 'tasks')
const times = forms('time', 'times')
const series = forms('series', 'series')
const checks = forms('check', 'checks')
const calls = forms('call', 'calls')
const firingsOf = forms('firing', 'firings')
const files = forms('file', 'files')
const hooks = forms('hook', 'hooks')

export const leaksEn: typeof leaksRu = {
  nav: 'Leaks',
  navCount: (count: number) => `Findings over the norm: ${count}`,
  title: 'Leaks',
  lead: 'Where sessions spend context, limit and money over the norm.',
  help: "Counted over one project's sessions in the period: the chain's and those started by hand; project chats are left out. The page shows only what is over the project's norm.",
  project: 'Project',
  norms: 'Norms',
  sections: { start: 'Session start', work: 'While working', tasks: 'Tasks' },
  fix: 'How to fix',
  show: 'Show',
  hide: 'Hide',
  inNorm: 'Within the norm',
  inNormCaption: (count: number) => checks(count),
  allClear: 'Nothing over the norm in this period.',
  noData: 'no data',
  noProjects: "No projects yet: leaks are counted over a project's sessions.",
  addProject: 'Add a project',
  off: "Without stats Even Keel cannot see how sessions work: rereads, loops, ramp-up, estimates, models, heavy answers and how much hooks add. Below is what Even Keel finds in the machines' files itself.",
  offButton: 'Turn on stats',
  advice: {
    why: 'Why it costs',
    do: 'What to do',
    details: 'Details',
    ownFiles: 'Even Keel does not change these files: the rules and the tasks are yours.',
    changeNorm: 'Change the norm',
    close: 'Got it',
    subtitle: (project: string, text: string) => `${project}: ${text}`,
    normed: (value: string, norm: string) => `${value} against a norm of ${norm}`,
  },
  normsModal: {
    title: (project: string) => `Norms of ${project}`,
    lead: "A finding shows only when it is over its norm. The project's value goes over the one shared by every project.",
    range: (min: string, max: string) => `Allowed from ${min} to ${max}.`,
    cancel: 'Cancel',
    save: 'Save',
  },
  normLabels: {
    startTokens: 'Session start, tokens',
    rereadShare: 'Rereads, % of all reads',
    rampTokens: 'Ramp-up, tokens before the first edit',
    loopRepeats: 'Loop, the same error in a row',
    overEstimate: 'Far over the estimate, times',
    smallTaskMinutes: 'Small task, estimate up to, minutes',
    hookTokens: 'Hook on every message, tokens',
    heavyTokens: 'Heavy tool answer, tokens',
    instructionBytes: 'CLAUDE.md and memory, bytes',
    fileLines: 'Big file, lines',
  },
  normHints: {
    startTokens: "A finding when half the sessions' first request holds more context than this.",
    rereadShare: 'A finding when reading the same piece of a file again in the same context makes more than this share of all reads.',
    rampTokens: 'A finding is each session that holds more context than this by its first edit.',
    loopRepeats: 'A finding is a run of the same call failing with the same error this many times in a row or more.',
    overEstimate: 'A finding is a closed task that took this many times its own estimate or more.',
    smallTaskMinutes: 'A task estimated at up to this many minutes is small: the top model with high effort on it is a finding.',
    hookTokens: 'A finding when a hook adds more than this, on average, to each message it fires on.',
    heavyTokens: 'A finding is each tool call whose answer is bigger than this.',
    instructionBytes: "A finding when a CLAUDE.md or the project's memory on any machine is bigger than this.",
    fileLines: 'A finding is each code file longer than this; with stats on, only those sessions read.',
  },
  kb: (bytes: number) => `${Math.round(bytes / 100) / 10} KB`,
  missing: (names: string) => `No answer from ${names}: their files are not counted here.`,
  start: {
    title: 'Session start',
    caption: (norm: string) => `norm ${norm}`,
    line: (count: number) => `Median of ${count} ${sessions(count)}: this much context is in the first request already.`,
    why: (median: string, extra: string, count: number) =>
      `Everything a session gets at its start — the system prompt, CLAUDE.md, memory, the descriptions of MCP tools and skills — stays in its context to the end and goes into every request. Half the sessions start with ${median} or more: ${extra} over the norm in each of ${count} ${sessions(count)}.`,
    do: [
      'Keep in CLAUDE.md only the rules without which a session goes wrong in any task; how the parts of the project work goes into docs/, linked from it.',
      'Turn off the MCP servers and skills the project hardly calls: their descriptions load into every session.',
      "Do not keep in the project's memory what one task needs: memory is read at the start too.",
    ],
    newest: 'The newest session: this much context is in the first request already.',
    whyNewest: (tokens: string, norm: string) =>
      `Everything a session gets at its start — the system prompt, CLAUDE.md, memory, the descriptions of MCP tools and skills — stays in its context to the end and goes into every request. The project's newest session started with ${tokens}, against a norm of ${norm}. With stats this is the median of the period.`,
    breakdown: 'What the start is made of',
    breakdownOf: (machine: string) => `the newest session, machine ${machine}`,
    parts: { system: 'System prompt', tools: 'Built-in tools', mcp: 'MCP servers', skills: 'Skill list', instructions: 'CLAUDE.md and memory', other: 'Other' },
    table: { part: 'Part', tokens: 'Tokens', items: 'Biggest' },
  },
  instructions: {
    title: 'CLAUDE.md and memory',
    about: 'The instruction files a session reads at its start.',
    caption: (norm: string) => `norm ${norm}`,
    kinds: { user: "the user's", project: "the project's", memory: 'memory' },
    line: (kind: string, section: string | null) => (section === null ? `— ${kind}, the biggest file.` : `— ${kind}; section "${section}" takes the most room.`),
    intro: 'the text before the first heading',
    onlyTip: 'A file of this size only on this machine: edit it there.',
    why: (bytes: string, norm: string) =>
      `Instruction files are read whole at the start of every session and stay in its context to the end: every request pays for each of their bytes. The biggest is ${bytes}, against a norm of ${norm}.`,
    do: [
      'Keep in the file only the rules without which a session goes wrong in any task; how the parts of the project work goes into docs/, linked from it.',
      'Start from the biggest sections in the table: they are the easiest to move out or cut.',
      'Clear the memory of what one task needs or the repository already records.',
    ],
    table: { file: 'File', size: 'Size', sections: 'Biggest sections' },
  },
  bigFiles: {
    title: 'Big files',
    about: 'Code files longer than the norm, without libraries, builds and exceptions.',
    caption: (count: number, norm: string) => `${files(count)} over ${norm} lines`,
    line: (lines: number) => `— ${lines} lines.`,
    lineRead: (lines: number, reads: number, tokens: string) => `— ${lines} lines, read ${reads} ${times(reads)}, ${tokens}.`,
    why: (count: number, norm: string) =>
      `A session that needs a piece of a long file often reads it whole, and all it read stays in its context to the end. ${count} code ${files(count)} are longer than ${norm} lines.`,
    whyRead: (count: number, norm: string) =>
      `A session that needs a piece of a long file often reads it whole, and all it read stays in its context to the end. Sessions of the period read ${count} ${files(count)} longer than ${norm} lines.`,
    do: [
      'Split such files by meaning into smaller modules, so a session takes only the part it needs.',
      'Add a rule to CLAUDE.md: find the line with a search first, then read the piece around it, not the whole file.',
      'Mark generated or third-party code in .gitattributes (linguist-generated, linguist-vendored): it stops counting.',
    ],
    table: { file: 'File', lines: 'Lines', reads: 'Read', tokens: 'Tokens' },
  },
  reread: {
    title: 'Rereads',
    caption: (repeats: number, reads: number) => `${repeats} of ${reads}`,
    line: 'The same piece of a file is read again while it is still in the context.',
    subtitle: (share: string, norm: string) => `${share} of reads are repeats, against a norm of ${norm}`,
    worst: (count: number) => `read again ${count} ${times(count)}: the same piece, still in the context.`,
    why: (repeats: number, reads: number, share: string) =>
      `A session reads the same piece of the same file again in the same context: the text goes into the context a second time and into every request after. ${repeats} of ${reads} reads are such — ${share}. Reading a file in parts and reading again after a compaction, a handover or an edit of the file do not count.`,
    do: [
      'Add a rule to CLAUDE.md: a file already read in this session and not changed is not read again — it is in the context.',
      'Read the part needed: find the line with a search first, then read the piece around it, not the whole file.',
      'Split the files read again most often by meaning, so a session takes only the part it needs.',
    ],
    table: { file: 'File', repeats: 'Again' },
  },
  hooks: {
    title: 'Hook on every message',
    about: 'The text hooks add to the messages of a session.',
    caption: 'per message',
    line: (count: number) => `hook added this text ${count} ${times(count)} in the period.`,
    only: (names: string) => `only ${names}`,
    onlyTip: "The hook fired only in this machine's sessions: it is set up in its settings.",
    why: (tokens: string, firings: number, norm: string) =>
      `A hook's text is added to the message it fires on and stays in the context to the end of the session: every request after pays for each firing. The heaviest adds ≈${tokens} at each of ${firings} ${firingsOf(firings)}, against a norm of ${norm}. The size is counted from characters, about four to a token.`,
    do: [
      'Let the hook print only when it has something to say: an empty output adds nothing.',
      'Cut its text down to the facts the agent acts on.',
      'Narrow its matcher to the tools it is about, not every call.',
      "The hook lives in the settings.json of the machine it fires on — the project's (.claude/settings.json) or the account folder's; a plugin's hooks are in its hooks.json.",
    ],
    table: { text: 'Hook text', firings: 'Times', tokens: 'Per message', machine: 'Machine' },
    configured: (count: number) => `${count} ${hooks(count)} fire on every message or tool call.`,
    configuredCaption: 'on every message',
    whyConfigured:
      'A hook on every message or call adds its text to each such step, and the text stays in the context to the end of the session. How much it adds shows only with stats; here are the hooks set up.',
    configuredTable: 'Hooks set up',
    levels: { user: "user's settings", project: "project's settings" },
    config: { event: 'Event', matcher: 'Matcher', command: 'Command' },
    everyTool: 'all',
  },
  ramp: {
    title: 'Long ramp-up',
    about: 'How much context a session gathers before it changes anything.',
    caption: (count: number, norm: string) => `${sessions(count)} over ${norm}`,
    line: (task: string, tokens: string) => `Longest — ${task}: ${tokens} of context before the first edit.`,
    noTask: 'a session without a task',
    why: (count: number, total: number, norm: string, median: string) =>
      `Until a session starts editing, everything it has read already sits in its context and goes into every request to the end. ${count} of ${total} ${sessions(total)} with edits held more than ${norm} by the first edit; the median is ${median}.`,
    do: [
      'Name the files and places to change in the task description: the session goes straight to them, not through the whole project.',
      'Keep a map of the project in docs/ linked from CLAUDE.md, so a session reads one section, not the code in a row.',
    ],
    table: { task: 'Task', tokens: 'Before the first edit' },
  },
  loops: {
    title: 'Loops',
    about: 'The same call failing with the same error many times in a row.',
    caption: (norm: number) => `${norm} ${times(norm)} in a row or more`,
    count: (count: number) => series(count),
    line: (count: number) => `failed ${count} ${times(count)} in a row with the same error.`,
    why: (count: number, longest: number) =>
      `A session runs the same call again and again and gets the same error: each repeat is a request with the whole context, and the work does not move. There are ${count} such ${series(count)} in the period, the longest ${longest} ${times(longest)}.`,
    do: [
      'Add a rule to CLAUDE.md: after two identical errors in a row, stop, read the error and change the approach instead of repeating the call.',
      'If the error comes from the environment — missing dependencies, a busy port — describe in CLAUDE.md how to bring it up, or check it with a hook before the run.',
    ],
    table: { call: 'Call', error: 'Error', times: 'In a row' },
  },
  heavy: {
    title: 'Heavy tool answers',
    about: 'Tool calls whose answer is bigger than the norm.',
    caption: (count: number, norm: string) => `${calls(count)} over ${norm}`,
    line: (avg: string) => `returns ${avg} on average.`,
    why: (count: number, total: number, tokens: string, norm: string) =>
      `What a tool returns goes into the context whole and into every request after it. ${count} of ${total} ${calls(total)} returned more than ${norm}, ≈${tokens} in all. The size is counted from characters, about four to a token.`,
    do: [
      'Filter long output: run one test file, not the whole suite; give the tests a quiet reporter; cut the output with tail or grep to the lines that matter.',
      'Read a long file in parts: find the line with a search first, then the piece around it.',
      'Name in CLAUDE.md the commands that print a lot and how to run them quietly.',
    ],
    table: { call: 'Call', calls: 'Times', avg: 'Average', max: 'Largest' },
  },
  overEstimate: {
    title: 'Far over the estimate',
    about: 'Closed tasks against their own estimates.',
    caption: (closed: number) => `of ${closed} ${tasks(closed)}`,
    line: (task: string, estimate: string, spent: string) => `${task}: estimated ${estimate}, took ${spent}.`,
    split: 'A split was offered.',
    doOffered: 'The agent offered to split a task and it stayed whole: agree next time.',
    splitTip: 'In one of the sessions of the task the agent loaded the tasks:split skill — it offered to split the task.',
    norm: (norm: number) => `${norm} ${times(norm)}`,
    why: (count: number, closed: number, norm: string) =>
      `A task that took ${norm} its own estimate or longer is usually bigger than it looked: long work piles up context, and each next request costs more. ${count} of ${closed} closed tasks with an estimate are such.`,
    do: [
      'Split big tasks before the work starts: the tasks:split skill proposes how.',
      'Estimate by size: a task that touches many parts of the project is not a 20-minute one.',
    ],
    table: { task: 'Task', estimate: 'Estimate', spent: 'Took', ratio: 'Times', split: 'Split' },
    splitYes: 'offered',
  },
  bigModel: {
    title: 'Costly model on a small task',
    about: 'Small tasks by their own estimate on the top model with high effort.',
    caption: 'in the period',
    line: (count: number, norm: string) => `${count} ${tasks(count)} estimated at up to ${norm} ran on the top model with effort high or above.`,
    limitTip: (share: string) => `Of the weekly limit: ${share}`,
    why: (norm: string, cost: string) =>
      `A small task — estimated at up to ${norm} — was done by the provider's top model with high effort: it costs more and eats the limit faster, and a small task gains next to nothing from it. In the period — ${cost}.`,
    whyLimit: (share: string) => `And ${share} of the weekly limit.`,
    do: [
      'Give a small task a lower model or effort: in the task card — "Runs on".',
      "Or lower the project's default model and effort, and give the top model only to big tasks.",
    ],
    table: { task: 'Task', estimate: 'Estimate', run: 'Model', cost: 'Cost' },
  },
  settingsRow: 'Leak norms — on the Leaks page',
  settingsButton: 'Open Leaks',
}
