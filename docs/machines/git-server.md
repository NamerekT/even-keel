# A project's git server

A project that is only on one machine reaches another one through a git server. The windows that connect a machine ask for the folder and send the project there themselves (BTN-2726): nobody types a git command. Even Keel does not make the repository on the server, the person does.

## The two windows

`ConnectMachineDialog` (`web/src/pages/ConnectMachine.tsx`) is both "Connect a machine" and, with `hubOn`, "Turn on <hub>". `useMachineConnect` (`useMachineConnect.tsx`) opens it for the tab "Machines" and for a machine's view of the settings, shows the job window, and after Cancel of the job opens the window again with what was picked and typed (`ConnectDraft`).

- **The hub's switch** opens the window where the hub has no folder of the project (`ProjectPool.home`, `landings.md`); with a folder it turns on and off as before. The folder field is the machine's one (`MachineFolderField`): `hubPlaceOf(repo)` gives the folder around the project's path as its one "projects folder" and the last part as the name, "another folder…" takes a full path. What is picked becomes the project's `repo`.
- **The block "Git server"** (`GitServerField.tsx`, `gitServer.ts`) is a component of its own, shared by both windows. The hub's window always shows it; another machine's only where something is left to do: no address, the main branch not there, or the source off the link.
- **While the machine with the project is off the link**, the folder is not checked (`unchecked`: there are no addresses to check it against), the block warns with "Check again", and the button stays off.

## What the window asks

The project is read where it lives: the hub's repository when the hub has it, else the folder of the home machine (`MachineNetwork.homeOf`), never of the machine being connected (`sourceOf`, `src/service/machine-pool.ts`). The same remotes are what the folder on the new machine is checked and cloned against (`factsFor`).

`machines/source` {project, machine} answers a `GitSource`:

| `state` | The block | The button |
| --- | --- | --- |
| `none` | not shown: there is nowhere to ask | "Turn on" / "Connect" |
| `ready` | the address, as text | "Turn on" / "Connect" |
| `notPushed` | the address, as text, and that the branch is not there | "Send and turn on" / "Send and connect" |
| `noRemote` | the field for the address of an empty repository | "Send and …", off until the address is `empty` |
| `unreachable` | a warning with "Check again" | off |

With the project's clone already in the folder the block says the server is not needed.

`machines/address` {project, machine, url} is asked 700 ms after the typing stops, from the machine that has the project, and answers `empty`, `taken`, `denied` or `invalid`. An address that has only the project's main branch, not ahead of the folder's, is `empty` too: an earlier send, so a retry passes.

## The send

`machines/connect` with `send: true` (and `address` for a project without one) puts the step `machine-send` first in the job (`connectSteps`; `MachineFolders.send`, `src/machine/git-source.ts`). It runs on the machine that has the project, with that machine's git access:

- an address is checked again, then added as the remote `origin`, unless the folder already has a remote with that address;
- `git push --set-upstream` of the project's main branch (`branch`), never with force; a branch already there passes;
- a push that fails takes away the remote this step added, so that Retry starts clean.

Refusals: `pool.noBranch`, `pool.addressTaken`, `pool.sendFailed` and git's own known ones (`remoteFailure`). An HTTP address is shown and logged without the login and token written into it (`shownAddress`).

Cancel takes the machine out of the pool, or gives the hub its previous `repo` back; what was sent and cloned stays.

## The hub as the machine connected

`hubPlace` (`src/service/hub-place.ts`, `HubPlace`) puts the hub through the same steps as a machine elsewhere. The folder work runs on the hub's own `MachineFolders` in its process, without the link's consent, and the clone's progress comes through `MachineNetwork.cloneTold`. The step `machine-place` turns the hub off in the pool and writes `repo`, so it takes no task before the checks pass. A folder of another project is refused with `pool.otherProjectFolder`. `machines/enable` of a hub without the folder is refused with `pool.hubNoFolder`.

## Versions

The service commands `folders.source`, `folders.checkAddress` and `folders.send` are of `API_VERSION` 44 (`link.md`). A machine of another protocol is off the link, and the hub answers `pool.outdated`: update it.

## Checks

`src/machine/git-source.test.ts` (a real git with a local server), `src/service/machine-pool.test.ts`, `web/src/pages/gitServer.test.ts`, `web/src/pages/projectHomeAway.test.ts`. The send and the clone have not been seen live ([unverified](../unverified/machines.md)). In `dev:fake` the modes are in [`fake-states/machines-header.md`](../web/fake-states/machines-header.md).
