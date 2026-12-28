import { formsOf, openRunStart, partialStart, replaced, runEnd, runsOn, spansOf, type Form } from './forms.js'

/**
 * The session's launch key (BTN-2077): `ek-secret` asks the service for a secret's value with it. Neither name holds
 * KEY, SECRET or TOKEN: Codex keeps such variables out of its commands' environment.
 */
export const RUN_KEY_ENV = 'EVEN_KEEL_RUN_PASS'
/** The path of `ek-secret`, run as `node "$EVEN_KEEL_EXEC" exec -- <command>`. */
export const EXEC_ENV = 'EVEN_KEEL_EXEC'
/** The service's route `ek-secret` asks: `{key, name}` → `{value}`. */
export const SECRET_USE_PATH = '/api/secrets/use'

/** `{{secret:<name>}}` in an argument of `ek-secret exec`; the name as `secret_request` takes it. */
const PLACEHOLDER = /\{\{secret:([A-Za-z0-9._-]{1,64})\}\}/g

/** The secrets' names the arguments use, each once, in order. */
export function secretNames(args: readonly string[]): string[] {
  return [...new Set(args.flatMap((arg) => [...arg.matchAll(PLACEHOLDER)].map((match) => match[1]!)))]
}

/** The arguments with each placeholder replaced by its value; every name of `secretNames` must have one. */
export function substitute(args: readonly string[], values: ReadonlyMap<string, string>): string[] {
  return args.map((arg) => arg.replace(PLACEHOLDER, (_, name: string) => values.get(name)!))
}

/** What stands in the output in place of a value. */
export const maskOf = (name: string): string => `[secret:${name}]`

/** A base64 run is held whole while no longer than this: a value found further on masks all of it. */
const RUN_HELD = 64 * 1024

const bytesOf = (text: string): string => Buffer.from(text, 'utf8').toString('latin1')

/**
 * Takes a stream's bytes and gives them back with every value of `values` replaced by its mask, in each of its forms
 * (`formsOf`) and split between chunks too: the text is held as latin1, a char a byte, so a value is matched by its
 * UTF-8 bytes and a binary output passes untouched. What could start a value waits for the next chunk or `end`, and so
 * does a base64 run not yet ended.
 */
export class Scrubber {
  private held = ''
  /** What is held ends with a base64 run that may still go on. */
  private running = false
  /** Inside a base64 run that was masked before its end came. */
  private masking = false
  private readonly forms: Form[]
  private readonly encodes: boolean

  constructor(values: ReadonlyMap<string, string>) {
    this.forms = [...values].flatMap(([name, value]) => formsOf(value, bytesOf(maskOf(name)), { raw: bytesOf }))
    this.encodes = this.forms.some((form) => form.base64)
  }

  push(chunk: Buffer): Buffer {
    const incoming = chunk.toString('latin1')
    // While the run goes on nothing more can be let go, and reading it anew at each chunk would cost its square.
    if (this.running && runsOn(incoming) && this.held.length + incoming.length <= RUN_HELD) {
      this.held += incoming
      return Buffer.alloc(0)
    }
    let text = this.held + incoming
    if (this.masking) {
      text = text.slice(runEnd(text, 0))
      this.masking = text === ''
    }
    const spans = spansOf(text, this.forms)
    let cut = partialStart(text, this.forms)
    this.running = false
    if (this.encodes) {
      const run = openRunStart(text)
      const last = spans.at(-1)
      if (text.length - run <= RUN_HELD) {
        this.running = run < text.length
        cut = Math.min(cut, run)
      } else if (last?.base64 === true && last.end === text.length) {
        this.masking = true
        cut = text.length
        // The characters before a part found later may hold bits of the value.
      } else cut = Math.max(0, cut - 4)
    }
    cut = spans.find((span) => span.start < cut && span.end > cut)?.start ?? cut
    this.held = text.slice(cut)
    return Buffer.from(replaced(text, spans, cut), 'latin1')
  }

  end(): Buffer {
    const rest = replaced(this.held, spansOf(this.held, this.forms))
    this.held = ''
    this.running = false
    this.masking = false
    return Buffer.from(rest, 'latin1')
  }
}
