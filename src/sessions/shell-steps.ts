/**
 * A shell command taken apart into the simple commands it runs (BTN-2418), for the session's checks (`checks.ts`): who
 * tells each one's exit code, how much of its output is seen and whether it surely ran. It reads what agents write —
 * chains, pipes, subshells, loops, quotes, heredocs — not the whole language: what it does not know it takes for one
 * command of an unknown exit. Pure, no `node:*`.
 */

/** Who tells a step's exit code: the whole command's own exit, or the printed code of this index (`ShellCommand.codes`). */
export interface StepExit {
  by: 'command' | number
  /** A failure is of this step or of another that `stops` its chain: nothing outside the chain could have caused it. */
  alone: boolean
}

/** How much of a step's output the command's output has: all, an end of it (`tail`, `head`, `cut`), or what is left past a file or a filter. */
export type Shown = 'whole' | 'cut' | 'hidden'

/** One simple command, its redirects and quotes kept. */
export interface ShellStep {
  text: string
  exit?: StepExit
  shown: Shown
  /** `chain` — only when the steps before it in its chain passed; `maybe` — a branch, or nobody waited for it. */
  ran: 'sure' | 'chain' | 'maybe'
  /** How many times a loop runs it; 0 — not known. */
  runs: number
  /** Its `&&`/`||` chain: steps of one chain have one number. */
  chain: number
  /** Its failure ends the chain. */
  stops: boolean
}

/** A code the command prints itself: `npm test > log; echo "exit $?"`. */
interface PrintedCode {
  /** The printed line, its first group the code. */
  line: string
  /** How many times a loop prints it; 0 — not known. */
  runs: number
  /** Printed by a part in the background: its place among the others is not known. */
  aside: boolean
}

export interface ShellCommand {
  steps: ShellStep[]
  codes: PrintedCode[]
}

type Separator = '&&' | '||' | ';' | '|' | '&' | ''
interface Token { text: string; after: Separator }
interface Stage { text: string; body?: Chain[]; runs: number; maybe: boolean; not: boolean }
interface Pipe { stages: Stage[]; op: Separator }
interface Chain { pipes: Pipe[]; aside: boolean }

/** Nesting past any command a person or a model writes. */
const MAX_DEPTH = 40

const HEREDOC = /<<(-?)[ \t]*(?:'([^'\n]+)'|"([^"\n]+)"|\\?([\w.-]+))/y

/** Moves over a command's text one piece at a time: a character, a quoted text, a `(…)` or a heredoc's body. */
class Reader {
  /** The heredocs whose bodies begin at the next new line. */
  private awaited: { word: string; tabs: boolean }[] = []
  private readonly ends = new Map<number, number>()
  private unclosed = 0

  constructor(readonly text: string) {}

  /** Where the piece at `at` ends. */
  next(at: number, depth = 0): number {
    const { text } = this
    switch (text[at]) {
      case '\\':
        return text.startsWith('\r\n', at + 1) ? at + 3 : at + 2
      case "'":
        return this.closed(at, () => (text[at - 1] === '$' ? this.untilQuote(at + 1, "'", depth) : text.indexOf("'", at + 1) + 1))
      case '"':
        return this.closed(at, () => this.untilQuote(at + 1, '"', depth))
      case '`':
        // PowerShell's line continuation, or bash's command substitution.
        return text[at + 1] === '\n' ? at + 2 : this.closed(at, () => text.indexOf('`', at + 1) + 1)
      case '(':
        return this.closed(at, () => this.untilParen(at + 1, depth + 1))
      case '<':
        return this.heredoc(at)
      case '\n':
        return this.bodies(at)
      case '#':
        return this.isComment(at) ? this.lineEnd(at) : at + 1
      default:
        return at + 1
    }
  }

  isComment(at: number): boolean {
    return this.text[at] === '#' && (at === 0 || /[\s;&|(]/.test(this.text[at - 1]!))
  }

  /** `find` answers 0 for a piece nobody closed: then its first character stands for itself. */
  private closed(at: number, find: () => number): number {
    const known = this.ends.get(at)
    if (known !== undefined) return known
    // Each piece nobody closed is looked for to the text's very end.
    if (this.unclosed > MAX_DEPTH) return at + 1
    const awaited = [...this.awaited]
    const found = find()
    if (found === 0) {
      this.awaited = awaited
      this.unclosed += 1
    }
    const end = found === 0 ? at + 1 : found
    this.ends.set(at, end)
    return end
  }

  private untilQuote(from: number, quote: string, depth: number): number {
    const { text } = this
    for (let at = from; at < text.length; ) {
      if (text[at] === quote) return at + 1
      if (text[at] === '\\') at += 2
      else if (quote === '"' && text[at] === '$' && text[at + 1] === '(' && depth < MAX_DEPTH) at = this.next(at + 1, depth)
      else at += 1
    }
    return 0
  }

  private untilParen(from: number, depth: number): number {
    if (depth > MAX_DEPTH) return 0
    for (let at = from; at < this.text.length; at = this.next(at, depth)) if (this.text[at] === ')') return at + 1
    return 0
  }

  private heredoc(at: number): number {
    if (this.text.startsWith('<<<', at)) return at + 3
    HEREDOC.lastIndex = at
    const found = HEREDOC.exec(this.text)
    if (found === null) return at + 1
    this.awaited.push({ word: (found[2] ?? found[3] ?? found[4])!, tabs: found[1] === '-' })
    return at + found[0].length
  }

  private bodies(at: number): number {
    let end = at + 1
    for (const { word, tabs } of this.awaited.splice(0)) {
      for (let line = end; line < this.text.length; line = this.lineEnd(line) + 1) {
        const text = this.text.slice(line, this.lineEnd(line)).replace(/\r$/, '')
        if ((tabs ? text.replace(/^\t+/, '') : text) !== word) continue
        end = this.lineEnd(line) + 1
        break
      }
    }
    return end
  }

  private lineEnd(at: number): number {
    const end = this.text.indexOf('\n', at)
    return end === -1 ? this.text.length : end
  }
}

function tokensOf(command: string): Token[] {
  const reader = new Reader(command)
  const tokens: Token[] = []
  let text = ''
  const push = (after: Separator) => {
    if (text.trim() !== '') tokens.push({ text: text.trim(), after })
    text = ''
  }
  for (let at = 0; at < command.length; ) {
    const char = command[at]!
    const next = reader.next(at)
    const pair = command.slice(at, at + 2)
    if (pair === '&&' || pair === '||') {
      push(pair)
      at += 2
    } else if (char === '|') {
      push('|')
      at += pair === '|&' ? 2 : 1
    } else if (char === '&' && !/[<>]/.test(command[at - 1] ?? '') && command[at + 1] !== '>') {
      push('&')
      at += 1
    } else if (char === ';' || char === '\n') {
      push(';')
      at = next
    } else {
      if (!reader.isComment(at)) text += /^[\\`]\r?\n/.test(command.slice(at, at + 3)) ? ' ' : command.slice(at, next)
      at = next
    }
  }
  push('')
  return tokens
}

const wordOf = (text: string): string => /^\S+/.exec(text)?.[0] ?? ''

/** How many times `for i in 1 2 3` goes round; 0 — not told by its words. */
function roundsOf(head: string): number {
  const words = /^for\s+\S+\s+in\s+(.+)$/s.exec(head)?.[1]?.trim()
  if (words === undefined) return 0
  const range = /^(?:\$\(seq\s+(?:(\d+)\s+)?(\d+)\)|\{(\d+)\.\.(\d+)\})$/.exec(words)
  if (range !== null) return Math.max(0, Number(range[2] ?? range[4]) - Number(range[1] ?? range[3] ?? 1) + 1)
  return /[$`*?[{]/.test(words) ? 0 : words.replace(/'[^']*'|"[^"]*"/g, 'x').split(/\s+/).length
}

class Parser {
  private at = 0
  /** The separator after the last stage read. */
  private after: Separator = ''

  constructor(private readonly tokens: Token[], private readonly depth: number) {}

  chains(until: readonly string[] = []): Chain[] {
    const chains: Chain[] = []
    while (this.at < this.tokens.length && !until.includes(wordOf(this.tokens[this.at]!.text))) chains.push(this.chain())
    return chains
  }

  private chain(): Chain {
    const pipes: Pipe[] = []
    let op: Separator = ''
    do {
      const stages = [this.stage()]
      while (this.after === '|' && this.at < this.tokens.length) stages.push(this.stage())
      pipes.push({ stages, op })
      op = this.after
    } while ((op === '&&' || op === '||') && this.at < this.tokens.length)
    return { pipes, aside: op === '&' }
  }

  private stage(): Stage {
    const token = this.tokens[this.at]!
    const not = /^!\s/.test(token.text)
    const text = not ? token.text.slice(1).trim() : token.text
    const stage = { runs: 1, maybe: false, not }
    const word = wordOf(text)
    const opened = (rest = text.slice(word.length)) => this.rest(rest, token.after)
    switch (word) {
      case '{': {
        opened()
        const body = this.chains(['}'])
        return { ...stage, body, text: this.close() }
      }
      case 'for':
      case 'select': {
        this.at += 1
        const body = this.body()
        return { ...stage, body, runs: roundsOf(text), text: this.close() }
      }
      case 'while':
      case 'until': {
        opened()
        const condition = this.chains(['do'])
        return { ...stage, body: [...condition, ...this.body()], runs: 0, maybe: true, text: this.close() }
      }
      case 'if': {
        opened()
        const body = this.chains(['then'])
        for (let next = this.word(); next === 'then' || next === 'elif' || next === 'else'; next = this.word()) {
          this.open()
          body.push(...this.chains(['then', 'elif', 'else', 'fi']))
        }
        return { ...stage, body, maybe: true, text: this.close() }
      }
      case 'case':
        while (this.at < this.tokens.length && this.word() !== 'esac') this.at += 1
        return { ...stage, text: this.close() }
    }
    this.at += 1
    this.after = token.after
    if (!text.startsWith('(') || this.depth >= MAX_DEPTH) return { ...stage, text }
    const end = new Reader(text).next(0)
    return end === 1 ? { ...stage, text } : { ...stage, body: chainsOf(text.slice(1, end - 1), this.depth + 1), text: text.slice(end) }
  }

  private body(): Chain[] {
    if (this.word() !== 'do') return []
    this.open()
    return this.chains(['done'])
  }

  private word(): string {
    return wordOf(this.tokens[this.at]?.text ?? '')
  }

  /** Steps past the keyword the token begins with, to the command after it. */
  private open(): void {
    const { text, after } = this.tokens[this.at]!
    this.rest(text.slice(wordOf(text).length), after)
  }

  private rest(text: string, after: Separator): void {
    if (text.trim() === '') this.at += 1
    else this.tokens[this.at] = { text: text.trim(), after }
  }

  /** The end of a compound command: what stands after its last word, such as a redirect. */
  private close(): string {
    const token = this.tokens[this.at]
    this.at += 1
    this.after = token?.after ?? ''
    return token === undefined ? '' : token.text.slice(wordOf(token.text).length).trim()
  }
}

function chainsOf(command: string, depth: number): Chain[] {
  return new Parser(tokensOf(command), depth).chains()
}

/** Commands whose failure nobody has in mind: a chain that failed did not fail on them. */
const TRIVIAL = /^(?:cd|pushd|popd|export|set|source|\.|mkdir|echo|printf|sleep|true|:|wait|tail|head|cut|cat|tee|date|select-object|[A-Za-z_]\w*=[^\s$`]*$)(?=\s|$)/i
/** A cut that leaves a whole end of the output; the first lines of `npm run` are its own. */
const CUTS = /^(?:tail|head|cut|select-object|select)(?=\s|$)/i
const FEW_LINES = /^head\s+(?:-n\s*|-)[0-5](?=\s|$)/
const PASSES_ON = /^(?:tee|cat)(?=\s|$)/
const TO_FILE = /(?<![0-9&>])(?:1|&)?>{1,2}(?![&>])/

const worse = (a: Shown, b: Shown): Shown => (a === 'hidden' || b === 'hidden' ? 'hidden' : a === 'cut' || b === 'cut' ? 'cut' : 'whole')

/** What the stages after a command in its pipe leave of its output: one cut is a cut, two or any filter hide it. */
function leftBy(stages: readonly Stage[]): Shown {
  let shown: Shown = 'whole'
  for (const { text, body } of stages) {
    if (body !== undefined || writesFile(text)) return 'hidden'
    if (PASSES_ON.test(text)) continue
    if (!CUTS.test(text) || FEW_LINES.test(text) || shown === 'cut') return 'hidden'
    shown = 'cut'
  }
  return shown
}

const writesFile = (text: string): boolean => TO_FILE.test(text.replace(/'[^']*'|"(?:\\.|[^"\\])*"/g, '""'))

/** The exit code of the last command, of the first of the last pipe, and PowerShell's of the last program. */
const CODE = /^(?:\$\?|\$\{\?\}|\$\{PIPESTATUS\[(?:0|@|\*)\]\}|\$LASTEXITCODE\b)/
const EXPANSION = /^\$(?:\{[^}]*\}|\w+|[@*#!$-])/

/** The line `echo "exit $?"` prints, and whose code it is: that of a pipe's first stage or of its last; `null` — no such print. */
function printOf(text: string): { line: string; first: boolean } | null {
  const said = /^(?:echo|write-output|write-host)\s+(?:-[neE]+\s+)*(.*)$/is.exec(text)?.[1] ?? (text.includes('$LASTEXITCODE') && /^["$]/.test(text) ? text : undefined)
  if (said === undefined) return null
  let line = ''
  let first: boolean | undefined
  let quote = ''
  for (let at = 0; at < said.length; ) {
    const rest = said.slice(at)
    const char = said[at]!
    const code = quote === "'" ? null : CODE.exec(rest)
    const found = code ?? (quote === "'" ? null : EXPANSION.exec(rest))
    if (found !== null) {
      line += code === null ? '.*' : first === undefined ? '(\\d+)' : '\\d+'
      if (code !== null) first ??= !code[0].includes('?')
      if (/[@*]/.test(code?.[0] ?? '')) line += '(?: \\d+)*'
      at += found[0].length
    } else if (quote === '' ? char === '"' || char === "'" : char === quote) {
      quote = quote === '' ? char : ''
      at += 1
    } else if (quote !== "'" && (char === '`' || rest.startsWith('$('))) {
      line += '.*'
      at = new Reader(said).next(char === '`' ? at : at + 1)
    } else if (quote === '' && /[<>]/.test(char)) {
      line = line.replace(/\d$/, '')
      break
    } else if (quote === '' && /\s/.test(char)) {
      line += ' '
      at += /^\s+/.exec(rest)![0].length
    } else {
      at += char === '\\' && quote !== "'" ? 1 : 0
      line += (said[at] ?? '').replace(/[.*+?^${}()|[\]\\/]/, '\\$&')
      at += 1
    }
  }
  return first === undefined ? null : { line: line.trim(), first }
}

/** Where a redirect begins: the number before it is its own only as a word (`src/test2>log`). `<(…)` alone is an argument. */
const REDIRECT = /(?:(?<!\S)(?:\d+|\*)|&)?(?:<<<|<<-?|<>|<&|<(?!\()|>>|>&|>\||>(?!\())/y

/** A step's text as a person would type it: without its redirects, one space between words, quoted text as it is. */
export function runText(text: string): string {
  const reader = new Reader(text)
  let shown = ''
  for (let at = 0; at < text.length; ) {
    REDIRECT.lastIndex = at
    const redirect = REDIRECT.exec(text)
    if (redirect !== null) {
      at = targetEnd(text, reader, at + redirect[0].length)
      if (!/\s$/.test(shown)) shown += ' '
      continue
    }
    const next = reader.next(at)
    shown += /\s/.test(text[at]!) ? (/\s$/.test(shown) ? '' : ' ') : text.slice(at, next)
    at = next
  }
  return shown.trim()
}

/** Where the word a redirect points at ends: a file, a descriptor or a `>(…)`. */
function targetEnd(text: string, reader: Reader, from: number): number {
  let at = from
  while (/\s/.test(text[at] ?? '')) at += 1
  if (/^[<>]\(/.test(text.slice(at, at + 2))) return reader.next(at + 1)
  while (at < text.length && !/[\s<>]/.test(text[at]!)) at = reader.next(at)
  return at
}

/** What stands around a list of chains. */
interface Around {
  exit?: StepExit
  shown: Shown
  ran: ShellStep['ran']
  runs: number
  aside: boolean
}

/** An assignment of a command's output: `out=$(npm test 2>&1)`. */
const SUBSTITUTED = /^[A-Za-z_]\w*="?\$(?=\()/

class Walk {
  readonly steps: ShellStep[] = []
  readonly codes: PrintedCode[] = []
  private chains = 0

  list(chains: readonly Chain[], around: Around, depth: number): void {
    for (const [index, chain] of chains.entries()) {
      const next = chains[index + 1]?.pipes[0]?.stages[0]?.text
      const last = index === chains.length - 1
      const waited = !chain.aside || chains.slice(index + 1).some((each) => each.pipes.some((pipe) => /^wait\b/.test(pipe.stages[0]!.text)))
      const print = last || chain.aside || next === undefined ? null : printOf(next)
      const exit = chain.aside ? undefined : print === null ? (last ? around.exit : undefined) : { by: this.codes.length, alone: true }
      const aside = around.aside || chain.aside
      if (print !== null) this.codes.push({ line: print.line, runs: around.runs, aside })
      this.chain(chain, { ...around, exit, aside, ran: waited ? around.ran : 'maybe' }, print?.first === true, depth)
    }
  }

  /** `first` — the exit is that of the last pipe's first stage, not of its last. */
  private chain({ pipes }: Chain, around: Around, first: boolean, depth: number): void {
    const number = this.chains++
    const told = pipes.every(({ op }) => op !== '||')
    const passes = pipes.map(({ stages }) => stages.at(-1)!.body === undefined && TRIVIAL.test(stages.at(-1)!.text))
    for (const [index, { stages }] of pipes.entries()) {
      const before = pipes.slice(1, index + 1).some(({ op }) => op === '||') ? 'maybe' : passes.slice(0, index).every(Boolean) ? 'sure' : 'chain'
      const alone = around.exit?.alone === true && pipes.every((pipe, other) => passes[other] || other === index || pipe.stages.at(-1)!.body === undefined)
      const exit = told && around.exit !== undefined ? { by: around.exit.by, alone } : undefined
      const teller = first && index === pipes.length - 1 ? 0 : stages.length - 1
      for (const [place, stage] of stages.entries()) {
        const inside: Around = {
          ...around,
          exit: place === teller && !stage.not ? exit : undefined,
          shown: worse(around.shown, worse(writesFile(stage.text) ? 'hidden' : 'whole', leftBy(stages.slice(place + 1)))),
          ran: around.ran === 'maybe' || before === 'maybe' ? 'maybe' : before === 'chain' ? 'chain' : around.ran,
        }
        const heard = !first || index < pipes.length - 1 || place === teller
        this.stage(stage, inside, { chain: number, stops: heard && !passes[index] }, depth)
      }
    }
  }

  private stage({ text, body, runs, maybe }: Stage, around: Around, place: Pick<ShellStep, 'chain' | 'stops'>, depth: number): void {
    if (body !== undefined) {
      const { exit, ...rest } = around
      // A chain before a group is out of sight inside it: only an exit code tells that the group ran.
      const ran = maybe || (around.ran === 'chain' && exit?.by !== 'command') ? 'maybe' : 'sure'
      this.list(body, { ...rest, ...(exit !== undefined && runs === 1 && !maybe && { exit }), ran, runs: around.runs * runs }, depth)
      return
    }
    const opened = SUBSTITUTED.exec(text)
    if (opened !== null && depth < MAX_DEPTH) {
      const from = opened[0].length
      const end = new Reader(text).next(from)
      if (/^"?$/.test(text.slice(end))) {
        this.stage({ text: '', body: chainsOf(text.slice(from + 1, end - 1), depth + 1), runs: 1, maybe: false, not: false }, { ...around, shown: 'hidden' }, place, depth + 1)
        return
      }
    }
    if (text === '') return
    const { exit, shown, ran, runs: times } = around
    this.steps.push({ text, ...(exit !== undefined && { exit }), shown, ran, runs: times, ...place })
  }
}

/** The simple commands of a shell command, in order, and the exit codes it prints of them. */
export function shellSteps(command: string): ShellCommand {
  const walk = new Walk()
  walk.list(chainsOf(command, 0), { exit: { by: 'command', alone: true }, shown: 'whole', ran: 'sure', runs: 1, aside: false }, 0)
  return { steps: walk.steps, codes: walk.codes }
}

/**
 * The codes a command printed, by their index: the worst of a loop's; `null` — not found, or not as many as it prints.
 * Codes printed with the same words go by their order, and by their order only where nothing ran in the background.
 */
export function printedCodes({ codes }: ShellCommand, output: string): (number | null)[] {
  const found: (number | null)[] = codes.map(() => null)
  for (const line of new Set(codes.map((code) => code.line))) {
    const own = codes.flatMap((code, index) => (code.line === line ? [{ ...code, index }] : []))
    const printed = [...output.matchAll(new RegExp(`^[ \\t]*${line}[ \\t]*\\r?$`, 'gm'))].map((match) => Number(match[1]))
    if (own.some(({ runs }) => runs === 0) || printed.length !== own.reduce((sum, { runs }) => sum + runs, 0)) continue
    if (own.length > 1 && own.some(({ aside }) => aside) && printed.some((code) => (code === 0) !== (printed[0] === 0))) continue
    let at = 0
    for (const { runs, index } of own) found[index] = Math.max(...printed.slice(at, (at += runs)))
  }
  return found
}
