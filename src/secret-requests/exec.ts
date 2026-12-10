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

/**
 * Takes a stream's bytes and gives them back with every value of `values` replaced by its mask, a value split between
 * two chunks too: the text is held as latin1, a char a byte, so a value is matched by its UTF-8 bytes and a binary
 * output passes untouched. The last bytes that could start a value wait for the next chunk or `end`.
 */
export class Scrubber {
  private held = ''
  private readonly pairs: [string, string][]
  private readonly keep: number

  constructor(values: ReadonlyMap<string, string>) {
    // The longest first: a value inside a longer one leaves the longer one whole.
    this.pairs = [...values]
      .filter(([, value]) => value !== '')
      .map(([name, value]): [string, string] => [Buffer.from(value, 'utf8').toString('latin1'), Buffer.from(maskOf(name), 'utf8').toString('latin1')])
      .sort(([a], [b]) => b.length - a.length)
    this.keep = Math.max(0, ...this.pairs.map(([value]) => value.length - 1))
  }

  push(chunk: Buffer): Buffer {
    const text = this.scrub(this.held + chunk.toString('latin1'))
    const cut = Math.max(0, text.length - this.keep)
    this.held = text.slice(cut)
    return Buffer.from(text.slice(0, cut), 'latin1')
  }

  end(): Buffer {
    const rest = this.scrub(this.held)
    this.held = ''
    return Buffer.from(rest, 'latin1')
  }

  private scrub(text: string): string {
    let out = text
    for (const [value, mask] of this.pairs) out = out.split(value).join(mask)
    return out
  }
}
