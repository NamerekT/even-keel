# A movement as one sheet, many cases as one picture (BTN-2212)

Two tools of the sessions' browser ([browser.md](../browser.md)) that answer with a sheet of captioned pictures and a few numbers: `tab_motion` shows what is odd in an animation, `tab_grid` shows one address in many sizes, themes and languages. Both sheets are drawn by `src/browser/sheet.ts`.

## `tab_motion`

`{start?, again?, on?, ms?, tab?}`: the one step that starts the movement, the steps back to before it, the element to show, how long to watch from its beginning (1 s by default, 5 s at most). Without `start` it watches what moves already.

### The numbers

A recorder in the page (`motion-page.ts`) collects them, `motion-facts.ts` puts them into words. Time 0 is the input, or the first movement where there was none.

| Said | From | When it is said |
| --- | --- | --- |
| what moved and when | `document.getAnimations()` in each frame; an element whose style, content or scroll a script changed in 3 or more frames | always |
| missed frames, the longest and the script that held it | the times of the frame callbacks, `long-animation-frame` | a gap of 50 ms or more; short skips once they are a fifth of the frames |
| a late start | the input and the first movement | past 100 ms |
| layout shifts: who moved and by how much | `layout-shift`, without what moves itself through the layout and what only went along with its parent | each |
| not finished | the state of each animation at the end | no end, still running, paused, cut off |

- The script that held a frame is the page's, with its file when it has one; the recorder's own callbacks are never named. When nothing else ran, the line says `no script of the page held it`.
- What is in order is one line: `no missed frames, no layout shifts, every movement finished`.
- When only `transform`, `opacity` and `filter` are animated, a held frame is named with the remark that the compositor carries such a movement on: the person sees no jerk, but the page does not answer in that time.
- A canvas or a video is nothing the recorder knows: the answer says that nothing moved, and the pictures still show it.

### The pictures

- **Animations of the browser** (CSS, transitions, `element.animate`) whose elements are still there: after the run copies of them are put on one clock and stopped at the start, the quarters, the keyframes and the ends. The step is not done again. Copies, since the page's own animation moved to and fro would tell the page of its end once more; the layout under them is that of the end of the run.
- **A script's movement**, or an element gone at the end: what the page drew (`Page.startScreencast`), at an even step of 50 ms or more. A picture shown twice is captioned `nothing new drawn`.
- At most 12 frames, fewer when one sheet does not hold them.
- A picture is sized on the sheet in the CSS pixels of what it shows (the whole tab for the screencast, the taken area for the rest), never by its own: on a screen scaled above 100 % it has more of them.

### One run or two

Filming must not spoil the numbers, so by default they come from a run in which nothing is drawn for us. A second run, filmed, is made only for a movement that needs one. It is possible with `again`, with a `reload` as the start and without a start; otherwise the only run is filmed as well, and the answer says so. In a probe on Linux with 4 cores the filming changed nothing: 59–61 frames a second with and without it.

### Passwords

The fields are covered with dots for the whole call by a style of the page (`coverLive`, `in-page.ts`), in a document that opens meanwhile too, and the cover is taken off after it. A field that appears during the call is marked as it comes, so it stays covered after a "show password". A shadow tree attached to an element already on the page is looked for every 100 ms: a field shown in less than that after the attach may be seen.

## `tab_grid`

`{url, cases, steps?}`: up to 12 cases of `{name?, size?, theme?, language?, reducedMotion?, signedIn?}` and the steps of `tab_act` done in each before its picture. The steps name elements by selectors: a ref belongs to one tab.

- **Each case is a context of its own**, closed at its end, 3 at once. It uses none of the caller's tabs and works with none open. A case is a new visitor; `signedIn` gives it a copy of the project's sign-ins, and nothing it does to them comes back.
- **A broken case is a line and an empty cell**, the others go on. A case has 20 s, all of them 45 s; one with no time left is told to be asked for again.
- **A line only for a case with something wrong**: a console error, a failed request, a sideways scroll with the element that sticks out, a step that failed.
- **The sheet** is at most 1560 px a side, the size a model sees without another scaling. A desktop page is drawn 762 px wide, two in a row, and what does not fit goes on to another sheet instead of getting smaller.

**The addresses.** `Browsers.grid` checks the address of the call as `tab_open` does. The contexts are made in `gridOf` (`grid.ts`) and not from the project's own context, so each page gets a guard of its own before its first address (`Gate.addSilent`). A grid asks the person nothing: with `browser.askForeign` on, a foreign site opens in it only while it is open in a tab of the session or allowed for the project; a risky press or a request that sends on one is refused while its question is on ([consent.md](consent.md)).

## Tests

`src/browser/motion*.test.ts`, `sheet.test.ts` and `grid.test.ts`. With `SHEETS=1` they leave their sheets in `.temp/sheets/` for a look by eye.
