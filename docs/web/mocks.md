# Page: mocks of a screen

## A mock from the page's own components (`npm run mock`, BTN-2673)

A mock shows a new or changed screen before it is built. `npm run mock` builds one out of the page's real components, styles and `dev:fake` data, so its buttons, lists, tips and sheets work as they do on the page. The result is one HTML file that asks nothing of the network.

```sh
npm run mock -- .temp/mock/backups.tsx --check
```

It goes to `.temp/mock/backups.html` (`--out <file.html>` for another place); a build takes 1–2 s, the file is 1–3 MB.

### The command or a snapshot

A snapshot is a saved copy of today's page with the change drawn over it. Nothing in it presses except what the mock writes itself.

| The change | Take |
| --- | --- |
| Only the look: a colour, a size, an order, a text, a sign | a snapshot |
| Something new to press, open, pick, drag or fold | `npm run mock` |
| A shared block that stands in many places | `npm run mock` with a replaced file |
| A phone's layout: sheets, the header, the rail | `npm run mock` |
| A new page | `npm run mock` |

In the trial of December 2026 two mocks of five made from a snapshot were sent back because something in them did not press or was unlike the page: a native `select` in place of ours, buttons that took one machine instead of several, a row that folded with no motion.

### The mock's file

It is a `.tsx` anywhere inside the checkout, best in `.temp/mock/`, and holds only what changes. `web/mock/sample.tsx` is a whole one to start from.

```tsx
import { Card, EmptyState } from '../../web/src/ui/blocks.js'
import { COUNT, mock, times } from '../../web/mock/kit.js'

mock({ copies: ['usual', 'none', 'many'], state: ['ready', 'failed'] }, ({ copies, state }) => (
  <main className="content page">
    <Card title="Copies">{COUNT[copies] === 0 ? <EmptyState>No copies yet</EmptyState> : times(COUNT[copies], (i) => <p key={i}>Copy {i + 1}</p>)}</Card>
  </main>
))
```

- `mock(switches, screen, options)`: each switch is a row of the bar, the usual position first and the worst one last; `screen` draws a position. `COUNT` is `none`, `one`, `usual` (5) and `many` (50).
- **A whole page** is `<App />` of `web/src/App.js` with `at`, a route as `npm run shot` takes it: `mock({ chain: ['ask', 'idle'] }, () => <App />, { at: (picks) => `/p/ABC?chain=${picks.chain}` })`. The states are in [`fake-states.md`](fake-states.md). A change of the address loads the fake anew. `at` without `<App />` still gives the blocks their state and router.
- **A switch named `lang`** with `en` and `ru` turns the page's language; without it the mock is in English.
- **A replaced file.** A folder `<name>.over/` beside the mock holds the mock's own versions of page files at their paths in `web/src`: `backups.over/ui/Select.tsx`, `backups.over/ui/select.css`. Copy the file there and edit the copy; its imports stay as they are, and `web/src` is not touched. The change shows everywhere the block stands, and the bar gets `look`: `mock` or `today`. A file that replaces nothing, or that nothing in the mock uses, stops the build with its name.
- `data-mock` on an element keeps the check to what is inside it: put it on the changed part of a whole page, or the check reports what the page had before too.

### The bar

The mock's own switches come first, then the ones each mock has: `theme` (dark first), `width` (`full`, `1000`, `390`) and `height` (`full`, `640` — a laptop's low window, `420` — a phone with its keyboard open).

At 760 px and narrower the mock behaves as under a finger: `(pointer: …)` and `(hover: …)` of the page are answered by the width, because a frame cannot change the pointer, and scrollbars take no room. So `390` shows a phone's sheets, not a narrow window's menus.

### The check

`--check` walks every mix of the switches (every pair when there are over 400 mixes) and names what breaks and where: text that is cut, sticks out, lies over other text or is under 3:1 against its background, a hint longer than its field, something past the side of the screen, a control that cannot be reached, controls that move when `state` changes (`--still <switch>,…` for other switches), page errors and calls to the network. The exit code is 1 when it found something. A finding is a question: a banner may push the list down on purpose.

Then it takes two pictures beside the file: `-usual.png`, the first position of every switch, and `-worst.png`, the last ones at 390 px in the dark theme. `--usual "state:ready"` and `--worst "state:failed,width:1000"` move them. The check does not press anything on the screen itself: walk the mock by hand once.

### What a mock cannot show

- The fake's states that are read from the browser's own address: sign-in, invitations, `components=`, `git=late`. The mock's address is only in its memory.
- A file opened in a tab of the chat: its frame is a page of the server.
- The gestures and the keyboard of a real phone; those are checked on one.
- A link that leaves the page does nothing. A Firefox or Safari without the Navigation API follows it instead.
- What the page keeps in the browser starts empty at each opening, and the mock never touches what the real page keeps.

### How it is built

`scripts/mock-build.ts` bundles the file with Vite in the fake's mode into one script and one stylesheet, and `scripts/mock.shell.html` holds them packed and draws the bar around a `srcdoc` frame. `web/mock/kit.tsx` is the frame's side; it imports the whole `App`, since each page brings its own stylesheet. The check is `scripts/mock-check.ts` with its page side `scripts/mock.page.js`. `npm run typecheck` covers `web/mock/`, `scripts/mock.test.ts` builds the sample and works it in a real Chromium.
