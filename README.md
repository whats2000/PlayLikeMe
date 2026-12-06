# PlayLikeMe

Record yourself playing a game, and PlayLikeMe learns to play like you.

An agent infers a state graph from the recording and guesses your decision
logic; you confirm or correct it in a visual panel. When it meets a screen it
does not expect, it stops and reports instead of clicking blindly.

The App UI is available in English, Traditional Chinese, Simplified Chinese
and Japanese.

Phase 1 targets browser games; native window games come later through the
same backend interface.

See [docs/design.md](docs/design.md). Currently in the spike stage.

## Getting started

**Players** download the PlayLikeMe app, import a scenario someone shared,
and run it. No Python, uv or other tooling is needed.

**Scenario authors** use the same app with an agent such as Claude Code to
record, build, test and share scenarios.

**Platform developers**, working on PlayLikeMe itself, and scenario authors
running its tools from source are recommended to use
[uv](https://docs.astral.sh/uv/):

```sh
uv sync
uv run pytest
```

uv is recommended, not required: `pip install -e .` in a virtual
environment works too.

## Licence

GPL-3.0-or-later, see [LICENSE](LICENSE). The scenario model and parts of
the engine are adapted from
[Klick'r (Smart AutoClicker)](https://github.com/Nain57/Smart-AutoClicker),
also GPL-3.0-or-later; see [NOTICE.md](NOTICE.md).
