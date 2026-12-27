# Contributing to PlayLikeMe

This guide is for people who work on PlayLikeMe itself: the engine, the nodes
and the panel. To build a scenario, follow the
[README](README.md#%EF%B8%8F-build-a-scenario) instead.

## Before you start

- **Found a bug?** Open an [issue](https://github.com/whats2000/PlayLikeMe/issues).
  For a security bug, read [SECURITY.md](SECURITY.md) first.
- **Want to change how the panel looks or is operated?** Open an issue before
  you write code. Those changes start as a demo the owner approves.
- **Want a new kind of decision in scenarios?** That is a new node, never a
  special case for one game. See "The node protocol" in
  [docs/design.md](docs/design.md).

## Set up

You need [git](https://git-scm.com/) 2.40+, [uv](https://docs.astral.sh/uv/),
[Node.js](https://nodejs.org/) 22.22+ or 24.15+, [pnpm](https://pnpm.io/) 9+
and Chrome.

```bash
git clone https://github.com/whats2000/PlayLikeMe.git
cd PlayLikeMe
uv sync --extra dev
pnpm -C panel install
pnpm -C panel build
uv run playlikeme serve
```

The last command prints the panel URL. The engine serves the panel you last
built, and keeps the code it started with: restart it after changing Python
code.

To see panel changes as you type, leave the engine running and start the dev
server in a second terminal with two environment variables:

| Variable | Value |
| :--- | :--- |
| `PLM_DAEMON` | `http://127.0.0.1:47615` (the engine's address) |
| `PLM_TOKEN` | what the file `workspace/token` holds |

```bash
pnpm -C panel dev
```

## How it fits together

```mermaid
flowchart LR
    rec[Recording] --> agent[Coding agent<br/>via MCP]
    agent --> draft[Draft scenario]
    draft --> panel[Panel]

    subgraph daemon[Engine]
        sched[Scheduler] --> runner[Runner]
        runner --> states[State graph]
        states --> nodes[Nodes]
        nodes --> backend[Backend]
    end

    panel -- run --> sched
    backend -- CDP --> game[Game in Chrome]
    runner -. status and incidents .-> panel
    panel -. debug with agent .-> agent
```

- **Backend** sees and controls the game. Phase 1 uses CDP for browser games.
- **Nodes** are the conditions, readers and actions. Built-in and contributed
  nodes use the same protocol.
- **Runner** runs each scenario as a state machine; the **scheduler** decides
  which scenario holds the input.
- **Panel** and **agent** read the same status and evidence.

The engine is Python in `src/playlikeme/`, with its tests in `tests/`. The panel
is Vue and TypeScript in `panel/`. Code and docs often call the engine "daemon".

## Test

| What you changed | Run |
| :--- | :--- |
| The engine or a node | `uv run --extra dev pytest` |
| The panel | `pnpm -C panel test`, `pnpm -C panel typecheck`, `pnpm -C panel build` |
| Something you can see or operate in the panel | also `pnpm -C panel e2e --project=<block>` |

The e2e blocks are `canvas`, `inspector`, `run`, `composer`, `scenarios`,
`checklist` and `shell` (the rest). Run only the one you touched; the pull
request runs them all. Before the first run, install the browser they use:
`pnpm -C panel exec playwright install --only-shell chromium`.

GitHub does not run the engine's tests yet, so run them yourself and say so in
the pull request.

## Open a pull request

- **Follow the design.** [docs/design.md](docs/design.md) says how PlayLikeMe
  works. If your change contradicts it, raise that in an issue first. If your
  change adds to it, update it in the same pull request.
- **Keep the five languages together.** Text in the panel, messages from the
  engine and the README exist in English, Traditional Chinese, Simplified
  Chinese, Japanese and Korean. Change all five at once.
- **Keep examples generic.** No names or pictures from a specific game in code,
  tests or fixtures.
- **Write commits as** `type(scope): summary`, in lower case, for example
  `fix(panel): keep the zoom after a reload`. Types: `feat`, `fix`, `docs`,
  `refactor`, `test`, `chore`, `spike`.

[AGENTS.md](AGENTS.md) has the full rules, including how to credit code ported
from Klick'r. Coding agents that work in this repo read it too.

PlayLikeMe is licensed under [GPL-3.0-or-later](LICENSE), and so is what you
contribute.
