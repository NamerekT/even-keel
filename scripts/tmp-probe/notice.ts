// TEMPORARY (BTN-2690): a job's log is closed to us, its annotations are public.
const PIECE = 3_800

export function notice(title: string, text: string): void {
  for (let at = 0, part = 1; at < text.length && part <= 3; at += PIECE, part++) {
    const piece = text.slice(at, at + PIECE).replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A')
    process.stdout.write(`::notice title=${title} ${part}::${piece}\n`)
  }
}
