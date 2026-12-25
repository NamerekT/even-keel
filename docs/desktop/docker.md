# A hub in Docker, set up from the app

The second way to set up a new hub (BTN-2376), beside [the ordinary install](setup.md): in Docker, alone or with machines. A hub that is in Docker already is [found and started](search.md#a-stopped-hub) by the search. The app does what [the guide's Docker page](../guide/docker.md) tells a person to do by hand, with the same files, so the folder can be driven by `docker compose` afterwards. An update stays the guide's one. What a person sees is in [the guide](../guide/desktop.md#setting-it-up-in-docker).

The app does not install Docker. It is offered on Windows only, as the ordinary install is.

- [The parts](#the-parts)
- [Before the steps](#before-the-steps)
- [The steps](#the-steps)
- [The files](#the-files)
- [The secrets](#the-secrets)
- [Failures](#failures)

## The parts

| File | What |
| --- | --- |
| `desktop/src/docker.ts` | `DockerSetup`: the questions, the steps, what a command's words say of Docker (`troubleOf`) |
| `desktop/src/compose.ts` | the Compose files as text: other ports, more machines, the project's name; `hubIn`, the Even Keel of a folder's own files |
| `desktop/src/docker-here.ts` | `dockerDeps`: the real commands, files and requests |
| `desktop/src/docker-screen.ts`, `docker-texts.ts` | a state as what the screen shows, English and Russian |

The order of the steps, the retry and the commands' output are shared with the ordinary install ([`steps.ts`, `run.ts`](setup.md#the-parts)). The screen is the same `setup`, with a form in it.

## Before the steps

1. **Docker** (`trouble`): no `docker` on `PATH`, which is read anew from the registry; not running; no permission; Windows containers. Each has its sentence and "Check again". `docker version` gets 20 s, for Docker Desktop holds a command while it starts.
2. **The ports** 4747 and 4749: a taken one gives way to the next by tens (4757, 4759), named on the screen. A port counts as taken when something answers there or when nothing may listen on it: Windows keeps ranges for itself without a listener. The ports are looked at again on "Set up", and a change is shown first.
3. **The folder**, `~/even-keel-docker` at first. A Compose file or an `.env` in it is never written over. If `docker compose config` shows an Even Keel there (`hubIn`), the app offers to start it as it is; otherwise only another folder.

One to five machines (`MOST_MACHINES`); more are added by hand.

## The steps

| Step | What runs |
| --- | --- |
| `image` | `docker pull ghcr.io/namerekt/even-keel`, then the version from the `package.json` inside the image |
| `files` | `compose.yaml` or `compose.hub-machine.yaml` of that version's tag on GitHub, written with an `.env` |
| `start` | `docker compose up -d`, then up to 90 s for the page |
| `machines` | for each machine not joined yet: an invitation of the hub, `even-keel join` in its service |

A folder with an Even Keel in it goes through `start` and `machines` alone.

- **The version comes from the image**, since the image has no label with it, and the files must be of the same one. The tag stays `latest` in the files, so the guide's `docker compose pull && docker compose up -d` updates the hub.
- **The machines** are asked in one after another: a new connection string takes back the one before it. The hub's `machines/invite` gets the hub's service name as the address, since the machines reach it inside the Compose network ([`machines/elsewhere.md`](../machines/elsewhere.md)). A string needs no "Admit".
- **A machine that is joined** is skipped, by the hub's list and by `machine-link.json` in its volume, so a set-up cut off in the middle goes on from there.
- **The environment** of the commands goes without `EVEN_KEEL_*` and `COMPOSE_*`: a variable of the app's own would outrank the folder's `.env`.

## The files

Our Compose file is changed as text, not parsed and written anew, so its comments stay for the person who opens it. A template the code does not know throws instead of being half changed: a change of the ports' lines or of the `machine` service in `compose.yaml` or `compose.hub-machine.yaml` has to go into `compose.ts` too. The app meets the files of any later release, so the lines it looks for should stay as they are.

- **Each further machine** is a copy of the `machine` service: `machine-2`, the host name `even-keel-machine-2`, the volume `machine-2-home`.
- **`COMPOSE_PROJECT_NAME`** in `.env` is the folder's name, or the next free one when a project of that name has containers or volumes: `up` would take those over.

## The secrets

- **The owner key** is made by the app and written into `.env` alone. The app signs in with it from its main process (`POST /api/auth/key`), and the cookie stays in the app. `docker compose config` prints the key, so its output is never shown.
- **The connection string** of a machine goes to `docker compose run` on the standard input: on the command line any program of the computer could read it. It is cut out of the output shown, and no file of the folder has it.

## Failures

A failed step shows a sentence by `DockerFailure`, the output in a fold and "Try again", which goes on from that step.

- **Docker stopped on the way** is told apart in every step by the command's words, and "Try again" after its start finishes the set-up.
- **The connection** lost during the download is seen in two ways. Docker may stand still: then as in [the ordinary install](setup.md#failures), by asking the image's registry, after a minute of silence. Or it ends at once with its own words (`OFFLINE`), such as `short read: expected … bytes but got …: unexpected EOF`. A full disk, a missing image and a bare `unexpected EOF`, which is Docker itself cut off, are not the connection.
- **A port taken** between the files and the start: the person closes that program or changes `compose.yaml`; the next try reads the files anew.
