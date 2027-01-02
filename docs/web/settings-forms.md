# Page: the settings forms

What both settings pages share — the shared settings `/settings` (`docs/web/config.md`) and a project's panel (`docs/web/project-settings.md`): the layout of a form, inheritance marks, tables and selects, the draft and its save bar, token fields, table drafts, the provider choice. Parts both forms share are in `web/src/pages/settingsParts.tsx`, styles in `settings.css`; the general look is `docs/design.md`.

## Layout

BTN-337.

- A tab's fields are grouped into section cards (`Section`: a title, its "?", an optional `aside` at the right, `danger` for the red frame). The card's head is a band across its top (BTN-343); head, row name and value read as three levels.
- A group of `/settings` and a tab of the panel open at their head (`useTopOnSwitch`), however far down the last one was read. The place is measured before the switch too: a group that opens with a loader is short, the browser clamps the scroll and the head looks on screen, then scroll anchoring carries the page down as the data grows in. The panel's form has no `key` by tab: its save bar has to live through the switch.
- A short field is a `Row` — the name at the left, the control at the right, every control `--control-width` wide so the right edges line up. Under 340 px of form the control goes under its name; a switch takes only its own width. A text field, a table or a grid goes full width under its name.
- An on/off setting is a `Switch` (`role="switch"`, `SwitchField`), not a select or a checkbox; `brief` stays a select, its third value being "auto". Checkboxes and radios stay native inputs, drawn by the global rules in `web/src/styles.css`.

### Explanations

- A field's explanation is not a line under it but a "?" after its name (`FieldHead`, `HelpTip`), opened and closed by a press, not by pointing, with the same tip as the facts (`useTip`). It is pale until its row or heading is pointed at (`@media (hover: hover)`) and out of the Tab order, so Tab goes from field to field.
- Neither a tab nor a block gets an explanation line (BTN-324): Check and CI of `/settings` has a "?" by the tab's title, the profiles one by their heading, "Remove project" one by its name, and why a tracker or a feed's profile is locked (`trackerLocked`, `feedLocked`) is in the "?" of that field.
- Only an error, a warning or an empty state stays a line of text; a credential's row (an environment variable, "Credentials" in `docs/web/config.md`) keeps its short description beside the name.
- The settings apply at once, with no restart; that is said once, in the legend's line for the Settings tab (`t.help.signs.settings`), so the project panel's head has no "?" of its own.

## Inheritance

- One mark (`Inherit`, in the field's head or under a grid cell): the control always shows the value in force; an inherited one has a dashed "shared" chip, an own one an "own" chip with `InheritIcon` that goes back to the shared value (it names that value in its tip; unlike the "was … ↺" undo of an unsaved change).
- Editing an inherited field makes it own: a select or switch writes its value; a field kept by an `own*` flag (`ci.kinds`, `ci.waitMinutes`, `stats.checkpointTokens`, the three shares as one) is copied from the shared values first (`ownEdit`), so the fields are never greyed out.
- Edited back to the value it inherited, a field that started inherited inherits again, unchanged: a select, a switch, the provider and the protection go back to '' (`inheritedEdit`), an `own*` flag back to off (`ownEdited`, both in `settingsDraft.ts`); one that started own stays own.
- The protection compares by its rules, not its text (`sameProtection`), so groups switched back in another order are no change.

## Tables and selects

- A list of single values is `TagList` (`web/src/pages/TagList.tsx`, BTN-2357): the hidden skills, the button words, the allowed addresses and sites, the milestones. How it looks and what its keys do is in [`docs/design/fields.md`](../design/fields.md#controls); what is counted without the page is in `tagRows.ts` (order, search, repeats).
  - The order shown is not the order stored: with `factory` the user's own values stand first and those Even Keel came with follow by the alphabet of the page's language, while a tag keeps its place in the setting (`Tag.at`). A factory value put back goes to its factory place (`withTag`), so the list equals the factory one again and is no change.
  - `finds` widens the search beyond a part of the value: a button's text finds the word that catches it, by the service's own `isRisky`.
  - The tags show a portion at a time under the list foot ([`design/lists.md`](../design/lists.md)); a search cuts what it finds the same way and keeps the height the list had without it, so the field under it stays under the fingers.
- A list of several columns is an editable table, `RowsTable` (`web/src/pages/settingsTable.tsx`). A cell edits in place, long text wraps, the trash removes a row, the last row adds one once its cells are filled (Enter, or Ctrl+Enter in a multiline cell; Enter never submits the form). A column may take `options` (a select); the first column is the key and cannot repeat; `keyOf` says how two keys compare (the dictation's corrections ignore case).
  - **A long one folds** (BTN-2565) with `fold`, the words of the line for so many hidden rows: the last six stay, the rest stand behind a line under the head, the bottom edge of the last hidden one showing under it (not pressable, hidden from a screen reader). One hidden row alone is not worth it, so up to seven are whole. An added row is among the last and so seen; an empty cell or a repeat in a hidden row opens the table, or the save would be held for no visible reason. The corrections of Settings → Dictation and the moved folders of Stats use it.
- The field values stay '\n' texts in the draft (`rowsOf`, `linesText`, `pairOf` in `settingsRows.ts`).
- A select across the page is `web/src/ui/Select.tsx`, not a native `<select>`: a combobox button with a listbox in a `popover` portalled to the button's closest `<dialog>`, else to `document.body`. The reasons: inside a `<label>` a press on an option would click the button again, and a modal dialog makes everything outside it inert, so a list in the body would show over the task card but take no clicks. Keys are in `selectKeys.ts`; Escape closes only the list.
- An option may carry an `icon` before its label and an `aside` after it (a muted `.select__note`, the unsaved dot), both shown in the button too.
- A long list takes `search` (the plugin pick of "Add a package", hundreds of plugins): a field atop the open list takes the typing, a printable key on the closed button opens it with that key. The list keeps the labels holding every word (`filterOf`; an option's `keywords` are read with its label, so the plugin pick, whose marketplace is its `aside`, BTN-1383, still finds a plugin by marketplace), those starting with the query first, then those with a word starting so. Arrows and Enter pick, Escape and Tab go back to the button.
- Every text field has `autoComplete="off"`: the browser's history of earlier values is noise in settings, names and searches. Only the git name and email of the setup keep `name`/`email`, and secret fields get theirs from `secretInput`.

## The draft

BTN-128, `web/src/pages/settingsDraft.ts` (pure, with tests); `settingsStore.ts` holds it.

- A `{ base, edit }` per field, kept at module level per scope (`project:<KEY>`, `shared`, `feed:<project>:<feed>`): closing the panel, Esc or leaving for Backlog/CI keep it, a reload drops it. A field typed back to its base is not changed.
- A changed field gets a stripe and an undo arrow in its head line, after the name and the chips, with "was: …" in the arrow's tip (`marksOf`). Nothing is added under the field, so a change moves nothing on the page: a grid cell's arrow goes in its column's head (`cellMark`), a field without a head puts it beside its buttons or in its section's heading.
- A field kept own by an `own*` flag has one arrow for the flag and its values (`Marks.note` with several keys): "was: shared" when it turned own, else its value. The checkpoint shares keep an arrow per share while they stay own, and one in the group's head once they turn own or shared.
- In the chain rules' tables the row reset shows only on a row whose value differs from the inherited one, not on every row of an own list.
- A changed tab gets a dot (`UnsavedDot`), and so does the outer Settings tab when any group is changed (`useSettingsDirty`).

### The save bar

- The sticky bar at the bottom (`SaveBar`) shows only when the open group is changed and holds its place while hidden, so its showing up neither moves the form nor covers the last field. In the side panel it sticks to the card's edge (`bottom` takes the panel's padding back, else the fields show through below it).
- It fades out with its last words: a save that has just landed must not say "unsaved" on its way.
- Gray undo reverts the group, the green check saves only its fields, a save error goes under its field.
- A save holds the bar at "Saving…" with both buttons off from the press until the state brings the form's saved values (`useLanding` over the saved values, `SAVE_LANDING_MS` 15 s from the command's answer, BTN-1318). The draft settles only on that state, so without the hold the check came back on in between and a second press saved again. Past the limit the bar says the save went through but the page has not got the values yet, to reload it, and the buttons are on again. The project panel, the shared settings and a profile's rules (its rules and status moves together) hold the same way. ("Landing" here is the save's values reaching the page — not a merge's landing, `docs/chain.md`, nor a task's place in the chain.)

### Changes under a draft

- When the settings change under a draft (`rebase`), untouched fields take the new values silently. A field changed in both gets "the file now has: …" in the arrow's tip, and its undo goes to the stored value, while saving overwrites it on purpose.
- Each such change is kept into the stored draft (`settled`, BTN-598): a field saved and then changed back by the service — the CLI dialog's "Use installed CLI" after a save of "Checked" — starts from the saved value, so it takes the service's value instead of showing the old edit again.

## Table drafts

- `Draft.adding` keeps a table's unfinished row with its field (`PendingRow`: cells, encoded field value, validity and whether validation was shown). Text other than whitespace starts a row; an automatically chosen select does not. The field and tab become changed immediately.
- `sent` includes the row without requiring Add, while `edited` and `reverted` clear it with the field. A rejected save keeps the row and its validation; `rebase` clears it once the stored value matches the whole submitted field. Navigation keeps it in `settingsStore`, and reloading drops it.
- `TagList` keeps a typed text as the pending row only while it finds nothing in the list: a text that finds something is a search, and counted as pending it would mark the setting changed and be saved with it.
- `TableDraft` supplies the draft to `RowsTable` and `TagList`. In a `RowsTable` incomplete rows and duplicate keys block submission; leaving the adding row or pressing Save marks its missing cells with the field-error style. Whitespace is trimmed on submission. Add and Enter still append a row and clear the adding cells (Ctrl/Command+Enter in multiline cells).
- Source windows also validate pending rows in their other tabs and open the tab holding the error. The project wizard keeps its table input with its other fields and includes it in both checking and adding. A milestone mode uses the pending value too; explicitly changing the mode or restoring inheritance applies to that whole value.

## Token fields

A token count — `stats.checkpointTokens`, shared and per project, and the window of a launch profile — is a `TokensInput` (`web/src/ui/TokensInput.tsx`, the parsing in `tokens.ts`, with tests).

- It takes `300000`, `300,000`, `30.000`, `300 000`, `300k`/`300к`, `1.5k` and `1m`, groups the thousands with a comma while they are typed, keeps the caret among the same digits, takes a Backspace or Delete on a separator for the digit beside it, and turns `300k` into digits on blur.
- The draft holds the digits without separators, so a count typed back as it was is no change.

### The threshold under a share

A checkpoint share that Claude's own compaction brings down ([checkpoint](../sessions/checkpoint.md), "Before the compaction") has the threshold in force in a strip under its field, "at most 173k" (EKR-206): `ShareStrip`, the numbers from `checkpointCuts` (`web/src/pages/checkpointCuts.ts`), which calls the service's own `withinWindow`.

- It follows the draft: the shares, the switch of the handoffs, the pinned threshold and the launch choice — its account's agent and the `window` of its launch profile (`launchSettings`).
- With no window in the profile, the window is the largest one of the live Claude sessions the form speaks for (`liveClaudeWindow`): the project's own ones, or for the shared form those of projects without a launch profile or agent of their own. None live — no strip.
- No strip under the late and hard shares where the plugin's own thresholds (250k, 300k) come first anyway, as with a 1M window; the first share has none to come before (BTN-2436). No strip at all with handoffs off or a pinned threshold; and where the launch runs on an account of another agent.

## The launch choice

What sessions run on (BTN-2104; the model behind it is `docs/sessions/models.md`, "Run profiles") is one field, "Profile and account", the same on every level: shared settings → Launch profiles, project settings → Sessions → Launch, and the task card (`TaskRunPick`). It is `LaunchPick` (`web/src/pages/LaunchPick.tsx`, what it computes in `launchChoice.ts`, with tests), a `Select` with a search.

- **The list** is the profiles, each a head with its run label and the accounts of its agent under it, so one press picks both. A spent or signed-out account stays pickable and says what the sessions will wait for; an account known not to have the profile's model (`modelLacks`, BTN-2113) stands last with "no model", pickable too; a profile whose agent has no account keeps one disabled row with the reason. First comes "as the level above" with the name it stands for, last, under any search, "New profile…" and, on a task only, "Own setup…".
- **Accounts only a machine has** (BTN-2617, `launchAccounts`, `web/src/pages/launchAccounts.ts`, with tests). Where the level's sessions may run on machines — a project's settings and a task's card (every machine of the project's list, `projectMachinesOf`), and a machine's own levels (that machine) — the list also offers the folders only they have, each under its folder's name with the machines at the right, found by their names too. Left out: a name the hub has a folder of, a folder standing for a hub account, one another folder replaced (`worksIn`). The shared settings offer the hub's accounts alone. The field's labels and the strip under it read the same widened view (`only` marks the added ones), and a new profile of the same agent keeps such an account, the hub having no route to judge it by.
- **What the level above already says is not written** (`ownChoice`): picking the project's own profile and account on a task leaves the task without a run. In a project the field covers several keys of the draft (`profile`, `provider`, `accounts.<provider>`), with one mark and one undo.
- **Where a new profile lands** (`accountWith`, BTN-2113): on the account in use while it has the model, else on one whose route is whole, the profile's own agent first; with none, the account stays and the strip warns. It goes by the routes of `launch/check`, since the state does not know the new model yet.
- **A choice no session would start on** — another agent's account, no account, an account without the model, a limit — says so in the strip under the field (`waitOf`, `waitLine`).
- **On a machine elsewhere** (BTN-2106, `useMachineLaunch`, `web/src/pages/MachineLaunch.tsx`) the same field stands in three places: the machine's accounts page, the row of the project's tab "Machines" and the project's settings in the machine's view. It is saved at once (`machines/run`), outside any draft. Beside its name are the levels the value comes from (`launchMarks`, `LevelChip`): one chip when the profile and the account share a level, one each otherwise, and "own" that takes the machine's value back. The machine's own answer why it takes no task (`runBlocks`) goes before what the page can tell.
- **The profile's window** (`ProfileEditor.tsx`, the draft in `profileDraft.ts`) opens from the field and from the table. It is checked as it is typed (`launch/check`), the answer standing under the field it is about, and saved at once (`launch/save`), outside the settings draft: the profile just made is picked in the field, and that pick waits for the form's Save. "Own setup" is the same window without the name, its fields kept in the task's run.
- **The model** in it is one field with no pick of an agent (`ProfileModel.tsx`, what it computes in `modelOffers.ts`, with tests; BTN-2105). It suggests the models of every account, a row a model with its agents' icons at the right (`launch/models`, `docs/sessions/models.md`, "One model in every agent"), found by name and by any of its ids. A picked model is kept under the name of the agent in use where that one has it, else of the first that does. A typed name goes to the agent it looks like, an agent with an incomplete list first. The efforts offered are the model's own.
- **"Routes"** at the window's bottom lists the agents and sources the draft runs on: green — the whole profile works, yellow — a part does not reach the session (the window, the effort; the tip says which), grey — the account has no such model. The window is held at the screen's top, so the lines coming and going below do not carry the fields away from an open list.
- **The table of profiles** (`LaunchProfiles.tsx`, shared settings, [the table block](../design/table.md)) shows each one's model and how many levels name it, which ones in the tip; a press on a row opens it, and its menu has Edit, Copy and Delete. A long name wraps and is never cut: what tells two profiles of one model apart is at its end (BTN-2114). Deleting a profile in use asks what those levels go to: another profile, or the level above (`launch/remove`).
- **Providers and models** keeps a card per agent (`ProviderCards.tsx`) with what holds for its CLI whatever the launch is: the execution and the CLI version.
