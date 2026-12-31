# browser

A headless browser for Even Keel's sessions: a session opens the page it works on, presses, types and reads what came of it. The server is not a separate process: Even Keel's MCP gateway on the session's own machine answers it in the service, so the browser runs beside the session's dev server and works while the hub is away.

| Tool | What it does |
| --- | --- |
| `tab_open` | opens an http(s) address in a tab with a name and lists the page: a line for each thing to read, with a ref (`e12`) on what can be pressed or typed into |
| `tab_act` | does several steps in one call — press, type, a key, scroll, wait for something — stops at the first that fails and says why; the answer is only what changed: the address, lines that came, went or changed, new console errors and failed requests |
| `tab_look` | lists the page again, or only the lines with some words or what is inside one element |
| `tab_shot` | a picture of the visible part, of one element or of the whole page: for how it looks, it costs far more than the list |
| `tab_motion` | one movement as a sheet of captioned frames, with its missed frames, layout shifts and the animations that did not end |
| `tab_grid` | one address in up to 12 cases (size, theme, language, reduced motion, signed in or not) as captioned pictures on a sheet or a few, with a line for each case that has errors, failed requests or a sideways scroll |
| `tab_leave` | leaves a tab of the desktop app to the user for a sign-in or a captcha: the page loads again without the debugger that sites take for a robot; the next call of the tab takes it back |
| `tab_list`, `tab_close` | the session's open tabs; closing one |

- The user sees the tabs live beside the session's chat on Even Keel's page and can drive them. The server tells the session to open, show and check pages here, not in the system browser or another plugin's; name another tool in the chat or in the project's instructions, and the session uses that one.
- A chat's session that ends its turn naming an HTML file of its folder only by the path is reminded, once a file, that it can open it with `tab_open`; the session decides (the `Stop` hook in `hooks/`). A file git tracks and one a tab shows already bring no reminder, and neither does a task's session of the chain. Claude Code, Codex and Copilot run the hook; OpenCode does not, so there is no reminder there.
- A session sees only the tabs of its own task or chat. The sign-ins are the project's: one profile a project on each machine, kept between sessions.
- The value of a password field is never in the list, and what was typed into one is hidden in later answers. A picture cannot hide a password that the page itself prints.
- The machine's own addresses and the project's sites from its settings are free. Any other site, and a press there that sends, pays, deletes, publishes or signs, waits for the user's yes on Even Keel's page: a call waits up to 10 minutes, then says "Still waiting" and is made again. Even Keel's own addresses, files and a cloud's metadata never open ([`docs/browser/consent.md`](../../docs/browser/consent.md)).
- A tab unused for 15 minutes closes (not one left to the user), the tabs of an ended session close with it, and the browser goes with its last tab.
- Chromium (about 200 MB to download) comes to a machine when a project there turns the package on. Until it is there, or where Linux lacks its libraries, a call says so and what to do.

How it is built: [`docs/browser.md`](../../docs/browser.md).
