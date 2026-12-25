# Setting Even Keel up from the app

On Windows the app offers two ways to set up a new Even Keel, on the screen `ways` after [the search for hubs](search.md#the-screens): on this computer (BTN-2375) or in Docker ([`docker.md`](docker.md)). The first, described here, is for a person without Node.js and without a terminal. It ends on the page of the new hub, and the page's own setup goes on from there. What a person sees is in [the guide](../guide/desktop.md#setting-even-keel-up-on-this-computer).

The hub does not depend on the app. It is the ordinary install at sign-in ([`service/platforms.md`](../service/platforms.md)), on the computer's own Node.js: with the app closed or removed the chain works on. Electron's built-in Node.js is not used for it on purpose, since the hub would then hang on the app and its updates.

- [The parts](#the-parts)
- [What is here already](#what-is-here-already)
- [The steps](#the-steps)
- [Failures](#failures)
- [Traps](#traps)

## The parts

| File | What |
| --- | --- |
| `desktop/src/here.ts` | what this computer has: `readHere` (an Even Keel, a machine of a hub, a taken port) over `installationOf`, which [the search for hubs](search.md) reads too, `findNode`; `setupDeps` holds the real commands |
| `desktop/src/setup.ts` | `LocalSetup`: the order of the steps, the retry, `nodeFailureOf` for winget's codes |
| `desktop/src/steps.ts` | `Steps`: steps one after another and a retry from the failed one, for both ways to set up |
| `desktop/src/run.ts` | a command with its output, an ending and a standard input |
| `desktop/src/connection.ts` | whether the connection went away during the download |
| `desktop/src/setup-screen.ts`, `setup-texts.ts` | a state as what the screen shows, English and Russian |
| `desktop/src/window.ts`, `shell.cts`, `assets/shell.html` | the screens `ways` and `setup` |

`main.ts` makes `LocalSetup` and `DockerSetup` on Windows only; elsewhere the first screen has no "Set up a new one". The cards of `ways` say what the search has learnt: on a machine of another hub the card "On this computer" is grey and names that hub, an Even Keel that is here and silent is named on it, and a Docker that is not running or lets nobody in is named on the other card, which can be pressed all the same.

`readHere` needs a few pure functions of the service. They are in `src/listen.ts` (`listenOf`, `localUrlOf`, `dataDirOf`), apart from `config.ts` and `locations.ts`, which re-export them: the import of the config would bring some 130 files into the installer.

## What is here already

`readHere` looks before anything is installed, in this order:

1. **The data folder**, from the `Run` value of the start at sign-in, else from the service's `ImagePath`, else the usual one. A `Run` value whose program is gone does not count.
2. **`machine-link.json` in its state folder** — a machine of another hub. The app names the hub and offers to connect to it, by the address of its page when the hub [told the machine one](search.md#the-address-of-the-machines-hub); it never makes a hub of a machine. The file left by a removed machine counts too.
3. **The `Run` value or the service** — a hub. The app offers to open it, and starts it when it does not answer (only the one at sign-in: a Windows service is the administrator's to start).
4. **An answer at the address** of the data folder's `.env` — a hub started by hand or in a container.
5. **Anything else on the port** — the app asks to close that program.

Of the `.env` the app keeps the address and the state folder alone (`TAKEN_OF_ENV`): the keys beside them never reach its memory.

With an address already set, the way is still there: "Hub address…" in the menu opens the search, and "Set up a new one" is under its list.

## The steps

| Step | What runs |
| --- | --- |
| Node.js | `winget install --id OpenJS.NodeJS.LTS`, only after the person's press |
| Download | `<node> <npm-cli.js> install --global even-keel@latest` |
| Start | `<node> <global root>/even-keel/dist/src/cli.js install`, the ordinary `even-keel install` |
| Page | waits until the hub answers, up to 90 s, then opens it |

- **Node.js** is the first one of version 24 or newer that has npm beside it, on `PATH` or in Program Files, so an older one before it on `PATH` does no harm. With one found the first step is not shown.
- **An old Node.js** is never replaced silently: the screen names its version and says that the new one takes its place.
- **Without winget** the screen has a link to nodejs.org and "Check again".
- **Not `npx even-keel`**: that one also opens the page in the browser at its end.
- **`PATH` is read anew** from the registry before every look (`refreshWindowsPath`), or a Node.js installed a minute ago would not be seen. The commands get the chosen Node.js first on their `PATH`, since scripts of packages call `node`.

The steps run in the app's main process: closing the window hides it and the setup goes on, quitting the app ends it.

## Failures

A failed step shows a sentence, the command's output in a fold and "Try again", which goes on from that step. The sentence is chosen by `SetupFailure`:

- **Node.js**, by winget's exit code (`nodeFailureOf`): no permission, no network, a restart needed, installed and yet not found, anything else. `winget error <code>` names a code.
- **The download**: network errors in npm's output give the sentence about the connection, the rest the common one. A connection that goes away in the middle gives no error at all: npm stands still without a word, over 5 minutes, and stays so when the connection is back. So the app asks npm's registry every 10 s meanwhile (`connectionLost`, `desktop/src/connection.ts`) and ends npm after a minute without an answer. A registry that never answered counts for nothing, since npm may have a mirror or a proxy of its own.
- **The start and the page**: one sentence each, the reason is in the output.

## Traps

- **The state sent to the shell crosses IPC**: a function in it, such as a text with a parameter, makes the send fail and the screen stays empty. `window.ts` picks the plain strings.
- **winget is an app alias**: `existsSync` says it is not there, `lstat` sees it (`isThere`).
- **Windows' permission question may stay in the taskbar** instead of coming to the front (seen on a clean Windows 11 with UAC on), so the step's words say to look there. The app has no say in it: winget opens the installer by `ShellExecuteEx` with no owner window (`ShellExecuteInstallerHandler.cpp` in its sources), and it has no option to name one. Whether a winget with a visible console would do better was not tried.
- **Do not press "On this computer" on a computer with a hub in use**: a missed detection would install over it. A made-up search in a check has to name a `machine`, or the card is on. The bench is Windows Sandbox (the kit `desktop/` in the maintainer's private repository), where UAC is off, so a refusal is played by a stand-in `winget.exe`.
