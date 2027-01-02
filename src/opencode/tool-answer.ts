/** What Tally reads of a call's answer, in place of the answer itself: its size and the start of a failed shell's. */
export function answerOf(chars: number | null, exit: number | null, head: string | null): Record<string, unknown> {
  return { output: chars ?? 0, ...(exit === null ? {} : { exitCode: exit }), ...(head === null ? {} : { outputHead: head }) }
}
