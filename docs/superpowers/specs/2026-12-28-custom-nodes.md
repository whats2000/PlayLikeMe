# Custom nodes, as in ComfyUI

Status: draft, waits for the owner. Nothing here is built.

**Changes these chapters of design.md:** Three kinds of node (where custom
nodes live), The package and Importing (a scenario no longer carries code),
From custom node to core node, What the engine stores. SECURITY.md stays as it
is.

## Why

Many games need an algorithm between reading the screen and clicking: a light
puzzle, 2048, a sliding puzzle. Core nodes read and click but cannot compute
the next move, and the engine loads no other nodes today.

## The rule

The owner's one requirement: **the security boundary is ComfyUI's.** We answer
for the built-in nodes, the person for the custom nodes they chose to install.
A custom node is ordinary Python with the person's own rights. This spec adds
no other restriction on what one may do.

## How it works

| | ComfyUI | PlayLikeMe |
|---|---|---|
| Place | `custom_nodes/<pack>/`, shared by all workflows | the same, in the app's folder, shared by all scenarios |
| Contents | `__init__.py` that exports its nodes | `__init__.py` that registers its nodes with the existing `@register` |
| Names | the pack's own | `local.<pack>.<node>`, which the registry already accepts |
| Dependencies | `requirements.txt` and `install.py`, run when the pack is installed (by ComfyUI-Manager) | the same, run by the engine, into the engine's own environment, with uv |
| Loading | at start; a change needs a restart | the same |
| A pack that fails to load | reported, the rest go on | the same; the panel shows the error |
| Switching one off | `.disabled` at the end of the folder's name | the same |
| Conflicting packages | shown; the pack's developer fixes them | the installer's error is shown |

A node follows the node protocol that core nodes follow, so it works
everywhere they do and can later become one.

**Installing.** The author gives a git address, in the panel or with
`playlikeme nodes install <address>`. One warning is shown first: "These nodes
run code their author wrote on your computer. It can read your files and
secrets. Install them only from someone you trust", with *Trust and install*
and *Cancel*. After that nothing is asked again. A pack the author or their
agent writes in `custom_nodes/` needs no install and no warning.

**A scenario that needs a pack** names it and its address. Installing the
scenario still runs no code. If a pack is missing, the panel lists it with an
install button, which leads to the warning above. The scenario cannot run
until the pack is there. This replaces the present design, where the code is in
the scenario's own `nodes/` folder and *Only observe, without the code* is a
choice.

## What the engine stores

| What | Where | Parent | How it goes | Limit |
|---|---|---|---|---|
| A pack | `custom_nodes/<pack>/`, ignored by the platform's git | none: the author's to clean | Removed in the panel or by deleting the folder | none |
| Packages packs asked for | the engine's environment (`.venv/`, or the released app's runtime) | the installed packs | After a pack is removed, the next start brings the environment back to the platform's own packages plus what the remaining packs ask for | none |

`uv sync` removes packages the lock file does not name. The engine therefore
checks at start that each pack's requirements are there, and installs what is
missing.

## Order of work

1. The engine loads packs from `custom_nodes/`, with tests for a good pack, a
   broken one and a disabled one.
2. Installing and removing, with dependencies and the warning.
3. The panel: the packs, the warning and missing packs. A demo first.
4. The first pack: the light puzzle solver, tested on boards from recorded
   frames.

After step 1 the author can already use nodes written on this computer.

## For the owner to decide

1. **Packs shared by all scenarios**, as in ComfyUI, instead of code inside
   each scenario. Recommended: one 2048 or search pack then serves many
   scenarios, and a scenario stays data only.
2. **The scenario file gains an optional list of the packs it needs.** Files
   without it do not change, but an older engine refuses a file that has it.
   Proposed without a schema bump, which AGENTS.md otherwise asks for.
