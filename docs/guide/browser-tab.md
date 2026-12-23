# The browser tab beside the chat

With the [`browser` package](packages.md#the-browser-package) on, you see the pages a session works on, live, in a panel beside its chat, and can click and type in them yourself: sign in, get past a step the session is stuck on, show it what you mean.

- [Opening a tab](#opening-a-tab)
- [Taking the page over](#taking-the-page-over)
- [Typing, copying and pasting](#typing-copying-and-pasting)
- [Pointing at a place](#pointing-at-a-place)
- [Files](#files)
- [On a phone](#on-a-phone)
- [When there is no picture](#when-there-is-no-picture)

## Opening a tab

- **A page the session opened** stands in the chat as a card under the session's steps. Press the card, and its tab opens in the panel.
- **A tab of your own**: `+` in the panel's strip of tabs. Type an address and press Enter; `localhost:3000` works as it is, without `http://`. The session sees your tab too and can work in it.

The page runs in the browser on the session's machine, not in yours. So `localhost` there is that machine, and the page has the sign-ins kept for the project, not your own.

Over the page are its address, back, forward, reload and **Open in your browser**. That last button is grey for a `localhost` address your own browser cannot reach: point at it to read why.

The page is as wide as the panel. Drag the panel's edge, and the page takes the new size once you let go, so a narrow panel shows how it looks on a phone.

A tab is called by the name you or the session gave it, or else by the page's title. Double-click the name, or press F2 on it, to give it your own; an empty name brings the title back.

## Taking the page over

The line under the page says who drives the tab.

- **You take it** with a click, a key or a scroll. Moving the mouse over the page does not take it.
- **The session waits**: its next step in this tab does not press over you.
- **You give it back** by doing nothing for a few seconds. The session goes on, and is told what you did: what you pressed, which fields you typed in, which address you opened. It is not told what you typed.

While the session works you see its pointer, with a label saying what it is doing.

What you do yourself needs no approval, on foreign sites too. A card about something the [session wants to do](chat.md#a-site-the-session-wants-to-open) stands over the page as well as in the chat; answer in either place. Even Keel's own page does not open in a tab, for you either.

## Typing, copying and pasting

Click the page, and the keyboard goes to it: a blue frame shows it. Every key then belongs to the page, Escape too, and the hotkeys of Even Keel rest. **Shift+Escape** takes the keyboard back.

Paste with Ctrl+V or Cmd+V. To copy, select text on the page and press Ctrl+C or Cmd+C, or the copy button that shows over the page while something is selected.

A drop-down list opens at its field, as on any page. For a date, a time or a colour a card opens over the page: pick the value there and press **Choose**. While such a list or card is open the session waits for you, up to a minute.

## Pointing at a place

Show the session what you mean instead of describing it. Over the page are two buttons:

- **Element**: what is under the mouse lights up; click it.
- **Area**: drag a frame around a part of the page.

A small window opens at that place: write your remark and press Enter. The place gets a blue number on the page, and the remark waits over the reply box as a block with the same number. Point at as many places as you like; the button stays on, and your clicks do not reach the page, until you press **Escape**. You can still scroll.

Nothing is sent until you send the message. The remarks go with it, together with your [replies to phrases of the chat](chat.md#what-the-feed-shows). The session gets a picture of each place, what it is and how to find it on the page. Passwords are hidden.

Press a block, or its number on the page, to change the remark; ✕ on the block removes both, and the numbers close up. If the page has changed and the place is no more, the remark opens over the reply box with its picture.

The two buttons are grey while a question of the session waits for your answer: answer it first.

## Files

- **The page asks for a file**, after you or the session pressed its upload button: a card over the page says so. **Choose…** picks files on the device you are looking from.
- **The page gave a file**: it shows in a row under the page; press it to download it.

## On a phone

The button in the chat's head changes between the chat and the panel. A tap presses and a swipe scrolls the page. The keyboard does not come up by itself when you tap a field: press the keyboard button over the page.

**Element** and **Area** work with a finger too, one place at a time: the chat comes back with the place as a quote in the reply box and its picture among the files. Write your remark under it.

## When there is no picture

The tab says what is wrong and has the button for it:

- **There is no browser on the machine yet**: **Install the browser** downloads it, about 130 MB; the tab then opens by itself. If the download failed, or Linux lacks a library, the tab says so and what to do.
- **The tab is closed** or its page crashed: **Open again** opens it where it was.
- **The machine is offline** or runs an older version of Even Keel: bring it back or update it, then press **Retry**.
- **The connection broke off**: the last picture stays, faded, and the tab connects again by itself.

A page you do not look at sends nothing: the picture stops when you switch to another tab, close the panel or hide the window. The session works on all the same.
