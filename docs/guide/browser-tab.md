# The browser tab beside the chat

The browser is a **preview** for now: it is new and may still change.

With the [`browser` package](packages.md#the-browser-package) on, you see the pages a session works on, live, in a panel beside its chat, and can click and type in them yourself: sign in, get past a step the session is stuck on, show it what you mean.

![A task's chat with the panel open beside it: in the chat a line about the session's steps in the browser and a card per page it opened; in the panel a tab "Cart" with its address, the page itself, the session's pointer labelled "Typing into Promo code", and a foot saying the agent drives the tab](images/browser-tab.webp)

There are two uses for it:

- **The site a session works on.** It walks through the site it builds or checks, and you watch it do so and can step in at any moment.
- **HTML files of a session**, a report or a mock: they open whole, with the pictures and styles beside them ([below](#html-files)).

- [Turning it on](#turning-it-on)
- [Opening a tab](#opening-a-tab)
- [Taking the page over](#taking-the-page-over)
- [What a session asks about](#what-a-session-asks-about)
- [Typing, copying and pasting](#typing-copying-and-pasting)
- [Pointing at a place](#pointing-at-a-place)
- [Files](#files)
- [HTML files](#html-files)
- [On a phone](#on-a-phone)
- [When there is no picture](#when-there-is-no-picture)

## Turning it on

The browser is off until you turn it on, for each project by itself: the project's settings → **Sessions** → **Project packages**, the switch of `browser`. For one chat alone it is among [the chat's packages](project-chats.md). When a session starts a site on `localhost` or gives you a link to one, its chat offers the same switch over the message field, once a project; ✕ there means it is not offered again. [The panel beside the chat](chat-panel.md) has the switch too, in the place of the address.

Even Keel then downloads Chromium, about 200 MB, to the machine the session runs on. With [several machines](hub-machine.md) each one gets its own, once. The computer or phone you look from needs nothing.

A session already running gets the browser at once or with your next message ([the chat window](chat.md#the-chat-window)).

## Opening a tab

- **A page the session opened** stands in the chat as a card under the session's steps. Press the card, and its tab opens in the panel.
- **A tab of your own**: open [the panel beside the chat](chat-panel.md) by the button in the chat's head, or press `+` in the panel's strip of tabs. Type an address and press Enter; `localhost:3000` works as it is, without `http://`. The session sees your tab too and can work in it.

- **A tab the page opens**, by a link or a button: if you pressed it, the panel goes to the new tab, as in any browser. If the session pressed it, the tab joins the strip and you stay where you are.

A session can have 8 tabs open. When a page wants one more, a note over it says so: close a tab you do not need and press again. **Show the open tabs** in the note adds to the strip those the session opened by itself. Closing a tab in the strip closes it in the session's browser too.

The page runs in the browser on the session's machine, not in yours. So `localhost` there is that machine, and the page has the sign-ins kept for the project, not your own.

Over the page are its address, back, forward and reload, and at the end of the row a **⋯** menu with **Open in your browser** and [**Site data…**](#site-data). **Open in your browser** is grey for a `localhost` address your own browser cannot reach, and says why. Use it for a site that checks whether you are a human and does not let this browser in, as the sign-in page of claude.ai may do.

The page is drawn by your own browser, so its text is sharp, and you scroll it and select in it as on any page. If it looks broken, or a captcha does not show on it, press **Show as video** over it: you then see exactly what the browser on the session's machine shows. The same button brings the page back. Even Keel remembers the choice for that site, in the browser you made it in.

A line over the page says when a site stands in the way:

- **A captcha**: the site may not trust the browser on the session's machine, however well you answer it. A page drawn by your browser has **Show video** in the line, to try all the same.
- **A site that takes this browser for a robot** and will not let it in.

The line offers the way that has the best chance first:

- In the [Even Keel app](desktop.md), **Open here** moves the tab into the app.
- On Windows outside the app, **Get the app**: the site may open there, though not for sure.
- **Open in browser** opens the address in your own. A `localhost` address your browser cannot reach has no such button.

A captcha in a tab that already stands in the app is answered right there.

The session is told of both too, so it does not look for the fault in its own code. Even Keel does not pass a captcha for you and does not disguise its browser; in the desktop app the session can [leave the tab to you](#signing-in-for-the-session). For a captcha on the session's machine it is told to open the page in your desktop app for you, or to do without it. Close the line, and it does not come back for that site while the page of Even Keel is open. A block Even Keel does not know has no line.

After you press something, Even Keel also compares what you see with the real page. If they still differ after the page is drawn anew, a line over it says so and offers **Show video**. Close it, and it does not come back for that page.

To see every site as video from the start, choose **Video** in **Settings** → **Interface** → **Show tabs as**. A choice made at a tab goes before it.

Video needs a page of Even Keel opened over `https://`, or on the machine itself. Over plain `http://` from another device, and in a browser that shows no such video, you get pictures one after another instead: less sharp, and more to download.

While the page makes sound, a speaker button stands over it. The sound is off until you press it, and nothing plays on the session's machine. You hear the tab only while you look at it: go to another tab of the panel, and it is off again. A page of Even Keel opened over plain `http://` from another device has no such button, and neither has a tab of the desktop app.

The page is as wide as the panel. Drag the panel's edge, and the page takes the new size once you let go, so a narrow panel shows how it looks on a phone.

It is also in your theme: a site that has a dark one shows it while Even Keel is dark, and changes with it, keeping what you typed. A site without one stays as it is. The session sees the page in the same theme.

A tab is called by the name you or the session gave it, or else by the page's title. Double-click the name, or press F2 on it, to give it your own; an empty name brings the title back.

## Taking the page over

The line under the page says who drives the tab.

- **You take it** with a click, a key or a scroll. Moving the mouse over the page does not take it.
- **The session waits**: its next step in this tab does not press over you.
- **You give it back** by doing nothing for a few seconds. The session goes on, and is told what you did: what you pressed, which fields you typed in, which address you opened. It is not told what you typed.

While the session works you see its pointer, with a label saying what it is doing.

What you do yourself needs no approval, on foreign sites too. Even Keel's own page does not open in a tab, for you either.

### Signing in for the session

When a page needs your sign-in or a captcha, a session whose tab is in the [desktop app](desktop.md#the-sessions-tabs-in-the-app) leaves the tab to you and asks you in the chat. The page loads again, now as in any app window, so what was typed on it is gone. Sign in, then answer in the chat that you are done: the session goes on in the same tab.

While the tab is yours, the session does nothing in it, it does not close for being idle, and it cannot be watched from a phone or a browser. A tab that somebody already watches that way is not left to you.

A tab you opened yourself in the app, with **+**, is yours in the same way until the session first works in it, and a window its site opens too: sign in there right away. One thing differs: you can watch it from a phone or a browser, and that joins Even Keel to the page as the session's first step would.

## Site data

**Site data…** in the **⋯** menu opens the list of the sites this browser keeps something of. The line over the list says whose browser it is: each project has its own on each machine, and the [desktop app](desktop.md#the-sessions-tabs-in-the-app) has its own too. In the app, a closed tab lists the app's sites, since **Open again** opens it there; a file from the chat still lists the machine's. Clearing a site erases what it saved, so you are signed out of it. You and the sessions of the project share the browser, so the sessions are signed out as well.

- **A row is a whole site**: `mail.example.com` and `docs.example.com` are one row, `example.com`, and all of `localhost` is one. Point at a name to see the addresses inside it. Even Keel cannot tell whether you signed in there, only that the site saved something.
- **Clear** acts at once. The row stays, marked "Cleared", and the site's open tabs load again. Two accounts on one site are both signed out. A site with an open tab may save something again as the tab loads, and then the list has it again the next time you open it.
- **The lock** keeps a site when you clear all. It holds for this project on every machine and in the app.
- **Clear all** (or **Clear all but** the locked ones) at the bottom asks first. It clears what the unlisted sites of those pages saved too, such as their ads'.

The list starts empty after an update to this version: a site shows once a tab has been there again. A site that asked for a name and password in the browser's own window (HTTP sign-in) may stay signed in until the session's browser closes.

## What a session asks about

On a foreign site some steps of a session wait for your yes on [a card in the chat](chat.md#a-site-the-session-wants-to-open). While it waits, the line under the page says "The agent waits for your answer", and the card in the chat beside it is yellow. Where the chat is not in sight, as on a phone or with the chat folded away, the card stands over the page.

What asks is up to you: **Settings** → **Sessions**, **Browser: what asks you first**. A change applies at once, to the cards that wait too.

- **Opening a foreign site** is off at first: sites open by themselves. Turn it on to be asked before one opens at all.
- **Risky buttons**: a button with one of the **Button words** under the switch, such as "pay" or "delete".
- **Sending data to a foreign site**: a request that would send something to the page's own site, even when the button says nothing.
- **Giving files to a foreign site**: files of the session's folder.

These questions stop a session that a page has talked into something, not every way a page has to send data. A page can also talk a session into opening an address with your data written in it, and only the first switch stops that: turn it on if the browser is signed in to accounts with private data. Do not sign the browser in to what you would not trust the session with.

## Typing, copying and pasting

Click the page, and the keyboard goes to it: a blue frame shows it. Every key then belongs to the page, Escape too, and the hotkeys of Even Keel rest. **Shift+Escape** takes the keyboard back.

Paste with Ctrl+V or Cmd+V. To copy, select text on the page and press Ctrl+C or Cmd+C. A right click opens your own browser's menu, where you can copy a text or a link's address. When the page is shown as video, there is a copy button over it while something is selected.

A drop-down list opens at its field, as on any page. For a date, a time or a colour a card opens over the page: pick the value there and press **Choose**. While such a list or card is open the session waits for you, up to a minute.

## Pointing at a place

Show the session what you mean instead of describing it. Over the page are two buttons, each with its name and keys in its tip:

- **Element** (Alt+E): what is under the mouse lights up; click it.
- **Area** (Alt+A): drag a frame around a part of the page.

A small window opens at that place: write your remark and press Enter. The place gets a blue number on the page, and the remark waits over the reply box as a block with the same number. One press of a button picks one place: press it again, or its keys, for the next. Point at as many places as you like. While a button is on, your clicks do not reach the page, and you can still scroll; the same keys or **Escape** turn it off. The keys work in the reply box and while the page has the keyboard, and you can change them in the window of hotkeys.

Nothing is sent until you send the message. The remarks go with it, together with your [replies to phrases of the chat](chat.md#what-the-feed-shows). The session gets a picture of each place, what it is and how to find it on the page. Passwords are hidden.

Press a block, or its number on the page, to change the remark; ✕ on the block removes both, and the numbers close up. A place on a part of the page that keeps redrawing itself stays where you put it, and the window you are writing in does not move while the page's address stays the same. If the page has changed and the place is no more, the remark opens over the reply box with its picture.

The two buttons are grey while a question of the session waits for your answer: answer it first.

### A part of a picture or a video

A picture or a video [opened beside the chat](chat-panel.md#a-picture-or-a-video) has the same **Area** button, and Alt+A works there too. While it is on, a drag draws a frame instead of moving the picture; the mouse wheel still zooms. The remark, its number and its block work as on a page. A video stops where you draw, and the number shows only at that moment; press the block to go back to it, even after you closed the tab. The session gets the file's name, where the part is, the moment of a video and the part itself as a picture.

## Files

- **The page asks for a file**, after you or the session pressed its upload button: a card over the page says so. **Choose…** picks files on the device you are looking from.
- **Drop a file on the page** from your computer, as in any browser: drag it over the page, where the site lights up its drop zone if it has one, and let go. A large file takes a moment to get there, and a line over the page says so. A page that takes no files stays as it is.
- **The page gave a file**, to you or to the session: it is under the download button beside the address. The last five files are there; press one to save it to the device you are looking from. **Show all** opens every file of the chat, with a search.
- **Drag a file out of the list** with the mouse: onto the chat, and it is attached to your message; onto the panel, and it also opens in a tab, as a [file of your computer](chat-panel.md) does. The list steps aside while you carry it. In Chrome and Edge you can also drop it into a folder; in [the desktop app](desktop.md#downloads), onto a site in its tabs too.
- The list is the same in the desktop app, a browser and on a phone, and stays after the tab is closed. While the computer that has a file is not connected, you see the file but cannot save it.
- A file that broke off has **Download again**; one over 1 GB has a link to open in your own browser.

## HTML files

An HTML file from the chat opens in the session's browser, with what lies beside it; **Source** over it shows its code. The tab is there as soon as you press the file.

A browser that takes longer than 3 seconds to start does not keep you waiting: you see the file without it, and what lies beside the file is missing. A line over the page says that the agent does not see it and has a button: **Browser is starting…** until it is ready, then **View with the agent**, or **Did not start, retry**. The page does not change by itself while you read it.

Where the session's machine has no browser, Even Keel shows the file closed off from everything: its scripts work, but only what is inside the file itself is drawn. A line over a file that needs more than that says so:

- **The package is off in the project**: **Turn on the browser for this project** turns it on there and nowhere else, and Chromium is downloaded to the session's machine. The file then opens in the browser by itself.
- **The package is on, but there is no browser yet**: the line says why. It is still being downloaded, the download failed, or Linux lacks a library, with the command to run on that machine. **Retry** tries again at once.

✕ closes the line, and in this browser it does not come back for the project unless the reason changes.

## On a phone

There is nothing to install on the phone: the browser runs on the session's machine, and the phone only draws the page.

The button in the chat's head changes between the chat and the panel. A tap presses and a swipe scrolls the page. Tap a field, and the phone's keyboard comes up. Hold a finger on a text to select it. When the page is shown as video, the keyboard does not come up by itself: press the keyboard button over the page.

**Element** and **Area** work with a finger too, one place at a time: the chat comes back with the place as a quote in the reply box and its picture among the files. Write your remark under it.

## When there is no picture

The tab says what is wrong and has the button for it:

- **There is no browser on the machine yet**: **Install the browser** downloads it, about 200 MB; the tab then opens by itself. If the download failed, or Linux lacks a library, the tab says so and what to do.
- **The tab is closed** or its page crashed: **Open again** opens it where it was, and a page the session opened from a file opens that file again. Where there is nothing left to open, there is no button: ask the session to open the page again.
- **The machine is offline** or runs an older version of Even Keel: bring it back or update it, then press **Retry**.
- **The connection broke off**: the page stays as it was, faded, and the tab connects again by itself.
- **Even Keel on the session's computer is restarting**, after an update for one: the tab says so and waits. The tab you look at then opens again by itself, the others when you show them. The page loads anew, so what was typed on it is gone. A tab you closed does not come back.
- **The tab stands in the Even Keel app on a computer**: elsewhere only [the person of that app](desktop.md#the-sessions-tabs-in-the-app) sees it, and the app has to be up to date. If it is yours, update the app. **Close the tab** closes it there too.

A page you do not look at sends nothing: it stops when you switch to another tab, close the panel or hide the window. The session works on all the same.
