# The project page: action blocks in the chain (BTN-980)

A stop of the chain is a wire across the whole list with a small label on it, never a card: it must read neither as a task nor as a milestone's line. What a stop does is in [`../../chain/stops.md`](../../chain/stops.md).

## The row

`web/src/pages/ChainStop.tsx`, `chainStop.css`.

- **A row of the list.** `withStops` (`web/src/ui/chainStops.ts`) puts each stop into the chain's rows as a block with the id `stop:` and its own id, so the drag, the sections and the motion take it as any row; `isTaskRow` is what the numbers, the counts and the numbering go by. Only the chain's main list has them.
- **The label**: "Stop the chain", a timed one with "until tomorrow, 09:00" as a segment of its own, a press on which changes the time. No number, lamp or key. Neutral; yellow only when the chain stands at it, with "The chain stands" and how much is left. On a phone the label takes two lines.
- **The rails** of links and families run through the row unbroken (`Rails`).
- **The cross** slides out at the right as the row is pointed at, the wire giving way by as much; on a touch screen it is always there. It removes at once, with no question.
- **The run strip** of the head says "stands until 09:00" while the chain stands at a timed stop, "until 09:00" or shorter where that does not fit ([`head.md`](head.md), "A wait with a known time says it"), the whole of it in the tip.

## Putting one

- **The gap** between two rows draws a wire with "+ Action" while pointed at; the rows move only on the press. There is none above a running task, next to a stop, during a drag or while a choice is open (`stopGaps`), nor on a touch screen.
- **A milestone's bottom row** has "Add action" beside "Add task", and alone on a tracker without the latter; it puts the stop at the end of the milestone and is gone while the milestone ends in a stop. On a phone it is the only way in.
- **The choice** opens in place (`StopChooser`, `useStopChoice`), one at a time: "Stop the chain" is put by one press, "Stop until…" opens the day and the time, tomorrow 09:00 at first. Enter or the button puts it, Escape or the cross closes it; a time already over is an error under the field. The chain knows nothing of it until it is put.
- **The slide**: the choice, a stop put and one taken away move the rows under them in one step instead of a jump (`useStopSlide`, BTN-2232).

## The drag

A stop is dragged as a task, under the same limit of the running rows. `placeAt` turns the place it was let go at into an anchor: the task below it, or the end of the milestone above when it is the last there. A task dragged across a stop leaves the stop where it is seen, so the drop also sends the anchors that changed (`stopMoves`).
