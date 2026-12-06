# PlayLikeMe

**English** | [繁體中文](README.zh-TW.md) | [简体中文](README.zh-CN.md) | [日本語](README.ja.md)

Record yourself playing a game, and PlayLikeMe learns to play like you.

> **Status: design stage.** There is no code or release yet. The workflow
> below is what is being built; see the milestones in
> [docs/vision.md](docs/vision.md).

## What it is

PlayLikeMe builds game automation that makes complex decisions **and can be
trusted**, without writing scenario-specific code.

- **From a recording to a draft.** Record yourself playing; an agent turns
  the recording into a draft scenario (screens, steps, and its guesses about
  your decisions), which you confirm or correct in a visual panel.
- **Built from nodes.** A scenario is a graph of game states. Each state is
  made of nodes (read a value, scan a list, pick the best, commit an action)
  that you combine and configure instead of writing code.
- **Trustworthy.** Every action is based on a confirmed detection. When a
  scenario meets a screen it does not know, it stops, turns red in the
  panel, explains why, and keeps the evidence for debugging with your agent.
- **Shareable.** Scenarios can be exported and imported by others, checked
  for compatibility before anything is clicked.

Phase 1 targets browser games; native window games come later. The app UI
will be available in English, Traditional Chinese, Simplified Chinese and
Japanese.

## Who it is for

| | What you do | What you need |
|---|---|---|
| **Players** | Download the app, import a scenario, preview its graph, run it | The app only |
| **Scenario authors** | Record, build and share scenarios with your own coding agent beside the panel in VS Code | A clone of this repo; [uv](https://docs.astral.sh/uv/) recommended |
| **Platform developers** | Build PlayLikeMe itself, contribute nodes | A clone of this repo; uv recommended, pip supported |

Planned author workflow:

```sh
uv sync
uv run playlikeme author
```

## What it will not do

PlayLikeMe only automates what a person could do by looking at the screen
and using a mouse and keyboard. It does not bypass anti-cheat, read or write
game memory, inject code, automate player-versus-player play, or automate
real-money trading. Automating a game can break its terms of service; that
decision stays with you.

## Documents

- [docs/vision.md](docs/vision.md): goal, non-goals, success criteria,
  milestones
- [docs/design.md](docs/design.md): how it works
- [docs/lessons.md](docs/lessons.md): the failures that shaped the design
- [CLAUDE.md](CLAUDE.md): working rules for platform development

## Licence

GPL-3.0-or-later, see [LICENSE](LICENSE). The scenario model and parts of
the engine are adapted from
[Klick'r (Smart AutoClicker)](https://github.com/Nain57/Smart-AutoClicker),
also GPL-3.0-or-later; see [NOTICE.md](NOTICE.md).
