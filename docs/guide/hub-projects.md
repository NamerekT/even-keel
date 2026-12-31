# Projects and tasks on machines

A hub with [joined machines](hub-machine.md) (preview) runs a project's tasks on the machines of the project's pool. Here is how a project and its tasks get there.

## A new project on several machines

Once the hub has a machine, the wizard's **Repository** step starts with **Machine**, over the field **Folder or repository address**:

- Pick the machine the project lives on; the hub is picked by default. The field under it is read on that machine: a path is a folder there, a new folder is made there, an address is cloned into its folder of projects, the main one unless you pick another. A machine off the link or without a folder of projects cannot be picked.
- For a project in a git repository, **Also on machines** shows under the field, for a new folder too: tick each other machine the project runs on as well. A ticked row opens its folder there — the machine's folder of projects and a name, or **another folder…** with a full path — and says whether the folder is free (the project is cloned there), already holds a clone of this repository (it is taken as it is) or holds something else (with what to do).
- A clone, made or taken, is put on the project's main branch: a clean one standing elsewhere is switched, one with uncommitted changes is refused until you commit them or put them aside.
- Other machines take a project from a git server. With a machine ticked and the project not there yet, **Git server** shows under the list:
  - the project has no address — make an empty repository on your git server and paste its address. The field says whether it is empty and whether the machine you picked is let in there; **Add project** stays on the page and takes you to the field until it is.
  - it has an address but the main branch is not there — nothing to type: Even Keel says it will send that branch.

  Creating the project sends the branch from the picked machine, with its git access and without force, before the others clone it. Untick the machines and the block goes; what you typed stays. After **Cancel** in the progress window, or a failed step, what was sent stays on the server, and the same address is accepted again.
- With another machine picked and the project on a git server, the hub keeps a clone of its own but does not run the project's tasks unless you tick it under **Also on machines**.
- **Without git** the project lives on the picked machine alone, and **Also on machines** is hidden. With git, a machine can also be added later from the project's settings, **Machines**, which [sends the project to a git server](#a-project-that-is-only-on-one-machine) on the way; a machine off the link is connected there too.
- A machine where no agent is signed in is connected all the same, with **Sign in on …**: tasks do not go there until an agent signs in.

Creating the project connects each ticked machine in turn in the progress window; one machine failing leaves the others connected, and the window names it with its fix above **Retry**.

## A project that is only on one machine

Other machines take a project from a git server, such as GitHub. In the project's settings, **Machines**, press **Connect a machine**, or turn on the hub's switch when the hub has no folder of the project. The window asks for the folder on that machine, and under **Git server** shows where the project comes from:

- the address, when the project is on the server already;
- the address and a note that the main branch is not there yet: **Send and connect** (or **Send and turn on**) sends it first;
- when the project has no address: make an empty repository on your git server and paste its address. The window says whether it is empty and whether the machine that has the project is let in there.

The project is sent from the machine that has it, with that machine's git access, without force. That machine has to be on the link. **Cancel** in the progress window takes the machine out of the project; what was sent and cloned stays.

## A task only on some machines

On the task card, **Launch** has **Machines** while the project has more than one machine:

- **Windows**, **Linux** or **macOS** — any machine with that system, also before you have one;
- a tick at a machine — that computer, for a check that needs something only it has;
- **any** — every machine; picking all three systems is the same.

With the [built-in tracker](tracker-builtin.md#components) you can set this once for a component: its tasks show "from" and the component's name, and a choice on a task's card is over it. **own** beside the label goes back to the component's.

A machine turned off in the project can be ticked too, so you can set tasks aside for it: it is marked "turned off", and the tasks wait until you turn it on. A session that files tasks can set a system by itself when the work needs it, and a machine by name when you ask. Other machines pass the task over and take the next ones; while its machines are busy, off the link or turned off the task waits, and the chain goes on with the rest: the machines' tag on its row says why on pointing, and is dimmed while they are off the link or turned off. When the project has no machine of the system asked for, or the machine was revoked or taken out of it, the row says so with a button to the card. A task already running stays where it is: to move it, use **Reassign**.

## A task that started on the wrong machine

It goes to the right one by itself. A session is told which machine it is on and which others the project has; when the work can only be done or checked on another, it changes nothing and gives the task back with the last line `CHANGE MACHINE: Windows — why`. Even Keel sets that system or machine in the task's **Machines**, starts a new session there and writes the move into the event log. The task stays, and its row says **wants another machine**, when its folder already has work, when you picked other machines for it yourself, or when it was moved this way once before: point at the chip for the reason, then answer in the chat or change **Machines** on the card.

## A machine that goes away

A machine that is switched off, off the network or revoked keeps the tasks it was running: the chain does not hand them to another machine by itself, since the machine may come back with its work. Such a task's row in the chain shows **Reassign** once its branch is on the remote: another machine then goes on with it from the pushed branch and the last handoff note, and the machine that left does not take it back. Only the commits of a turn still running when the machine went away are lost: the branch is pushed at the end of every turn. A task the machine had taken but not started yet — waiting for a limit or for main, say — is not kept: another machine takes it by itself, since nothing of it was there.

## One machine per folder

A machine, the hub's own included, marks each project folder it serves with the file `.git/even-keel-machine`. Another machine or installation that reaches the same repository — over a network share, from a container, from a second installation — is refused it, and its chain pauses with "already served by machine …". Revoking a machine takes its marks off. When the marking machine is gone for good, press **Take the folder over** under the chain's pause: the page names the machine that loses the folder and asks to confirm, then takes the folder and resumes the chain. A machine that is still running stops working in that folder. For a machine elsewhere, open its page from the machines panel: each folder another machine holds there is a band "Another machine holds the project's folder" with the same **Take the folder over** and the same confirmation.
