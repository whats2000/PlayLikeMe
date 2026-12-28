# Solver nodes in the core, custom nodes as in ComfyUI

Status: draft, waits for the owner. Nothing here is built.

**Changes these chapters of design.md:** Three kinds of node and Importing
(packages of their own, a template, what happens before the answer), What the
engine stores. Custom nodes stay in the scenario's own `nodes/` folder, as
design.md has it. SECURITY.md stays as it is.

## Why

Many games need an algorithm between reading the screen and clicking: a light
puzzle, 2048, a sliding puzzle. Core nodes read and click but cannot compute
the next move, and the engine loads no other nodes today.

## Core or custom

The owner's rule: **what many scenarios need is built in; a custom node is for
the marginal case.**

| | Core node | Custom node |
|---|---|---|
| For | A kind of puzzle found in many games | A rule only one or a few games have |
| Examples | Light puzzle, 2048, sliding puzzle | One game's own scoring or special pieces |
| Who answers for it | We do | The person who installed it |

A custom node that turns out to be widely needed becomes a core node, as
design.md already says.

## Solver nodes in the core

One node for each kind of puzzle, never for one game: what differs between
games is a parameter. A solver takes the board that existing nodes have read
and returns the next move, which `core.click` or `core.key` carries out. The
board is read again before every move. A cell that was not read, or a board
with no solution, gives unknown.

The first is the **light puzzle**: any number of rows and columns, and which
cells a press changes is a parameter (itself and the four beside it, by
default). It returns the next cell to press, on a way with the fewest presses.
2048 and the sliding puzzle come after it, each when a scenario needs it.

## The rule for custom nodes

The owner's one requirement: **the security boundary is ComfyUI's.** We answer
for the built-in nodes, the person for the custom nodes they chose to install.
A custom node is ordinary Python with the person's own rights. This spec adds
no other restriction on what one may do.

## Where they live

In the scenario: `scenarios/<s>/nodes/`, named `local.<name>`. ComfyUI shares
its packs between workflows, but here a node many scenarios need is a core
node, so what is left belongs to one game. Kept in the scenario, it cannot be
forgotten when the scenario is shared, it has the scenario's versions and
drafts, and the scenario file needs no new field.

- `nodes/__init__.py` registers the nodes with the existing `@register`.
- `nodes/requirements.txt`, if there is one, is installed with uv into the
  engine's own environment. `nodes/install.py`, if there is one, is run after
  it. Packages of two scenarios can conflict, as in ComfyUI: the installer's
  error is shown.
- Two scenarios may use the same node name: each sees only its own.
- A node that cannot be loaded is reported with its error. That scenario does
  not run, and all others do.

## What people do, and what happens

| Someone | What happens |
|---|---|
| Installs a scenario with no custom nodes | No warning, as today |
| Installs one with custom nodes | The warning, before any of its code has run |
| Presses OK without reading | The warning is rare, since it appears only when there is code, and it names the scenario and its address. *Cancel* has the focus, so Enter does not install |
| Is unsure | *Only observe, without the code*: its custom nodes answer unknown. The run picker shows it, and they can trust it later |
| Copies or clones a scenario into the folder by hand, or their agent does | It has an address it came from and no answer, so the same warning appears when it is first opened |
| Updates a trusted scenario | The diff they accept anyway says that code or packages changed. A scenario that had no code and now brings some shows the warning |
| Makes a scenario here and writes a node | No warning: it is their own |
| Shares a scenario | Its nodes go with it |

The warning: "**This scenario runs code its author wrote on your computer.** It
can read your files and secrets. Install it only from someone you trust." The
buttons: *Trust and install*, *Only observe, without the code*, *Cancel*.

**Nothing of the scenario's runs before the answer.** Installing tries to load
the scenario today (`adding.py`), and so do the panel, verify and the CLI.
Until the answer is yes, each of them loads it with stand-ins that answer
unknown, and no package is installed. Being allowed to run its code and being
allowed to act are two answers: trusting the code does not let it click.

## The template

`playlikeme nodes new <scenario> <name>`, and the same from the panel, puts a
working node in the scenario:

| File | Content |
|---|---|
| `nodes/__init__.py` | Registers the node |
| `nodes/<name>.py` | A small complete example: takes a list an earlier node read, returns one item to click, gives unknown when something was not read |
| `nodes/requirements.txt` | Empty, with one comment line saying what it is for |
| `nodes/tests/test_<name>.py` | Tests of a matching, a non-matching and an unread input, with no game and no engine |

`playlikeme nodes test <scenario>` runs those tests. The template is itself
tested in the platform, so it cannot fall behind the node protocol. The
authoring skill tells the agent to start from it.

## Tests of custom nodes

Each uses scenarios written for the purpose. Code that runs leaves a marker
file, so "did not run" is checked and not assumed.

- **Before the answer:** installing, listing, opening in the panel, verifying,
  observing and the CLI leave no marker, for `__init__.py`, a node file and
  `install.py`. No package is installed.
- **Each answer:** *Trust and install* runs the code; *Only observe* never
  does, also after a restart; *Cancel* leaves no folder.
- **By hand:** a cloned folder is asked about, one made here is not.
- **Updates:** changed code is named in the diff, and first code asks.
- **Use:** a node from the template goes through load, draft, verify, run and
  replay. Two scenarios with the same node name keep their own. A new version
  uses the new code.
- **Failure:** a syntax error, an exception in a run and a package that does
  not exist are reported, and other scenarios go on.
- **Packages:** a small local package is installed and used, with no network.
- **The panel:** an e2e of the warning's three buttons and of Enter.

## What the engine stores

| What | Where | Parent | How it goes | Limit |
|---|---|---|---|---|
| The nodes' code | `scenarios/<s>/nodes/`, versioned with the scenario | the scenario | With the scenario | none |
| The answer to the warning | the scenario's git config, beside `playlikeme.trusted` | the scenario | With the scenario | none |
| Packages the nodes asked for | the engine's environment (`.venv/`, or the released app's runtime) | the scenarios that ask for them | At the start after the last of them is removed, the environment goes back to the platform's packages plus what the remaining trusted scenarios ask for | none |

`uv sync` removes packages the lock file does not name, so the engine checks
at start that what trusted scenarios ask for is there, and installs what is
missing.

## Order of work

1. The light puzzle as a core node, with labels in all five languages and
   tests on boards with and without a solution. Then the scenario that asked
   for it, as a draft.
2. A demo of the warning, for the owner.
3. Loading custom nodes, the answer, the packages and the warning, with the
   tests above. **They ship together:** loading never ships before the
   warning, since scenarios can already be installed from strangers.
4. The template, its command and the authoring skill.

Step 1 needs nothing from the others and can ship alone.
