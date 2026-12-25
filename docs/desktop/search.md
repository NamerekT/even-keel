# The first screen: the hubs the app finds

Without a hub the app first looks for the hubs this computer knows of (BTN-2377) and only then, if the person wants it, offers to set a new one up (BTN-2467). Only this computer is looked at, never the network. One hub found is a list of one too: nothing is chosen, started or opened without a press, since a computer may hold two hubs in Docker and be the machine of a third. What a person sees is in [the guide](../guide/desktop.md#the-first-start).

- [The parts](#the-parts)
- [The screens](#the-screens)
- [Where it looks](#where-it-looks)
- [The list](#the-list)
- [A stopped hub](#a-stopped-hub)
- [A hub that is starting](#a-hub-that-is-starting)
- [Docker that is not running](#docker-that-is-not-running)
- [The address of the machine's hub](#the-address-of-the-machines-hub)

## The parts

| File | What |
| --- | --- |
| `desktop/src/search.ts` | `HubSearch`: the places asked, the list as the answers come, the start of a hub and of Docker; `publishedBy` reads Docker's answer |
| `desktop/src/hub-start.ts` | `startHub`: a stopped hub started, and why it was not |
| `desktop/src/search-screen.ts`, `search-texts.ts` | the screens `search` and `ways` as what they show, English and Russian |
| `desktop/src/here.ts` | `installationOf`: the Even Keel installed here, as its files say ([setup](setup.md#what-is-here-already)) |
| `desktop/src/docker-here.ts` | `searchDeps`: the real commands |
| `desktop/src/window.ts`, `shell.cts`, `assets/shell.html` | the screens drawn, and what a press does |

## The screens

| Screen | What |
| --- | --- |
| `search` | the boat while nothing is known, then the list, or the welcome with the ways on |
| `ways` | where a new one is set up: [here](setup.md) or [in Docker](docker.md). Windows only: elsewhere `search` has no "Set up a new one" |
| `address` | the field for an address of another computer |
| `setup` | the set-up itself; its "Back" goes to `ways` and searches again quietly |

- **The boat** stands for 0.6 s at least, so that it is no flash, and 3 s at most (`WAIT`). After that a hub that is known of and has not answered yet is listed with a ring, since "nothing found" would not be true.
- **One boat for the search and for the empty screen**, one element in one place. The sea calms by the playback rate of the same animations: a new duration would make the waves jump.
- **"Nothing found so far"** instead of "there is none" is said while the search goes on or when Docker could not be asked.
- **"Hub address…"** in the menu and "Another address" on the "does not answer" screen open `search` too, with "Cancel" when there is a hub to go back to.
- **An address that does not open** says why under the field, in the place of the hint, and what was typed stays.

## Where it looks

All at once, each address through `findHub`, the check of a typed one:

- **The installation.** Its address from the `.env`, of which the app keeps `EVEN_KEEL_HOST`, `EVEN_KEEL_PORT` and `EVEN_KEEL_STATE_DIR` alone. An installed one (the start at sign-in, the service) is listed even when it does not answer, one started by hand only by its answer.
- **Its machine role.** The process of a machine listens at the page's address as well, for its sessions' hooks, and has no page: only an answer of a hub counts there. In its place comes the hub of `machine-link.json`.
- **Docker.** `docker ps --all --quiet`, then `docker container inspect` with a format that names seven fields: the whole answer has the container's environment, and the owner key in it. A container counts by the image it was asked for (`.Config.Image`), since `docker ps` shows a bare id once a newer image has taken the tag. The port 4749 is left out; a port that is not 4747 inside counts only when a hub answers there.

A container of our image that answers as no hub is a machine, and is left out. A later search drops the late answers of the one before.

## The list

- **In the order found**, so no row moves under the hand; the screens stand at a fixed top. Stopped containers are known at once and still come last, after the running ones have answered: a leftover may have had the port a running one has now.
- **"Search again"** keeps every row in its place and turns only its icon. A row goes only when the search is over without it, and what is new comes to the end.
- **One row for one address**, `127.0.0.1` and `localhost` being one. Of two sources the one that answers wins, then the more telling: Docker's container, the installation, the machine's hub.
- **Five rows are in sight**, the rest under "N more". The silent and the stopped ones are folded together under a row of their own; with no other hub they stand open.
- **"Does not answer"** marks a hub that runs, as far as is known, and is silent. It can be pressed all the same. A sign-in of another site or an unknown certificate at the machine's hub is an answer: something is there.
- **A row that did not open** gets the mark in the place of the arrow, and its height does not change. A reason longer than that (a certificate, a name, a sign-in of another site) opens the address screen with the reason and "Open anyway".
- **The hub the app is on** is marked "open now" and keeps the name the app opened it by, since the sign-in is kept by the name.
- **The tip of a row** says where the hub runs, by the times of [the page's tips](../design/tips.md). It stands over the row at its right, so that it hides no name.

## A stopped hub

A container that does not run is "Stopped", a calm mark and no failure. A press starts it, waits up to 90 s for its page and opens it; the row shows the wait.

- **What starts it:** `docker compose -p <project> start`, by the label of the container, so its machines come along. It needs no Compose files and takes a container that was only created. A container without a project is started by `docker start <name>`.
- **The folder** of these commands is the root of the drive: Compose looks for files of a project in the folder it runs in and above it.
- **Why it did not start** is under the list, the row says "Did not start": the port is taken, Docker is not running, the page does not answer yet, or Docker's own last line. With the port taken Docker may still have started the machines of the project.

## A hub that is starting

A container started less than 90 s ago (`PAGE_MS`, the limit of a start by a press) whose page does not answer yet is "Starting…", a calm mark. It stands among those that answer, for it is about to be one.

- **Since when:** the later of `.State.StartedAt` and the moment **Start Docker** brought Docker up. The first covers a Docker Desktop started at sign-in; the second, a virtual machine whose clock is behind.
- **The wait goes on after the search**, a question a second: the icon of "Search again" stands still, and a new search takes the wait over with the same limit. The first answer turns the line into an ordinary one in its place, and an answer of no hub takes it away.
- **After the limit** it says "Does not answer" where it stands (`late`), so that no line moves under the hand with nobody searching. The next search folds it with the silent ones.
- **A press** waits for the page and opens it, and starts nothing. In vain, it says so as a stopped one does.
- A container whose page has an unusual port is asked the same way, and is listed only once it answers.

## Docker that is not running

It is a strip under the list, stopped and no permission apart; with no `docker` on the computer there is none. "Start Docker" is only on the first of the two.

`startDesktop` runs `docker desktop start`, which waits for the engine, and starts `Docker Desktop.exe` itself where that command fails (Docker Desktop before 4.37 has none). It then asks `docker version` for up to 150 s. The search repeats by itself after it.

## The address of the machine's hub

A machine knows the address of the link (port 4749), not of the page, so the hub tells it: `page` of the hub brief ([`seam.md`](../machines/seam.md#the-brief)), kept by the machine in `machine-link.json`.

`pageOriginOf` (`src/access/page-origin.ts`) picks it from [the known origins](../web/sign-in.md), the names devices opened the page by, without those the guard no longer takes. HTTPS goes before http and a name before an IP; of equals the one of the last day, then by the alphabet, so two devices in turn do not send the brief back and forth. With none known it is `EVEN_KEEL_HOST` when that is not loopback, otherwise the brief has no `page`.

Without `page` (an older hub, one opened only by `localhost`) the app tries the name of the link's address the way it tries a typed one: https, http and the port 4747.
