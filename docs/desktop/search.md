# The hubs the app finds

The first screen and the address screen list the hubs this computer knows of (BTN-2377), so that a person picks theirs instead of recalling an address. Only this computer is looked at, never the network. One hub found is a list of one too: nothing is chosen or opened without a press, since a computer may hold two hubs in Docker and be the machine of a third. What a person sees is in [the guide](../guide/desktop.md#the-first-start).

- [The parts](#the-parts)
- [Where it looks](#where-it-looks)
- [The list](#the-list)
- [The address of the machine's hub](#the-address-of-the-machines-hub)

## The parts

| File | What |
| --- | --- |
| `desktop/src/search.ts` | `HubSearch`: the places asked, the list as the answers come; `publishedBy` reads Docker's answer |
| `desktop/src/search-screen.ts` | the list as what the screen shows |
| `desktop/src/here.ts` | `installationOf`: the Even Keel installed here, as its files say ([setup](setup.md#what-is-here-already)) |
| `desktop/src/docker-here.ts` | `searchDeps`: the real commands |
| `desktop/src/window.ts`, `shell.cts`, `assets/shell.html` | the blocks `#start-found` and `#address-found` |

`AppWindow.show` starts a search each time one of the two screens opens; the menu's "Hub address…" opens the second. A later search drops the late answers of the one before.

## Where it looks

All at once, each address through `findHub`, the check of a typed one:

- **The installation.** Its address from the `.env`, of which the app keeps `EVEN_KEEL_HOST`, `EVEN_KEEL_PORT` and `EVEN_KEEL_STATE_DIR` alone. An installed one (the start at sign-in, the service) is listed even when it does not answer, one started by hand only by its answer.
- **Its machine role.** The process of a machine listens at the page's address as well, for its sessions' hooks, and has no page: only an answer of a hub counts there. In its place comes the hub of `machine-link.json`.
- **Docker.** `docker ps --all --quiet`, then `docker container inspect` with a format that names five fields: the whole answer has the container's environment, and the owner key in it. A container counts by the image it was asked for (`.Config.Image`), since `docker ps` shows a bare id once a newer image has taken the tag. The port 4749 is left out; a port that is not 4747 inside counts only when a hub answers there.

A container of our image that answers as no hub is a machine, and is left out.

## The list

- **In the order found**, so no row moves under the hand; the screens stand at a fixed top and the list under everything else. Stopped containers are known at once and still come last, after the running ones have answered: a leftover may have had the port a running one has now.
- **One row for one address**, `127.0.0.1` and `localhost` being one. Of two sources the one that answers wins, then the more telling: Docker's container, the installation, the machine's hub.
- **"Does not answer"** marks a hub that is known of and silent, and it can be pressed all the same. A sign-in of another site or an unknown certificate at the machine's hub is an answer: something is there.
- **Docker that cannot be asked** is a line under the list, stopped and no permission apart. With no `docker` on the computer there is no line.
- **The hub the app is on** is marked and keeps the name the app opened it by, since the sign-in is kept by the name.

## The address of the machine's hub

A machine knows the address of the link (port 4749), not of the page, so the hub tells it: `page` of the hub brief ([`seam.md`](../machines/seam.md#the-brief)), kept by the machine in `machine-link.json`.

`pageOriginOf` (`src/access/page-origin.ts`) picks it from [the known origins](../web/sign-in.md), the names devices opened the page by, without those the guard no longer takes. HTTPS goes before http and a name before an IP; of equals the one of the last day, then by the alphabet, so two devices in turn do not send the brief back and forth. With none known it is `EVEN_KEEL_HOST` when that is not loopback, otherwise the brief has no `page`.

Without `page` (an older hub, one opened only by `localhost`) the app tries the name of the link's address the way it tries a typed one: https, http and the port 4747.
