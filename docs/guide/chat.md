# Chat and questions

A session that needs you asks a question and waits. You answer from the page's chat, from a comment in the tracker or, for Claude sessions, through Remote Control. The chat also shows the session's whole transcript and takes messages while the session works.

- [The chat window](#the-chat-window)
- [Answering a question](#answering-a-question)
- [Writing while the session works](#writing-while-the-session-works)
- [Commands](#commands)
- [When something fails](#when-something-fails)
- [Keys](#keys)
- [Project chats](#project-chats)

## The chat window

The **Chat** button of the current session opens its whole transcript with a reply box. The button turns amber while the session waits for you; your answer resumes the session. The session's questions come one at a time as a card with radio buttons or checkboxes and free text.

![The chat window of a session waiting on a question: the head with the sidebar button and the task key, the end of the feed, the question card with its options and a pager through two questions in place of the reply box, and the line under it with the branch, the account, the model and the context ring](images/chat-window.webp)

The window's head names the task; point at its title for the session's id, press it to copy the id.

On a phone the reply box is one line while it is empty: `+`, the hint, the microphone and send. Tap it and it grows into two tiers, your text across the whole width and the buttons under it; it stays that way while it holds a draft, even with the keyboard closed. The send button lights up once there is something to send.

### Attaching files

Files you attach land in the task's `.temp/inbox/`, where the session reads them:

- **`+`** picks a file; in a project chat it opens a menu with **Attach files** and the [chat's packages](project-chats.md#in-a-chat). On a phone it offers Camera, Photos and Files (on an iPhone or iPad Camera and Photos or files, which opens the system menu of the photo library, the camera and files), and Paste for a picture in the clipboard, which a phone keyboard cannot paste into the field itself; the browser asks once to let the page read the clipboard.
- **Ctrl+V** pastes a file or a screenshot straight from the clipboard.
- **Dropping** a file on the window attaches it.

Before you send, a picture or a video waiting above the box opens full-window with a click. A screenshot in the clipboard panel of a phone keyboard (Gboard) is not in the system clipboard, so Paste finds no picture there: copy it explicitly (Gallery → Share → Copy) or attach it through Photos.

A file is read the moment you attach it, so a screenshot you edit or a tab you leave afterwards does not lose it. A file the browser cannot read is named in a red line above the box: attach it again.

An unsent reply — its text, files and answers to phrases — stays with each session's chat in your browser: close the window or reload the page and it is still there, until you send it.

### Dictation

The microphone beside the send button types what you say into the reply box.

- **The browser's recognition**, by default: in your browser's first language (not the page's), as you speak; to dictate in another language, put it first in the browser's language settings. Press it again to stop; on a phone it stops by itself at a pause. Your voice goes to the browser maker's service (Google for Chrome, Microsoft for Edge, Apple for Safari). It shows in Chrome, Edge and Safari on a page opened over HTTPS or on `localhost`. Firefox has no such recognition, a browser gives no microphone to a page over plain HTTP, and on an iPhone or iPad the browser's recognition does not work reliably, so there the button is not shown: use the keyboard's own microphone (Win+H on Windows, dictation on macOS, the microphone key on an iPhone or iPad).
- **A model through LiteLLM**, once Settings → **Stats** → **Span classifier** has its **Address** and **Key**. The microphone then records, and the model hears the language itself: speak Russian, German or English, or switch between them in one phrase. The page tells it which languages to expect — the page's own, your browser's languages and English — so put the languages you speak into the browser's language settings. This works in Firefox too.
  - Press to record — the button shows the time — and press again to stop; the text comes a second or two after the stop, and the button spins until then. A recording stops by itself at two minutes.
  - The sound goes through Even Keel to your LiteLLM and from there to the model's provider (Google for Gemini); the key stays in Even Keel.
  - The model is the **Dictation model** of the same section, by default `google-gemini-3.5-flash-lite`, not the classifier's, so a day of dictation does not eat the classifier's free quota. Each recording is one request; its tokens are counted on `/stats` under the account `litellm`.
  - When the free quota is used up, the microphone falls back to the browser's recognition for an hour (for a few minutes after another failure), and its tip says why the last recording was not transcribed.

### What the feed shows

- **New lines** fade in while you watch, and the feed glides down by their height instead of jumping, so you keep your place. When the session's answer is taller than the window, the feed stops with its first line at the top and stays there: read on by scrolling, or press the button to the end. Opening the chat, coming back to the tab and a reconnect show the feed in place at once; with reduced motion on, nothing fades or glides, and a long answer still opens at its start.
- **Scrolled up from the end**, the feed shows a round button with a down arrow at its bottom edge, beside the text on a computer and at the right edge on a phone. When the session answers or asks something while you read above, the button gets a blue dot; a tool call alone does not set it. A press glides to the end, at once with reduced motion on, and the feed follows new messages again. At the end there is no button. The same button is in a project chat and in a session's read-only transcript.
- **How long a check ran** — only a call the **Checks** tab lists — stands after it from a second on ("4 s", "1:35"). Over twice its usual time it is yellow, and pointing at it shows the usual time: the median of the same command in the project's past sessions, from at least three runs, with [stats](stats.md) on. While the session runs such a command, the line under the feed shows its own clock against the usual one, "0:28 / usually 0:40".
- **A running command** of a Claude session has one **Stop the command** button (on a phone, a small square). For the command the session runs or waits for now it is in the line under the feed, for every other one in the command's row of the feed. Use it for a wait that will never end, a hung test, a server. Only the command ends, at once and without a question. The session is told that you stopped it and goes on with what the command had printed; the feed marks the call "stopped by the user". When Even Keel cannot tell which process is the command's, it stops nothing and says so.
- **Pictures** the session read and the ones you sent show as thumbnails that open full-window, with a pager through all of them; a folded run of calls shows its pictures as one stack that opens on the first. A picture you send shows in your message at once, even while the session is still starting; one sent from another window or device shows its filename while it loads and can be clicked to open the viewer. In the viewer a click, the mouse wheel, a pinch or a double tap zooms into a picture, and you drag it to look around; **Fit** or the `0` key shows it whole again.
- **Videos** you send show as their first frame with ▶ and play in the same viewer. A video or photo the phone's camera names with a long code or number arrives as `video-` or `photo-` and the time you picked it; two taken in the same second get `-2`, `-3`, so they never share a name. The session never reads a video, so once its task is done and its folder is cleaned up, a video sent from another device is only its filename.
- **Files the session sends you** (Claude Code's `SendUserFile`) stand in a block of their own, wherever the file lies, as long as it is still on disk: a picture as a thumbnail, a video as its first frame with ▶ that plays in the viewer, with a download link under it, a text, a log, code, markdown or an HTML page as a tile with the start of its content. Archives, tables, PDFs and the rest are downloaded by a press. You get the original of any type up to 1 GB, a long video too: Claude Code's own, smaller upload limit does not apply here, even when the session says the file was not sent. A larger file is refused, and the session is told why. A session can send files only when its account has [Remote Control](remote.md#answering-from-the-phone) on. A file downloads once at a time: pressed again before it is done, its link says "Already downloading".
- **A file opens beside the chat.** Press the tile of a text, a log, code, markdown or an HTML page, one of yours or of the session: it opens as a tab next to the feed, so you can read it and write at the same time; on a phone the tab covers the chat, and **‹** goes back. Above it are the buttons to copy the text and to download the file, and for markdown and HTML **Preview** and **Source**. Of a very large file only the start is shown; the download gives the whole. An HTML page opens in the session's [browser](browser-tab.md), with the pictures and styles beside it. Where the session's machine has no browser, Even Keel shows it closed off from everything: its scripts work, but only what is inside the file itself is drawn.
- **A machine that does not answer.** When the session runs on another machine and its answer does not come within a minute, a red line with **Retry** says so; what the feed already shows stays under it.
- **Your messages** show at once, with a delivery icon left of the time ([Writing while the session works](#writing-while-the-session-works)); point at the icon for its words and the time of delivery.
- **Under a finished answer and under your message** a line shows how long ago it was ("25 minutes ago"; point at it for the exact time) and a copy button; on a computer it appears when you point at the message, on a phone it is always there. Under the session's last message it also has **Accept as answer** where the task can be closed with it; a right click on that message gives the same as a menu. A long press on a phone selects text, as anywhere.
- **Task keys** such as `ABC-12` — in the session's answers and in your own messages — are buttons when Even Keel knows that task, of this project or another. A press opens the task's card over the chat; close it, and the chat is where you left it, your unsent text too. A link whose text is only a task key opens the card as well; Ctrl+click or the middle button opens its address instead. A key of no task stays plain text.
- **To answer a particular phrase**, select it in the feed and press **Reply** in the small menu beside the selection. A small window opens there: type your answer and press Enter. Nothing is sent yet — the answer waits as a block over the reply box. Select and reply again for the next point, then send them all as one message: what you typed in the box goes first, then each phrase as a quote with your answer under it. Press a block to change its answer, or its ✕ to remove it. A place of a page works the same way: [Pointing at a place](browser-tab.md#pointing-at-a-place).
- **On a phone**, **Reply** stands above the box and puts the phrase into it as a quote at the place you were typing, with an empty line under it for your answer.

### The line under the box

The line under the reply box says what the session is at: its branch and edits on the left; its account, the model of its last answer and a ring of how full its context is on the right. Press the ring for the token counts, the mark where the session will hand over to a fresh one, and the account's limits. A finished session's transcript keeps the same line at its bottom.

On a phone there is no such line: the ring stands in the chat's head, next to ⋯. Press it for **Usage**, a sheet from the bottom with how full the context is, the session's last check, the session's account with its 5-hour and weekly limits and when they reset, and the model with its effort. The branch and edits are not shown on a phone.

Anything else the chat has to tell you — a message it could not send, a question the session has not saved yet, an answer to accept — comes as a banner over the reply box, with its button and a ✕ that closes it.

A package you turn on or off in the project reaches a running session by itself, with nothing to press. A Claude session gets or loses its MCP servers at once, some of them with your next message; the other agents take the change with the next message. The conversation stays. The skills and hooks of a package may wait for the session's next start.

### The task beside the chat

The sidebar button at the left of the head, the task key beside it, or Ctrl+B (Cmd+B on a Mac) opens the task beside the chat: its status, description, attachments and comments, read only, kept up to date as the task changes. **Open the card** at its bottom closes the chat and opens the full card, where you edit the task and comment.

The chat remembers whether the panel was open. On a narrow window the panel lies over the feed; on a phone the button opens the full card instead, and closing it brings the same chat back, your unsent reply still in the box.

### Checks

The panel's **Checks** tab lists the checks the session ran — tests, types, lint, build, e2e — a block each: whether the last run passed, failed, is running or is unknown, its command, how long it took against the usual time of that command in the project (the bar turns yellow past it), the end of its output under **Output**, and a dot for every run of that kind; a dot's tip says when it ran, how long and how it ended. **To the call** and a dot scroll the feed to that call. A failed check comes first with its output open, and the tab gets a red dot.

A command counts as a check when it is one of the project's **Check commands** in its settings, a known test, type, lint or build tool, or a script, make target or just recipe named like one (`npm run test`, `make lint`); an npm, pnpm, yarn or bun script is read through to the tools it runs. Anything else is not shown. A piped run such as `npm test | tail` is judged by its summary line, since the exit code is the pipe's; with no such line it stays unknown.

The last check also shows in the line under the box: press it to open the panel on **Checks**. A chat without a task card has the same sidebar button with the checks alone. On a phone the last check is a row of the **Usage** sheet behind the ring; press it for the checks on a screen of their own, and the back arrow returns to the chat with your reply still in the box.

## Answering a question

A question comes to the chat as a card with its options (as in [the window above](#the-chat-window)). While the card is open it stands in place of the reply box: your own words go into its "Other". The feed above holds only a line "Asking: …" that opens into the question. An option with a preview shows it under the option once you pick it.

On a phone the card looks like the Claude app's. In a question with one answer, a tap on an option answers it and goes to the next question, or sends the reply on the last one; the "Other" field is always open at the bottom, and the arrow inside it answers with what you typed. A question whose options have previews waits for the arrow, so you can look at each preview first. A question with several answers has checkboxes, the count of your picks and the arrow.

Once you submit it, or press **Skip** on its last question with none answered, the reply box comes back with whatever you had typed in it before. The same question can be answered in other places, and two kinds of question need a word of their own.

### From the tracker

A question with options is also posted to the tracker as a numbered comment; reply with `2`, `1, 3` or text, in a comment of the task or in the question's thread where the tracker has threads (Huly, Linear, GitLab).

The reply reaches the session 15–30 seconds later, once two checks of the tracker in a row see it unchanged, so files attached to it and a second comment written right after go along.

Remote Control still works for Claude sessions: the page links each one's Remote Control ([setup](remote.md#answering-from-the-phone)) — the ↗ in a task chat's head, and **Open in Remote Control** at the top of a project chat's ⋯ menu.

### A permission dialog

A Claude session can stop on a permission dialog: a command an `ask` rule in your settings holds, or a call its automatic permission check keeps refusing. Even Keel puts the call to you:

- **In a chat**, a task's or a project's, it stands over the field as a card: "The session wants to run Bash", the command under it, and **Allow** and **Deny**. Words you typed in the field go with the press: after Allow as your next message, with Deny as the reason.
- **The question panel and the tracker comment** show it as a question, "Allow the session to run Bash?", with the command beside "Allow", and "Deny".

The card and the question say "(several commands)" when the command has more than one line or joins commands with `&&`, `||`, `;` or `|`. The agent's own description of the call comes after the command, marked "The agent says", since it is the agent's word, not a check. A very long call keeps its first 12,000 and last 4,000 characters and says how many are hidden between them.

![A project chat waiting on a permission: over the reply box a card says "The session wants to run Bash (several commands)", with the command, the agent's own words under it, and Deny and Allow](images/chat-permission.webp)

Answer it from any of these places, and the session goes on at once, without a stop: the call runs, or the session gets your refusal and your words. A session on another machine is answered the same way. When Claude Code gives up on the dialog by itself, the card goes and the chat says the call was refused. While the chain runs unattended such a call is refused at once.

Codex and OpenCode sessions never stop on such a dialog.

### A secret the session asks for

With the [`secrets` package](packages.md#the-secrets-package) turned on for the project or the chat (it is off until you do), a session that needs an API key, a password or a code asks Even Keel for it instead of asking you in the chat, so the value never lands in the transcript, the stats or the log:

- Over the chat's field a card says "The session asks for the secret …", what it is for and why. Type the value into its field — it is never shown back, and the browser does not offer to save it — and press **Give**, or **Decline**. The session learns only which one you chose, never the value.
- The feed shows a line "Secret … given" (or declined, or awaiting your answer); a notification only says the session waits for a secret and opens the chat.
- A given secret lives as long as its chat or task. Tick **Keep for the project** to keep it for every session of the project. Project settings → Sessions lists the kept secrets: the name, what it is and which service it is for, and the date, with **Replace** and **Remove**.
- A new session knows which secrets are kept for it and does not ask for them again: the feed then says "Secret … is kept already", and no card shows. If it asks under another name for a service you already gave a secret for, it is first told of that one. When a kept secret no longer works, the session asks for a new value; for a secret of the project **Keep for the project** is then already ticked. A secret you gave in one chat or task is never named in another.
- While the chain runs unattended a task's session is refused at once: there is nobody to ask. A secret that is kept already it still gets. A project chat always asks.
- The session uses a given secret in a command through Even Keel's wrapper, `node "$EVEN_KEEL_EXEC" exec -- <command>`, writing `{{secret:name}}` where the value goes: the wrapper puts the value in, runs the command and shows its output with the value replaced by `[secret:name]`. The command is an ordinary shell command, so your permission rules apply to it; a name you did not give, or declined, runs nothing.
- A session may ask for a key of a package's MCP server, such as an API key the package needs. Once you give it, the package's server uses it in every session of the project for as long as the secret is kept; no session sees it. When the secret goes, the server goes back to the key it had before, if any. A request for a package that is off in the project, or a key it does not use, is refused before any card shows.
- With the [`browser` package](packages.md#the-browser-package) on too, a session signs in on a page with a kept secret by its name: Even Keel types the value, and the session is told only that it was typed. The first time on an address a card asks you, naming the secret and the address: **Allow** lets sessions type it there from now on, **Decline** does not. Project settings → **Sessions** lists the addresses under each secret; ✕ takes one off, and the next time asks again. A one-time code you type into the tab yourself, or give when the session asks for it.

This guards against a secret leaking by accident, not against a model that sets out to take it.

### A site the session wants to open

With the [`browser` package](packages.md#the-browser-package) on, a session opens the pages it works on by itself, and asks you about the rest. Over the chat's field a card says what it wants: to open a foreign site, to press a button there, to send data there or to give it files, each named, with the address and the tab. You can watch the page and click in it yourself: [the browser tab beside the chat](browser-tab.md).

- **Allow once** lets it open the site in this tab until the tab closes, or do this one press or give these files.
- **Allow for the project**, only for opening a site: sessions of the project open it without asking from now on. The project's settings → **Sessions** list such sites under **Foreign sites that open**; remove one, and it asks again. Buttons that pay, send or delete there still ask every time.
- **Decline**: the session is told and goes on without it.

The session waits for you as long as it takes, and a notification says so. While the chain runs unattended a task's session is refused at once and goes on without it; a project chat always asks. The words on a button that ask you are in **Settings** → **Sessions**, **Button words that ask you first**; a request that would send something is stopped even when the button says nothing. A person's own clicks are never asked about.

This stops a session that a page has talked into something, not every way a page has to send data: do not sign the browser in to what you would not trust the session with.

### After a long wait

If the session has waited for you past its prompt cache (the ring on its row is empty), a reply to it rereads its whole context at full price. **Send** then first asks how to go on:

- **New session with this message**, the suggested choice: a new session in the same worktree gets the usual handoff note and your words, answers and files. Until it is up, the chat shows your message with the stage of the handover; the box opens again with the new session's feed. If the handover fails, the error shows under the old feed and your text goes back into the box. The old session stays readable in the task's session list.
- **Reply to this session** sends it as before.
- **Cancel** keeps the text in the box.

A session whose chain has stopped offers only the reply.

## Writing while the session works

You can write to a session while it works: it takes your message at its next tool call or at the end of its turn. Your message appears at once with a clock with turning hands, which changes to two green checks once the session has it. A message sent from another window also shows a clock while it waits.

If the turn ends before the session takes your message, Even Keel resumes the same session with it, also when the chain stops after that turn. A restart of Even Keel does not close the box of a session it started: you can write to it at once, even while it sits in one long command, and the message waits for the command to end.

If the session asks a question, stops, or the task closes before delivery, the message comes back:

- the bubble shows a red mark until you send the next message; point at it for the reason;
- the message and its attachments return to the box ahead of whatever you have typed, even if you closed the chat; on another device, the draft includes the saved file paths;
- a closed task keeps the draft available to copy.

If Even Keel does not answer a send (it is restarting, say), the box says so and keeps the message, but the message may still have gone through: once the session shows it, the red mark and the text in the box go away by themselves. Send it again only if it does not appear; in a project chat, a repeat of the same message soon after is not delivered twice.

## Commands

Type `/` at the start of a message, or on a computer press the `/` button beside `+` in an empty box (it steps aside once the box holds text), for the chat's commands: a menu above the box lists them, filtered as you type, with ↑/↓ to move, Tab or Enter to pick and Esc to close. A command only counts from the chat: the same text in a tracker comment reaches the session as written.

**`/handoff`** asks the session to hand the task over to a fresh one: it writes its handoff note, and Even Keel starts the next session on the note, as on a full context. Words after the command (`/handoff option 1 is the one; keep the tests`) go into the request for the note. It works in every state of the session — idle, mid-turn or answering its question — and the chat shows the message as you typed it.

**In a Claude session** the menu also lists, each under its own heading:

- your own commands and skills from `~/.claude-config` ([your Claude Code configuration](hub-machine.md#your-claude-code-configuration-on-every-machine)) as the hub has them;
- the skills and commands of the project's [packages](packages.md), named `/plugin:skill`.

A row shows the description its file gives. A skill hidden from Claude Code's own `/` menu is hidden here too, and a task's session leaves out the skills [Trim the tools](config-sessions.md) takes away from it. The menu is read again each time it opens, so a changed configuration or package shows without a restart. Even Keel's own commands win over a skill of the same name. Such a command or skill goes to the session as you typed it, `/name` and its words, and Claude Code runs it.

**In a Codex session** a skill is called as `$name`, so its menu lists your skills and the packages' skills (`$plugin:skill`; Codex has no commands) and puts the one you pick in as `$name`; typing `$` at the start of a message opens the same list. **Trim the tools** does not reach Codex, so nothing is left out for it.

Other agents call skills their own way, so their menu has only Even Keel's commands.

## When something fails

- **A turn stopped on an API error:** send a reply from the chat to resume the session. While the agent is still working or retrying the request, your message waits as during any turn.
- **A turn a restart broke off:** a Codex, OpenCode or Copilot turn ends with Even Keel itself, so an update or a restart of the machine leaves the session standing midway. The chain row says "turn broke off by a restart", and the chat offers **Continue**: it sends the session a message to check what it left done and go on. Any message of your own does the same; nothing happens until one is sent. To have the chain do it by itself, for example after a night update, turn on **Continue a broken-off turn** in the project's settings, **Sessions** tab: three minutes after the restart the chain sends that message to a session nobody wrote to, once per turn.
- **OpenCode silent for 30 seconds:** Even Keel looks for a stream error of that session in its account's log. A usage limit then waits for its reset as usual; another stream error shows its message and lets you send a reply or choose **New session**.
- **A reply that cannot be delivered:** Even Keel says so and leaves the chain running; the message comes back as [a message that missed its session](#writing-while-the-session-works) does, and you can retry once the cause is resolved.

## Keys

- On a computer, Enter sends a reply and Shift+Enter starts a new line; Ctrl+Enter and Cmd+Enter also send. Enter that confirms IME input does not send.
- In the window of an answer to a selected phrase, Enter adds the answer to the message, Ctrl+Enter or Cmd+Enter sends the whole message at once, and Esc closes the window and keeps what you typed.
- In a question's "Other" field, Enter goes to the next question or submits the last one, while Shift+Enter starts a new line. On a computer, selecting an option never advances by itself.
- On a phone or tablet, Enter starts a new line: use the buttons to send or go to the next question, or tap an option of a one-answer question.

When a reply cannot go yet, the empty box and the tip of the send button say why. The box grows to five lines and then scrolls.

## Project chats

A project also has chats of its own, sessions without a task, in the same window: starting one, renaming, archiving and going on in a new session are on [Project chats](project-chats.md).
