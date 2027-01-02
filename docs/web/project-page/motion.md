# The project page: motion

How a change of the chain shows on screen: the beats of a change, the glide of a new order, the running group "Under way" and the flight of a task from the backlog. With reduced motion nothing moves, in all of them. The rows, the drag and the landing themselves are in `chain-and-backlog.md`.

## Motion of changes

`web/src/ui/motion.ts`, `web/src/pages/useChainMotion.ts`.

- **Data changes at once**; the motion only marks the change and plays only while the page is visible (`visibilityState`). With reduced motion no leaving copies are drawn either.
- **The last frame seen.** The page keeps the last frame the user saw per project and view — the chain, the parents, each machine's view (`ChainList`'s `machine`) — in memory, across page switches, and on return plays the net change since it: a task that came and went out of sight is not shown.
- **A switch of the view** is a filter, not a change of the chain (BTN-1577): the rows swap at once, a motion still playing in the view left ends with it (`Play.view`), and a lead card that mounts in the switch's render (`useSwitched`) shows its action field open and its line whole (`block__now--still`, `screen__line--still`, `still` of `ActionScreen`/`Typed`), taken at mount so a later line still types in.

### Beats

A **beat** is one step of a change's motion; beats go in turn, `--motion-step` (0.25 s, `STEP_MS`) apart (BTN-1613):

1. a finished task gets a check;
2. a running one let go takes its own frame back (the part beat, after the check is drawn, `STAMP_MS`);
3. a leaving one folds away in a step — a closed one up into the archive line, whose count bumps; the copy slides under the milestone line, which has the page's background;
4. new ones unfold;
5. the taken one gets its frame drawn around in a step and its lamp and cache ring (or ▶) light up. It grows into the lead tier only on its own beat (its size, background, title and action field wait for `--beat-take`) and types its action once the frame is drawn (`delay` of `ActionScreen`/`Typed`), so it does not look current before the previous task has closed.

A change that comes mid-motion plays alongside it (`stageOf`): running marks and leaving copies live to their own end, a block can carry marks of several motions, each mark with its own delay (`--beat-enter`, `--beat-finish`, `--beat-take`).

### Many changes at once

- More than five entries and exits at once — no beats: a line "While you were away: …" for 6 s that unfolds and folds back by height, so the list slides rather than jumps, and a soft glow on the new tasks. The line's counts are full, the tasks under a folded milestone included; the glow is only on the ones in sight.
- A key prefix gone from the chain while another came is a tracker switch (BTN-1200): its tasks were renamed, not gone and new, so they are in no count and the line, shown whatever the number, says the project moved and names the new keys and the old.

## The glide of a new order (BTN-1612)

`useRowGlide`, `reorderShifts` in `web/src/ui/reorder.ts`. A new order from the server — another tab's or the phone's drop, a rule, a failed drop sent back, a lane taking a row that joins no group — glides.

- After each render the rows on screen before and after whose place among themselves changed start where they stood and glide to `translate: none` in `--motion-fast` (0.15 s, `FAST_MS`), at once, with no beat. The rows out of the longest run that kept its order (the one that moved; of two that swap, the one going up) pass over the others.
- A row that came or went, or only moved because one did, keeps its own motion (enter, leave, the archive fold), so a done task's rows still rise by the fold of its copy.
- A move into the running group or out of it is the group's step instead (below), and so is every row it pushes in that render.
- Nothing glides for two settles after a drop (`held` of `useChainDrag`, whose drop has its own glide) or in the render that switches the view. With a card in hand the other rows glide to a new order; the card itself (`carried`) is moved by the pointer alone (BTN-2232).

## Sizes, folds and what stands under them (BTN-2232)

Whatever opens, folds or grows in the chain moves everything under it with it, frame by frame, and the pressed line stays under the pointer. Every height has one owner:

| What changes | Owner |
| --- | --- |
| A row's tier, its title's lines, its chips | `web/src/pages/useRowSizes.ts`: from the size the row was painted with to the new one, in a step |
| The archive, a milestone, "Show 16 more", "Add action" after a landing | `web/src/pages/useFolds.ts` |
| A stop put, taken away or being chosen | `web/src/pages/useStopSlide.ts` |
| The action field as it comes | `action-open` in `chain.css`, told by `measure` of `useRowSizes.ts` once a field: one a new row brings stands open (`--field-open`) and counts in the height the row grows to; one that comes to a row still growing waits for the end of that (`--field-delay`); one that replaces the line "starting" of a narrow row opens from that line's height (`--field-from`), so the row only grows (BTN-2291) |
| The action field of a session that has stopped | `useClosing` in `ChainRow.tsx`: the field stays for its fold (`block__now--closing`, `inert`), then goes |
| A milestone open only for a ghost | `useGhostSections` in `useFolds.ts`; the ghost in it stands whole and has no motion of its own |
| The page's scroll when the chain gets shorter | `web/src/pages/useKeptScroll.ts`, called after every hook that moves the rows. It reads the scroll as the commit begins, not in the render: a long render takes several frames, and a page scrolled up in them would be thrown back. Only a class component gets that moment, so the hook returns an element, and the list has to render it. A commit of "Collapse" (the hook's `collapses` counts the presses) it leaves as it is: there the page was scrolled up on purpose, to hold the pressed button |
| The frame "Under way" with a row fewer | `place` in `useRowGlide.ts`: it closes by its distance to the rows, which are still moving |

- `web/src/ui/slide.ts` is the slide the folds and the stops share: a block opens or shuts by its margin and a clip, and a slide that comes mid-way goes on from where the block is. A press during a fold therefore turns it back with no jump.
- A folding section stays in the state until its rows are out of sight (`folding`), while its line already reads as a folded one.
- An action field already open, and a line already typed, never play again when their row moves in the list.

**Traps**, each of them a jump that was there:

- React moves a row's element in the DOM when the order changes, and a moved element loses its CSS transitions and starts its CSS animations again. What must survive a new order is a script animation (`element.animate`).
- A CSS transition towards a target that itself moves lags behind and ends in a jump: animate the distance to the target instead.
- A lone keyframe without `offset: 0` is the end of the animation, not its start.
- A grid's `gap` comes whole with a new line, whatever the line's height: a line that slides in carries its own margin.
- A flex item with `height: 0` stops at its content's height until it has `min-height: 0`.
- A row returned bare in one render and inside a `Fragment` in the next is mounted anew: `ChainList` always wraps it in a `Fragment` with the row's key.
- State set in an effect leaves one render in between. A section missing from that render alone is mounted anew, so the arrival exists from the very render that brings the task (`useArrival`).
- Two hooks that animate the margin of one row fight, the later one taking the first one's margin for a change: `useStopSlide` goes before `useRowSizes`, which reads the resting margin (`restingTop`).
- The line of the next milestone is one element that changes its name, so a fold cancels the animations it holds at its commit.
- A rule on all children of a marked row (`.block--enter > *`) replaces the animation a child has of its own, and once the mark is off the child's own one starts from the beginning: the action field, long open, shut and opened again 1.4 s after its row came (BTN-2291). Such a rule leaves out a child that has its own animation.
- At the bottom of the page a commit that makes the chain shorter loses scroll at once: a hook reads the layout before the animations hold the old height, and the browser cuts `scrollTop` to the shorter page.
- WebKit and Firefox do not animate to an auto height (`interpolate-size`): a section opens through `slide`, not through a CSS `height`.
- In WebKit a running transition of a registered property (`--fill` of the action field) holds the element's height against its own CSS animation, so a field that opens or folds has `transition: none`.

## The running group "Under way" (BTN-1613)

`web/src/ui/runningGroup.ts`, `web/src/pages/useRowGlide.ts`. Two running tasks and more — **lanes** of different machines, each a chain's own run of tasks on one machine — share one frame instead of a frame each.

- **Members.** The first unbroken run of rows a lane holds in the first section that has one, a question or an error included; a milestone's line between running rows parts them. A fix of main or a carry that runs is a member like any running task, the fix on whatever lane it took (BTN-2291), from the start of its launch until its merge has landed. A task that stands at the head — interrupted by the fix, or current on a paused lane (`halted`) — is not, and stands right under the frame with its own (`underWayFirst`, BTN-1617): when main goes red its row parts and the fix's joins, when the fix lands the fix parts for the archive and the task joins again once its session runs. The server's order is not changed by this layout; a drop still lands below them all. One running task keeps its own frame and no caption.
- **The frame** is `.chain__group`, a layer of the list placed over its rows' rects after each render and each frame of a glide, with the caption "Under way" as a pill on its top edge (BTN-1715). The frame paints the group's fill, its `::before` the line and the halo, and the layer's mask cuts a gap as wide as the caption (`--caption-width`, measured in `place`) out of the top edge, so the halo does not show over the pill's rounded ends (BTN-1624). Its edge takes the colour of the state that needs the user most — error (or a limit) over a question over work (`groupTone`, the lamps, not the tracker's question label). Its rows have no frame or fill of their own, a thin line between them (`block--grouped`, `block--group-first|inner`).
- **Joining.** A row comes in when a lane takes it, from below the locked rows too: on the take beat it glides to its place in a step (FLIP on `translate`, the rows it passes gliding with it) holding its own frame (`block--join`; the one row the group forms around, `block--merge`), and in the next step that frame melts into the line.
- **Parting.** A row its lane lets go (stop after the turn) takes its own frame back on the part beat (`block--part`) and glides to its place in the queue a step later, the frame held around it until then; a done one does the same after its check, then folds into the archive. When one row is left, the shared frame fades and its own comes back in the same step (`block--solo`). `moveDelay` and `regroups` (`motion.ts`) say when each row moves.
- **Back on a view** whose group changed out of it (BTN-1672: a machine's view switched to "All machines" after a lane took a task), the net change still marks its rows, but no row glides: the places on record are the view left's, and a row would fly in from where it stood there.

## The flight from the backlog

`web/src/pages/useArrival.ts`, `Flight.tsx`. The ghost of the landing is in `chain-and-backlog.md`.

- The ghost, in the size of the tier it will take, grows open and folds shut by height, and a milestone it unfolds slides open and shut with the ghost in it, instead of appearing at once. A task that has entered the chain replaces its ghost at once; the 250 ms linger is only for a preview abandoned without a move, after which a milestone the ghost had opened folds back (`useRevealed`).
- On the press the backlog row slides straight left out of the panel, fading, and folds (`.backlog__row--leaving`; the panel keeps a copy of it until then, should the chain take the task sooner). Once it has gone and the task is in the chain, a copy enters at the height of its block from behind the side column (`.flight` stands under `.project__side`) and slides straight left onto it, fading in, so it does not pop up out of nowhere when the column is closed or another card is opened meanwhile; then the block is marked for a moment.
- The flight's horizontal transform and opacity run through Web Animations, apart from the tracking shell (`.flight-track`), so React renders cannot stall the horizontal motion. The shell follows the destination during scrolling and layout changes, writing its geometry only when it changes. `Project` memoizes `chainBlocks` by snapshot and project, so local preview and arrival changes do not rebuild the archive.
- A locked blocker's "Into the chain" flies nothing: once the task is in the chain its own row slides from where it stood to its place over `--motion-step` and is marked.
- On a narrow screen (≤760 px) the panel covers the chain, so there is no flight, ghost or mark: the panel stays open for the next task and a toast leads to the one that went (`chain-and-backlog.md`, "Sent from a phone"). The browser check and motion frames of the wide screen are in `docs/verified/page.md` (BTN-515).

The fake states: `?chain=close|handover|reorder|group|fixGroup|fixLane` in `docs/web/fake-states/chain-states.md`.
