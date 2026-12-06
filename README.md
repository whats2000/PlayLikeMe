# PlayLikeMe

Record yourself playing a game, and PlayLikeMe learns to play like you.

An agent infers a state graph from the recording and guesses your decision
logic; you confirm or correct it in a visual panel. When it meets a screen it
does not expect, it stops and reports instead of clicking blindly.

The App UI is available in English, Traditional Chinese, Simplified Chinese
and Japanese.

Phase 1 targets browser games; native window games come later through the
same backend interface.

Why it exists and what it will not do: [docs/vision.md](docs/vision.md).
How it works: [docs/design.md](docs/design.md). Currently in the spike stage.

## Getting started

**Players**: download the latest release of the PlayLikeMe app, import a
scenario file someone shared, preview its graph, and run it. No Python, uv,
agent or account is needed.

**Scenario authors**: clone this repo and use
[uv](https://docs.astral.sh/uv/) (recommended):

```sh
uv sync
uv run playlikeme author
```

Open the authoring workspace it prints in VS Code, show the panel in VS
Code's built-in browser, and work with your own coding agent beside it.

**Platform developers**: clone this repo, then `uv sync` and
`uv run pytest`. uv is recommended, not required; `pip install -e .` in a
virtual environment works too. See [CLAUDE.md](CLAUDE.md).

## Licence

GPL-3.0-or-later, see [LICENSE](LICENSE). The scenario model and parts of
the engine are adapted from
[Klick'r (Smart AutoClicker)](https://github.com/Nain57/Smart-AutoClicker),
also GPL-3.0-or-later; see [NOTICE.md](NOTICE.md).
