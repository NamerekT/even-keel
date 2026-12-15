# The chat: the turn line, delivery and the feed

The line of what the session does now, how a sent message is delivered and marked, mail to a working session, the message menu, how the feed follows its end and how a live transcript window reads. The field itself is in `composer.md`.

## The turn line

BTN-183: while the session's lamp is `working`, a line under the feed shows the time since the turn began (`formatElapsed`, ticking every second on the page) and what the session does — "Running: " and the running call's tool line, or "Thinking"; a turn that ended while its background command runs waits for that command instead (BTN-960).

- **From the window's own reads** (`Feed.turn` of `GET /api/sessions/<id>/transcript`), not the state, so a call starting or ending broadcasts no state. A Claude turn begins at the last prompt that is not a meta line (task notifications too), and a call is running from its `tool_use` until its `tool_result`.
- **No token count**: the transcript writes an answer's `output_tokens` only once the answer is done, so a count would stand still while the model thinks and then jump.
- **Mostly "Thinking".** A `Read` or a `grep` returns in milliseconds, and the seconds between calls are the model generating. A Codex turn begins at `task_started`, and the rollout writes a call only once it has finished, so Codex always shows "Thinking".
- **The row** (`TurnRow`, BTN-1427): the elapsed time is a grey `.count-badge` pill right after the lamp, before the action, of a fixed width (`.transcript__turn-time`), so the action's text starts at one place, never moves on a tick, and a long one is cut with an ellipsis while the pill stays whole; the pill's tip says when the turn began ("The turn has been going since 16:05").
- **The command against its usual time** (BTN-1303): while the turn runs a command whose usual time is known ([how long a call ran](media.md#how-long-a-call-ran-btn-1303)), the row shows "0:28 / usually 0:40" between the pill and the action (`runningCommand`, `.transcript__turn-usual`): the command's own clock, from its line, always as a clock; the pill keeps the turn's time. It is a fact of its own with a gap, not glued to the action by a " · " ([design](../../design.md)). `dev:fake` `?took=running` shows it on ABC-5.
- **Whose turn** (`turnSession`): a task chat's session (`ChatTarget.session`) or, in a window without one, its own `session` prop — a project chat's (`ProjectChatWindow`), whose window draws its field through `foot`. None during a handover: the loader takes the line's place, its phase and time side by side.
- **dev:fake**: ABC-5 runs a shell command, the rest think (`?parallel=2`, the chat of DEMO).

### Stop the command

BTN-2129. A running Bash or PowerShell command of a live Claude session has the button "Stop the command" (`StopCommandButton`, `web/src/pages/CommandStop.tsx`); what the press does is in [`docs/chain/background.md`](../../chain/background.md#stopping-one-command).

- **Where: one button a command** (BTN-2143). The command the turn line names, also a background one the turn waits on, has it at the right end of that line alone: the line is in sight at any scroll, and the place of the press does not move. Every other running command (in the background beside the turn, a parallel call) has it in its row of the feed. The window takes one phase (`useTurnPhase`, `web/src/pages/TurnLine.tsx`) and one call from it (`turnCall`) for both: the line draws that call's button and its row leaves it out (`CommandStopContext.inTurn`). When the line names no command it can tell, or is not drawn (an answer on its way, a turn that is over), the rows keep theirs, so no command is without one.
- **Under a folded group** stand the rows of its running background commands, so the button is in sight. The row stays when the turn begins to wait for its command and the button goes to the turn line: the feed does not move. A row is as high with the button as without it.
- **When** (`stoppableCalls`). The window has a reply box, the session is live and no handover is on view; a foreground command only while the turn goes, since a turn that was cut off leaves its call without an end.
- **After the press**, with no confirmation, the command is being stopped until it leaves `Feed.commands`, a refusal comes, or 30 s pass after the answer. The turn line says so in its text, "Stopping: " in place of "Running: ", and its button only dims, keeping its words and width; a row of the feed says "Stopping…" in the button. A refusal stands in a red banner over the turn line.
- **Stopped** reads "stopped by the user" in the command's row, in the grey of the row: the group does not count it as failed, and the **Checks** tab takes its outcome as unknown.
- **On a phone** (760 px and below) the button is its icon alone, with the words in `aria-label`: with them the turn line had 5 px left for the command. A pressed one in the feed shows the word "Stopping…".
- **dev:fake**: `?stop=on|stuck|refused` ([chain states](../fake-states/chain-states.md)).

### The delivery phase

BTN-188. An answer stops the session and resumes it with the answer (7–10 s), and the transcript still ends in the turn before. `turnPhase` (`web/src/pages/turnPhase.ts`), one pure function, makes the phase from what the window knows, and its `delivering` phase does two things: it keeps the old turn's tool off the line — from the send until the answer lands the line draws nothing, and the clock of the message's delivery mark tells it (BTN-1362) — and it fixes where the next turn's clock starts.

- **What the window knows**: the last reply sent from this window (browser clock), the chain's delivery in progress (`ChainBlock.answering`, the `starting` of a `CurrentTask` that is `answering`) and the journal's last answer to the session (`TaskSession.answeredAt`, also written for a session answered after its chain stopped, `deliverLoose`, and for a tracker comment's answer).
- **Landed** once the transcript has a turn begun at or after the answer, or a prompt or an answer line written after it, or three minutes passed (the hold of `ResumeHolds`); while the chain still delivers it, it has not.
- **The clock** runs from the send, and the turn the answer began goes on counting from it — "Thinking" with the same count, no jump back when the prompt lands; a turn begun more than three minutes after the answer counts from its own prompt.
- **Allow and Deny are no such answer** (BTN-2131). A decision on a waiting tool call ([Permission dialogs](../../sessions/chat.md#permission-dialogs-btn-269)) neither stops nor resumes the session and leaves no reply in its transcript, so there is nothing to wait for: the window leaves it out of `answers` (`decisionOf`, `web/src/pages/askPick.ts`), the journal marks its entry `approval` and `answeredAt` does not move, so a window reopened or on another device does not wait either. The line tells the running command as soon as the session works again, its clock from the start of the turn.
- **Codex** is the same: its answer is a new `codex exec resume`, the new turn begins at its `task_started`.
- **dev:fake**: an answer from the chat stays in the delivery phase for three minutes, since the fake transcript gets no new prompt.

## The delivery mark

`DeliveryMark` in `web/src/pages/DeliveryMark.tsx`, `sentFeed` in `web/src/pages/sentLines.ts`, in the task's chat and the project chat alike. Under every user bubble, left of its time, an icon:

- **a muted clock** while a sent or queued message is awaiting its transcript line ("Delivering"; its hands turn, and stand with reduced motion). The send itself — `deliver` of `useLive`, `web/src/live/actions.ts` — stays off the top bar, which a delivery of minutes would leave running (BTN-1393);
- **two green checks** once the transcript holds it ("Delivered at HH:MM", the transcript line's time; every user line of the transcript shows them), or, for Allow and Deny, once the service took the decision: the transcript gets no line of it (BTN-2131). Words or files sent with Allow go on as a message of their own, so that bubble keeps the clock until they land; with Deny the words are its reason;
- **a red sign** when the server refused it ("Not delivered").

The words are the icon's tip (`Tipped`), never a `title`.

- **A refused line** stays in the feed without its answer card, while its text and files go back into the draft; it counts as no answer to its question, and the next send takes it out.
- **One React key.** A sent line and the transcript line that lands for it share one key (`sent-<id>`, one matching transcript reply per send), so the bubble is the same element through the landing however many lines arrive before it: no blink, no jump of the scroll, only the icon changes.
- **The text as the transcript keeps it.** A send matches its queue, letter or transcript line by text through `promptText` (`src/sessions/promptText.ts`), the same cut the transcript's reader makes: `\n` line ends, at most one blank line in a row, no blank edges. A paste with wider gaps would otherwise stay a second bubble with the clock above the delivered one (BTN-1881).

## Mail to a working session

BTN-1490. The send button stays available while the session listens, with its hook or steering tip, and each send echoes into the feed at once.

- **Shared marks.** Mailbox rows and CLI queue entries seen in this window carry the same delivery marks, messages from Remote Control included. The clock turns to checks when the matching user line appears in the transcript, after an inbox delivery or a resume too. The bubble and its pictures keep their keys throughout.
- **A letter the window did not send** (a window opened later, a send from another device) lands on a transcript line stamped no earlier than its `postedAt` while it waits. Once its row is `delivered` the stamps no longer count: `postedAt` is the hub's clock and the transcript line a machine's, and a machine clock behind the hub's left a hook's message twice, delivered and still on its way (`SentLine.delivered`, EKR-181). A waiting letter never takes an earlier line of the same words.
- **A send's letter.** A send claims a letter that matches it and was not in the mailbox when it was sent: the send keeps the ids of the letters there (`seenMail` of `SentLine`, and of an upload in `web/src/pages/mailRecovery.ts`), never the highest one. A session elsewhere gets letters from the hub's mailbox and its machine's, each numbered on its own ([chat](../../sessions/chat.md)): a highest number left the machine's next letter unclaimed, a second bubble with the clock in the window it was sent from until it was opened again (BTN-1983).
- **After the first read.** They join the feed only after the window's first read of the transcript: until then a window with a session shows the loader, a reopened project chat's first message included, and does not look starting (BTN-1698, `shownLines` in `web/src/pages/sentLines.ts`); only a message sent from this window, or one with no session to read yet, shows before the read.
- **A returned message** shows the red mark with the reason (question, stopped session or closed task). Its text and locally submitted attachments go back ahead of the current draft once: the draft keeps the original files while mail waits and records which returns it has restored. A browser that lacks the original files puts their session paths in the draft.

## A message's foot

BTN-1954, `MessageFoot` and `AgoTime` in `web/src/pages/MessageFoot.tsx`, `web/src/pages/messageFoot.css`.

- **Where.** Under the end of each finished turn — the agent's last text before the next user line, and the feed's last text only while no turn runs (`turnEnds` in `web/src/pages/turnEnds.ts`); a turn that ended while its background command runs counts as ended, the foot above the line that waits for it (EKR-154) — and in the stamp under each user bubble, beside its delivery mark. Calls and texts in mid-turn have no foot: their time stands in the left margin on pointing, on a desktop only, short as on a chat card, "30m ago" (`formatAgoShort`, a date from 24 hours on; BTN-1958). The margin (`--time-field` in `transcript.css`) is wide enough for the longest short form, the Russian "59 мин назад".
- **What.** A copy icon (the message's markdown, a check mark for a second; no icon without a clipboard), the time since the message, and on the feed's last text "Accept as answer" while `ChatTarget.accepts` (`button--small`, through the composer's handle as the banner).
- **Time** reads "just now", then `Intl.RelativeTimeFormat` minutes, hours and days up to 7 days, then a short date, with the year when it is not this one (`formatAgoLong` in `web/src/format.ts`); it moves on by one shared 20 s clock (`useSharedNow` in `web/src/layout/useNow.ts`); its tip is the full date (`formatFullTime`).
- **Desktop** (`(hover: hover) and (min-width: 761px)`): the foot fades in on pointing at its message and its room is held all the time, so nothing moves. **Phone**: always shown, its icons 44 px (BTN-1947).

## The menu of the agent's last message

BTN-1363, `MessageMenu` in `web/src/pages/MessageMenu.tsx`, the look of `MoreMenu`'s list.

- **Opening.** The last text line of the feed opens it on a right click; a touch screen has no button for it, its items being in the message's foot (BTN-1954). A finger's long press stays the browser's: its word selection and its own menu, so the user can select a part of the text (BTN-1896). A `contextmenu` that follows a touch `pointerdown`, or carries `pointerType: 'touch'` (Android's long press), is not taken.
- **Items**: "Accept as answer" while `ChatTarget.accepts` (it goes through the composer's handle, so a refusal is the same banner) and "Copy text" where the page has a clipboard.
- **Closing**: Escape, Tab, a press elsewhere, a scroll and a resize. Text selected in the message keeps the browser's menu, and so does a message with no item.

## Reply to a selection

BTN-2028, `SelectionReply` in `web/src/pages/SelectionReply.tsx`, the quote rules in `web/src/pages/chatQuote.ts`, the insert in `CommandText`'s handle (`quote`).

- **Opening.** Text selected inside the feed — both ends in it, more than blanks — gets a small popover with "Reply": the shape of `MoreMenu`'s list, its fill and frame tinted with `--accent`, since `--surface` alone is almost the feed's own colour in both themes (BTN-2140, `.selection-reply` in `transcript.css`). A mouse shows it on release; a finger's selection, which moves its handles with no pointer events, after it stands still for 250 ms. On a pointer it stands 6 px over the selection's first line, centred on that line's selected part whichever way the selection was dragged, as in Claude desktop (BTN-2049), and under the selection's end when the feed has no room above. The line's parts are read from the selected text nodes, not `range.getClientRects()` alone, which gives a wholly selected paragraph's box before its lines. The menu hides while the feed scrolls the selection away. A selection in the message field, and a window whose field is not shown (a question's panel in its place), get no menu. Not the right click and not a long press: those stay the browser's and the system's (BTN-1363, BTN-1896).
- **Under a finger** (`pointer: coarse`, BTN-2125) the menu does not follow the selection: the system's own callout stands over it on Android, over or under it on iOS, and a page can neither ask where nor add an item to it. So "Reply" keeps one place while there is a selection, scrolled away or not: centred 12 px over the feed's end, right above the field and its status line. When the selection's end is so low that a callout under it (`CALLOUT_REACH`, 96 px) could reach that place, the menu stands at the feed's top, under the header. One rule for every phone, not one per system. A `ResizeObserver` on the feed moves it as the keyboard folds or the field changes its height.
- **The quote** is plain Markdown, the selected text verbatim with `> ` on each line and `>` on a blank one, so any agent finds it in its own message. The feed's chrome — times, "Used N tools", the message's foot, the compaction line, "Show more" — is `user-select: none` (`transcript.css`), so a selection across messages quotes only their text.
- **Where it goes.** At the field's last caret (the end while the field never had one): the line is cut at the caret, the text before stays above, then the quote, a blank line and an empty line for the answer with the caret on it, then the text after. One blank line separates the quote from the text above and from the answer, never two in a row, none at the very start. The focus goes back to the field, so the next quote lands under the answer typed so far.
- **The scroll** (BTN-2125). `setSelectionRange` does not scroll a textarea, so after the insert `centreCaret` (`web/src/pages/caretScroll.ts`) puts the caret's line in the middle of the field, or as near as the draft's ends let: the quote stays in sight above it. The line's place is measured on a copy of the text laid out for a moment in the field's look (`.chat__mirror`). A phone's keyboard comes up after that and the field changes its height, so the scroll is set again at `KEYBOARD_SETTLE_MS` (`useChatViewport.ts`, the last at 800 ms) until the reader types, scrolls or taps in the field.
- **Undo.** The insert is the smallest changed piece through `execCommand('insertText')`, so Ctrl+Z takes the whole quote back and the draft is saved as with typing; a browser without it gets the value set.
- **In the feed** the user's message draws each run of `>` lines as a quote block (`quoteParts`, `bubble__quote` in `ask.css`).

## Task keys in the feed

BTN-2027: `ChatTaskRefs` (`web/src/pages/ChatTaskRefs.tsx`) around `TranscriptLines` in `TranscriptWindow`, the context and renderers in `web/src/ui/taskRefs.tsx`.

- **What becomes a button.** A whole task key of any project's prefix (`prefixesOf`: the trackers' prefixes and each feed's) in the session's text, in inline code that is only the key (`remarkTaskRefs(prefixes, { code: true })`) and in the user's own messages (`RefText`) — once Even Keel knows the task, open or closed. A foreign prefix, a task that does not exist, code blocks and keys inside a link's own text stay as written. A link whose whole text is a known key (`[BTN-12](any address)`) opens the card too; Ctrl, Shift, Meta and the middle button keep the address. A link with more text than the key is the author's link.
- **Knowing a task.** The poll's tasks are known at once. The rest of the feed's candidate keys go out in one batch (`knownTasks` in `web/src/pages/knownTasks.ts`: collected until the next tick, one `POST /api/read/tasks/known` `{tasks}` → `{tasks}` of the existing ones); a miss is asked again after 5 minutes, never per key. The server (`knownTasks` in `src/tracker/known.ts`, `TaskControl.known`) takes at most 500 keys, answers those of its own state without a call and asks each tracker once for the rest (`tasks(ids)`); a tracker that is off or fails knows none of its keys.
- **The card over the chat.** The project page gives `CardOverContext`: a key opens that task's card — of whatever project — on top of the chat, which stays open with its scroll and draft. A card already open under the chat is raised (`lift`: the dialog closed and shown modal again), not left changed underneath. A page without the context (no card to open) leaves the keys as text.

## A refused sign-in

BTN-2024: `SignInCard` and `useSignInEntry` in `web/src/pages/SignInCard.tsx` (`signInCard.css`), from the state's `signIns` (`SignInCard` of `src/sessions/signins.ts`), in the task's chat and the project chat alike. The wait behind it is invariant 1's exception 16 ([`exceptions.md`](../../chain/exceptions.md)).

- **Where.** A session whose last request was refused for its sign-in (`apiErrorKind` `auth`, the transcript's `SIGN_IN_ASKED` lines) gets the card in place of its newest refusal line (`SignInCard.at`, the refusal's time); older refusals stay plain error lines. A card whose line the feed does not hold yet stands at the feed's end, while it is out or waiting. The footer's account chip turns red (`AccountTag`'s `out`) while the card is out or waiting. A folder signed out tells the session no e-mail, so the chip is then named by the folder (`StatusFacts.folder`, `SessionView.folder`) as on the card, both through `folderAccount`: the hub's folder, or the one of the card's machine (BTN-2116).
- **Phases.** `out` — red, the account (and the machine elsewhere) as plaques, **Sign in** (primary) and **Another account…**; `waiting` — blue, **Don't continue**, and **Sign in** again while no sign-in window runs; `continued` — green, no buttons; `restarted` — amber, the session went on in a new process; `failed` — red, **Another account…** only.
- **Sign in** sends `session/signin` (`SessionControl.signIn`): the server arms the wait and starts the sign-in into the session's folder on its machine, so the accounts page's own sign-in dialog opens for it. **Don't continue** sends `session/signin/cancel`.
- **Another account…** opens a project chat's "Continue in new session…"; a task's chat closes and goes to the accounts page, where the project's account is switched.
- **The hidden continue.** `SIGN_IN_CONTINUE` is never a bubble: the transcript's reader leaves out a user line of exactly that text (`userLine`).
- **dev:fake**: `?signin=out|waiting|continued|restarted|failed` puts ABC-5's chat in that phase (`web/src/live/fakeSignIn.ts`), its two commands answered in the fake.

## Following the feed's end

The chat and the Activity feed follow their end through `useFeedPin` (BTN-1372). A resize observer keeps a pinned chat at its end through new messages, composer changes and image loads; typing in a field of the same window puts it back at once, since a delete that leaves an empty last line makes Chrome clamp the feed a line up for a frame (BTN-1967). A wheel, touch, scrollbar or keyboard scroll lets the reader move away. A folded message that was never opened does not scroll its toggle into view as it mounts.

**The button to the end** (BTN-2147, `FeedEnd.tsx`). A transcript window — the task chat, a project chat and the read-only whole transcript — shows a round `.icon-button` with a down arrow while `useFeedPin`'s `away` holds: the feed is unpinned and more than `AWAY_GAP` (56 px) from its end, so its last line has already left the view and the button covers none of it. It sits in a zero-height strip between the feed and the foot (`feedEnd.css`), so its coming and going moves nothing: on a computer the 36 px button stands in the right side field beside the text column, never over the text, the turn line or a question form; on a phone at the right edge over the feed, its `::after` widening the target to 46 px. A press keeps the focus in the field (no folded phone keyboard).

- **The mark.** `useFeedNews` counts what the session says to the user — its texts and its questions — and marks the button when that count grew since the feed was last at its end; a tool call alone is work, not news, and leaves the button plain. The tip and label change with it ("To the end: there are new messages").
- **The press** (`toEnd`) glides to the end with a smooth scroll, or jumps there under reduced motion. A glide is a timer: each scroll event restarts it, content arriving mid-glide retargets it through `pin()`, and 250 ms without a scroll (`GLIDE_STOP_MS`) ends it by pinning. The reader's wheel, touch, key or press on the way cancels it, as any other reader scroll. `release` lets go of the end without a glide (the jump to a call from the checks uses it).

**New lines glide in** (BTN-2148, `feedFollow.ts`). A transcript window passes `useFeedPin` the selector of its list (`.transcript__lines`) and calls `follow` after each change of its lines in place of `pin`. An entry is new when its DOM node was not seen before, so a sent message whose transcript line takes its place (one key, `sentFeed`) and a lone call that grows into a group (BTN-2127) never come in twice.

- **The glide.** New entries fade in (`data-fresh`, `fade-in` over `--motion-appear`, opacity only: the height `contain-intrinsic-block-size` remembered for the skip stays, BTN-1935). A pinned feed glides to its end in one `requestAnimationFrame` run over the same `--motion-appear`, eased out, its target read again each frame, so late layout is taken on the way. More lines mid-glide start one new run from where the feed is, never a queue. While the run goes, `pin()` and the feed's own scroll events leave it alone; the reader's wheel, touch, key or press stops it at once, and their scroll decides as usual (`afterScroll`).
- **A long answer opens at its start.** A session's text answer (`data-answer`, `isAgentText`) among the new entries that does not fit into the view stops a pinned feed with its first line `ANSWER_ROOM` (8 px) under the top edge, and the feed lets go of its end: the lines after it move nothing, the button to the end shows and pins again. A call or a question, however tall, goes to the end. The stop holds under reduced motion and on a catch-up too, as a jump.
- **No motion for what the reader did not watch.** The window's first lines and a new session's after a handoff (`refill`) show at their end at once; so do lines rendered with the tab in the background, those read within `QUIET_MS` (1 s) of coming back to the tab, and the first read after a failed one (`hush`). A tab that goes to the background mid-glide ends it at its place, since it draws no frames. Reduced motion: no fade, no glide.
- The Activity feed of the session panel keeps `pin` alone: its lines jump.

## How a live transcript window reads

- **When.** The window reads its session's transcript when the service says the file changed, and every 5 s besides in case a word was missed. Each read folds the whole file again.
- **The watch.** Reading registers the file with `TranscriptWatch` (`src/sessions/watch.ts`, the file from the optional `Agent.feedFile`): an `fs.watch` on it, whose events settle for 100 ms into one SSE `transcript` event `{sessionId}` (`EventHub.signal`: `broadcast` drops a frame equal to the last one, and this one always is). A file nobody read for 30 s is dropped, and a watcher that fails is dropped and logged while the poll goes on. Seen live on Windows ([verified](../../verified/page.md)).
- **The cards and the chain** keep `SESSION_POLL_MS` (3 s), since each tick starts `claude agents` once per account folder (~260 ms each).

## `POST /api/session/answer`

It takes `{project, task, sessionId, ask, answers, text, files: [{name, data}]}`: `ask` is the open question's `tool_use` id or `null` for a plain-text question, `answers` maps the question text to the answer (labels joined with `, ` for `multiSelect`, the Other text as is), `data` is base64. The route alone accepts a body up to 64 MB. Refusals are the codes of `Dispatcher.answerable` (`docs/chain.md`).
