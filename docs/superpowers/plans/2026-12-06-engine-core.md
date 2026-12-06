# Engine Core Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A deterministic engine that loads a versioned YAML scenario, identifies
the current state on each frame, evaluates its events through nodes that follow
the node protocol, and pauses with an incident bundle whenever it cannot proceed
with confidence, all verified offline against synthetic frames.

**Architecture:** `src/playlikeme/` holds four layers: a backend interface (with
an in-memory replay backend), the node protocol plus core nodes, the scenario
schema and loader, and the engine (a per-frame event processor ported from
Klick'r, and a state-graph runner on top of it that owns identification,
transitions, modes and incidents). Tests drive a scripted toy world drawn from
shapes, so no game assets enter the repo.

**Tech Stack:** Python 3.12, uv, numpy, opencv-python-headless
(`TM_CCOEFF_NORMED`), pydantic v2, PyYAML, pytest, pyflakes.

**Spec:** [docs/design.md](../../design.md) (Scenario model, Nodes, Alerts,
Modes, Backend interface, Compatibility), [docs/vision.md](../../vision.md)
(Milestone 1), [CLAUDE.md](../../../CLAUDE.md).

**Not in this plan** (each gets its own plan): CDP backend, MCP server, author
panel with its node editor and live status (this plan supplies the per-node
outputs and previews it displays), `playlikeme author`, pattern nodes, timers and
scheduler, hot reload, schema migrations beyond the version check.

## Global Constraints

- Every new `.py` file starts with the project header:
  `# PlayLikeMe - <what this file does>` / `# Copyright (C) 2026 whats2000` /
  `#` / `# SPDX-License-Identifier: GPL-3.0-or-later`.
- Files adapted from Klick'r use the full header template in CLAUDE.md, with
  upstream commit `699bff818519bc418addb7f0bdad5fbfb6c3f720` and the upstream
  line `Copyright (C) 2024 Kevin Buzeau`.
- Examples, fixtures, names and comments are generic: no real game, title,
  asset or personal setup appears anywhere.
- Code, comments and commit messages in English; commits follow
  `type(scope): summary` with the Co-Authored-By trailer.
- `uv` only; `uv.lock` is committed.
- Every user-facing string (node titles, parameter labels) lives in the four
  locale files `en`, `zh-TW`, `zh-CN`, `ja`; none are hard-coded.
- A node never turns absence into a verdict: "not found" is `UNKNOWN`, never
  `FALSE`, unless the node is explicitly an absence check.
- Image files are read and written with `np.fromfile` + `cv2.imdecode` /
  `cv2.imencode` + `tofile`, never `cv2.imread`/`imwrite` (they fail on
  non-ASCII Windows paths).
- Verification per task: `uv run pytest -q` and
  `uv run python -m pyflakes src tests` both clean.

## Review Focus

1. **Two states match the same frame.** Expected: treated as unknown, with a
   reason naming both, never "first one wins". Test in Task 9.
2. **Paths with non-ASCII characters** (a user folder like `C:\Users\使用者`).
   Expected: templates load and incidents write. Test in Task 2.
3. **Region outside the frame or smaller than the template.** Expected:
   `UNKNOWN` with an evidence note, no exception. Test in Task 4.
4. **Game view resized since authoring.** Expected: immediate pause with
   `VIEWPORT_MISMATCH`, never clicks at scaled-wrong coordinates. Test in Task 9.
5. **Capture stops producing new frames** (tab frozen or backend error).
   Expected: pause with `CAPTURE_STALLED` after `frame_stall_ms`, not an
   endless wait. Test in Task 9.

---

## File Structure

```
pyproject.toml                         package, deps, entry point
src/playlikeme/__init__.py             __version__
src/playlikeme/geometry.py             Point, Rect
src/playlikeme/clock.py                Clock, SystemClock, FakeClock
src/playlikeme/imageio.py              read_image, write_image (unicode-safe)
src/playlikeme/frame.py                Frame
src/playlikeme/backends/base.py        Backend protocol, Capabilities, Health, BackendError
src/playlikeme/backends/replay.py      ReplayBackend (frames in, inputs recorded)
src/playlikeme/i18n.py                 LANGS, t(), locale loading
src/playlikeme/locales/{en,zh-TW,zh-CN,ja}.json
src/playlikeme/nodes/protocol.py       Kind, Effect, Verdict, Evidence, Result, NodeSpec, Node, NodeContext
src/playlikeme/nodes/registry.py       register, resolve, UnknownNode
src/playlikeme/nodes/templates.py      TemplateStore (variants)
src/playlikeme/nodes/operands.py       resolve_operand
src/playlikeme/nodes/core/match.py     core.match
src/playlikeme/nodes/core/read.py      core.read_glyphs
src/playlikeme/nodes/core/compare.py   core.compare
src/playlikeme/nodes/core/actions.py   core.click, core.counter
src/playlikeme/nodes/preprocess.py     ImageValue, Op models, apply_ops
src/playlikeme/nodes/core/preprocess.py core.preprocess
src/playlikeme/scenario/schema.py      pydantic models, SCHEMA_VERSION
src/playlikeme/scenario/load.py        load_scenario, LoadedScenario, ScenarioError
src/playlikeme/engine/values.py        Values (counters)          [Klick'r port]
src/playlikeme/engine/processor.py     EventProcessor             [Klick'r port]
src/playlikeme/engine/trace.py         Trace, TraceEntry
src/playlikeme/engine/incident.py      IncidentKind, write_incident
src/playlikeme/engine/runner.py        Mode, RunStatus, Runner, StepReport
src/playlikeme/cli.py                  playlikeme check | replay
tests/fixtures/toy.py                  toy world: screens, ToyBackend, write_toy_scenario
tests/corpus/toy.decisions.json        golden decisions
tests/test_*.py                        one file per module
```

---

### Task 1: Package skeleton

**Files:**
- Create: `pyproject.toml`, `uv.lock`, `src/playlikeme/__init__.py`, `src/playlikeme/cli.py`, `tests/test_cli.py`

**Interfaces:**
- Produces: `playlikeme.__version__ = "0.1.0"`; console script `playlikeme` → `playlikeme.cli:main(argv: list[str] | None = None) -> int`.

- [ ] **Step 1: Write the failing test**

```python
from playlikeme import __version__
from playlikeme.cli import main

def test_version_flag(capsys):
    assert main(["--version"]) == 0
    assert capsys.readouterr().out.strip() == f"playlikeme {__version__}"
```

- [ ] **Step 2: Create `pyproject.toml`** — hatchling, `src/` layout,
  `requires-python = ">=3.12"`, dependencies `numpy>=2`,
  `opencv-python-headless>=4.10`, `pydantic>=2.8`, `pyyaml>=6`; optional extra
  `dev = ["pytest>=8", "pyflakes>=3"]`; `[project.scripts] playlikeme`;
  `[tool.pytest.ini_options] testpaths = ["tests"]`, `pythonpath = ["tests"]`;
  hatch includes `src/playlikeme/locales/*.json`. Run `uv sync --extra dev`.
- [ ] **Step 3: Run the test, see it fail**, then implement `main` with argparse
  (`--version`, subparsers added in Task 11).
- [ ] **Step 4: Run** `uv run pytest -q` → PASS; pyflakes clean.
- [ ] **Step 5: Commit** `build: package skeleton with uv and a version flag`
  (include `uv.lock`).

---

### Task 2: Geometry, clock, frames, image I/O, backend interface, replay backend

**Files:**
- Create: `geometry.py`, `clock.py`, `imageio.py`, `frame.py`, `backends/__init__.py`, `backends/base.py`, `backends/replay.py`
- Test: `tests/test_backend.py`

**Interfaces:**
- Produces:
  - `Point(x: int, y: int)`, `Rect(x: int, y: int, w: int, h: int)` frozen dataclasses; `Rect.center() -> Point`, `Rect.inside(w: int, h: int) -> bool`, `Rect.contains(p: Point) -> bool`.
  - `Clock` protocol `now_ms() -> int`; `SystemClock`; `FakeClock(start_ms=0)` with `advance(ms: int)`.
  - `read_image(path: Path) -> np.ndarray` (BGR uint8, raises `FileNotFoundError`), `write_image(path: Path, img: np.ndarray) -> None` (creates parents).
  - `Frame(image: np.ndarray, t_ms: int, seq: int)` frozen; `Frame.size -> tuple[int, int]` as `(w, h)`.
  - `Capabilities(background_input: bool, needs_focus: bool, survives_minimise: bool, parallel_safe: bool)`, `Health(alive: bool, visible: bool, rendering: bool)`, `BackendError(Exception)`.
  - `Backend` Protocol: `name: str`, `capabilities: Capabilities`, `attach(target: str) -> None`, `detach() -> None`, `capture() -> Frame`, `click(p: Point, button: str = "left") -> None`, `drag(a: Point, b: Point) -> None`, `wheel(p: Point, dy: int) -> None`, `key(k: str) -> None`, `health() -> Health`.
  - `ReplayBackend(frames: Sequence[np.ndarray], clock: FakeClock, interval_ms: int = 100)`: each `capture()` advances the clock by `interval_ms` and returns the next frame with `seq` 0, 1, 2…; after the last frame it keeps returning the last one **with the same seq** (models a frozen view). Inputs are appended to `.inputs: list[tuple[str, tuple]]`, e.g. `("click", (Point(1, 2), "left"))`. Capabilities: all `True`.

- [ ] **Step 1: Write the failing tests**

```python
def test_replay_frames_advance_then_freeze():
    clock = FakeClock()
    b = ReplayBackend([img(1), img(2)], clock, interval_ms=100)
    f0, f1, f2 = b.capture(), b.capture(), b.capture()
    assert (f0.seq, f1.seq, f2.seq) == (0, 1, 1)
    assert (f0.t_ms, f1.t_ms, f2.t_ms) == (100, 200, 300)

def test_replay_records_inputs():
    b = ReplayBackend([img(1)], FakeClock())
    b.click(Point(5, 6))
    assert b.inputs == [("click", (Point(5, 6), "left"))]

def test_image_roundtrip_non_ascii_path(tmp_path):
    p = tmp_path / "使用者" / "テスト.png"
    write_image(p, img(7))
    assert (read_image(p) == img(7)).all()

def test_rect_inside():
    assert Rect(0, 0, 10, 10).inside(10, 10)
    assert not Rect(5, 5, 10, 10).inside(10, 10)
```

(`img(v)` is a local helper: `np.full((20, 30, 3), v, np.uint8)`.)

- [ ] **Step 2: Run, see them fail.**
- [ ] **Step 3: Implement** the files above.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(backend): backend interface and a replay backend`

---

### Task 3: Node protocol, registry, locales

**Files:**
- Create: `i18n.py`, `locales/{en,zh-TW,zh-CN,ja}.json`, `nodes/__init__.py`, `nodes/protocol.py`, `nodes/registry.py`, `nodes/templates.py`
- Test: `tests/test_protocol.py`

**Interfaces:**
- Produces:
  - `LANGS = ("en", "zh-TW", "zh-CN", "ja")`; `t(key: str, lang: str) -> str` (falls back to `en`, then to the key).
  - `PROTOCOL_VERSION = 1`.
  - `Kind(StrEnum)`: `CONDITION`, `PERCEPTION`, `ACTION`.
  - `Effect(StrEnum)`: `READ_SCREEN`, `SEND_INPUT`, `IRREVERSIBLE`, `INPUT_LOCK`.
  - `Verdict(StrEnum)`: `TRUE`, `FALSE`, `UNKNOWN`.
  - `Evidence(node: str, region: Rect | None, score: float | None, note: str = "", crop: np.ndarray | None = None)`.
  - `Result(verdict: Verdict, value: Any = None, confidence: float = 0.0, position: Point | None = None, evidence: list[Evidence] = [])`.
  - `NodeSpec(id: str, version: str, kind: Kind, effects: frozenset[Effect], params: type[BaseModel], budget_ms: int = 50, adapted_from: str | None = None)`.
  - `EffectNotDeclared(Exception)`.
  - `NodeContext(spec: NodeSpec, frame: Frame | None, templates: TemplateStore, values: Values, results: dict[str, Result], input: InputHandle | None, rng: random.Random)`: properties `frame` and `input` raise `EffectNotDeclared` unless the spec declares `READ_SCREEN` / `SEND_INPUT`; `values` is read-only (`get` only) for non-`ACTION` kinds. `InputHandle` wraps a `Backend` and exposes only `click`, `drag`, `wheel`, `key`. (`Values` comes from Task 8; until then type it as a protocol with `get(name) -> float` and `set(name, v)`.)
  - `class Node`: `spec: ClassVar[NodeSpec]`; `run(self, ctx: NodeContext, params: BaseModel) -> Result`.
  - `register(cls) -> cls` decorator; `resolve(node_id: str, major: int) -> type[Node]`; `UnknownNode(node_id, major)` with message `unknown node {id} (major {major})`; `all_nodes() -> list[type[Node]]`.
  - `TemplateStore(root: Path)`: `get(name: str) -> list[np.ndarray]` returns `name.png` plus every `name.v<N>.png`, cached; missing → `FileNotFoundError(name)`. `glyphs(dir_name: str) -> dict[str, list[np.ndarray]]` maps the first character of each file stem in `root/dir_name/` to its images.

`register` rejects (raises `ValueError`):
- an id not matching `^(core|local)\.[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*$`;
- a version that is not `MAJOR.MINOR.PATCH`;
- the same id and major registered twice;
- a `core.*` node missing `node.<id>.title` or `node.<id>.param.<field>` (each field of `params`) in any of the four locale files.

- [ ] **Step 1: Write the failing tests**

```python
def test_condition_node_has_no_input(dummy_ctx):
    ctx = dummy_ctx(effects={Effect.READ_SCREEN}, kind=Kind.CONDITION)
    with pytest.raises(EffectNotDeclared):
        ctx.input

def test_frame_needs_read_screen(dummy_ctx):
    with pytest.raises(EffectNotDeclared):
        dummy_ctx(effects=set(), kind=Kind.CONDITION).frame

def test_register_rejects_missing_locale():
    with pytest.raises(ValueError, match="node.core.nolabels.title"):
        register(make_node_class("core.nolabels"))

def test_resolve_by_major():
    assert resolve("core.match", 1).spec.version.startswith("1.")
    with pytest.raises(UnknownNode, match="unknown node core.match \\(major 9\\)"):
        resolve("core.match", 9)

def test_every_core_node_labelled_in_all_languages():
    for cls in all_nodes():
        for lang in LANGS:
            assert t(f"node.{cls.spec.id}.title", lang) != f"node.{cls.spec.id}.title"

def test_template_variants(tmp_path):
    write_image(tmp_path / "btn.png", a); write_image(tmp_path / "btn.v2.png", b)
    assert len(TemplateStore(tmp_path).get("btn")) == 2
```

(`test_resolve_by_major` and the all-languages test go green once Task 4
registers `core.match`; mark them `xfail(strict=True)` here and remove the
mark in Task 4.)

- [ ] **Step 2: Run, see them fail.**
- [ ] **Step 3: Implement** the files. Core nodes register when
  `playlikeme.nodes.core` is imported; `registry.resolve` imports it lazily.
- [ ] **Step 4: Run** → PASS (xfails as expected).
- [ ] **Step 5: Commit** `feat(nodes): node protocol, registry and locale files`

---

### Task 4: `core.match`

**Files:**
- Create: `nodes/core/__init__.py`, `nodes/core/match.py`; add locale keys
- Test: `tests/test_match.py`

**Interfaces:**
- Consumes: Task 3 protocol, `TemplateStore`.
- Produces: node `core.match` 1.0.0, kind `CONDITION`, effects `{READ_SCREEN}`.
  Params model `MatchParams`: `template: str`, `region: Rect | None = None`
  (whole frame), `threshold: float = 0.9`, `min_margin: float = 0.05`,
  `lookalikes: list[str] = []`, `expect: Literal["present", "absent"] = "present"`,
  `absent_below: float = 0.5`.
  Result: `confidence` = best score over all variants; `position` = centre of the
  best match in frame coordinates; `value = {"score": s, "margin": m}`; one
  `Evidence` with region, score, crop of the best location.

Verdict rules:
- `present`: `TRUE` iff `score >= threshold` and `score - best_lookalike >= min_margin`
  (lookalikes scored in the same region; none → margin = score). Otherwise `UNKNOWN`.
- `absent`: `TRUE` iff `score < absent_below`; `FALSE` iff the `present` rule
  would give `TRUE`; otherwise `UNKNOWN`.
- Region not inside the frame, or smaller than the template: `UNKNOWN`, note
  `"region outside frame"` / `"region smaller than template"`.

- [ ] **Step 1: Write the failing tests** (synthetic frame: grey canvas with a
  drawn shape; templates cut from it)

```python
def test_present_true_on_clear_match(scene):      # verdict TRUE, confidence > 0.99, position == shape centre
def test_missing_is_unknown_not_false(scene):    # template absent from frame -> UNKNOWN
def test_lookalike_too_close_is_unknown(scene):  # lookalike = same shape 1px shifted colour -> margin < 0.05 -> UNKNOWN
def test_absent_true_when_clearly_gone(scene):   # expect="absent" on blank region -> TRUE
def test_absent_false_when_present(scene):       # expect="absent" with shape present -> FALSE
def test_region_outside_frame_is_unknown(scene): # Rect(600, 300, 100, 100) on 640x360 -> UNKNOWN, note "region outside frame"
def test_region_smaller_than_template(scene):    # -> UNKNOWN, note "region smaller than template"
def test_best_variant_wins(scene):               # v2 variant matches, base does not -> TRUE
```

Write each with explicit asserts on `verdict`, `note`, and where stated
`confidence`/`position`.

- [ ] **Step 2: Run, see them fail.**
- [ ] **Step 3: Implement** with `cv2.matchTemplate(..., cv2.TM_CCOEFF_NORMED)`
  over the region crop; best = max over variants.
- [ ] **Step 4: Run** → PASS; drop the Task 3 xfail marks.
- [ ] **Step 5: Commit** `feat(nodes): core.match with look-alike margins`

---

### Task 5: `core.read_glyphs`, operands, `core.compare`

**Files:**
- Create: `nodes/core/read.py`, `nodes/operands.py`, `nodes/core/compare.py`; locale keys
- Test: `tests/test_read.py`, `tests/test_compare.py`

**Interfaces:**
- Consumes: protocol, `TemplateStore.glyphs`.
- Produces:
  - `core.read_glyphs` 1.0.0, `PERCEPTION`, `{READ_SCREEN}`. Params: `glyphs: str`
    (directory under templates), `region: Rect`, `threshold: float = 0.85`,
    `min_margin: float = 0.05`, `max_len: int = 12`. Result value: the read
    string; `confidence` = lowest glyph score. Verdict `TRUE` iff at least one
    glyph is read and every glyph's margin over the next-best character at the
    same spot is `>= min_margin`; else `UNKNOWN` (note names the ambiguous
    position or `"no glyphs"`).
  - `resolve_operand(op: str | float, ctx: NodeContext) -> tuple[float | None, bool]`
    returning `(value, known)`. Forms: a number; `"counter.<name>"`;
    `"result.<as>"` (that result's `value` parsed as float; unknown if the
    result's verdict is not `TRUE` or the value does not parse).
  - `core.compare` 1.0.0, `CONDITION`, no effects. Params:
    `left: str | float`, `op: Literal[">", ">=", "==", "<=", "<"]`,
    `right: str | float`. `TRUE`/`FALSE` by comparison (`==` with epsilon
    `1e-9`, as in Klick'r); `UNKNOWN` if either operand is unknown.

Glyph algorithm: for every character, match each exemplar over the region and
keep peaks `>= threshold`; non-maximum suppression across all characters by
horizontal overlap (> 50 % of the narrower width), keeping the highest; margin
of a kept glyph = its score minus the best other character's score at that
spot; sort by x; stop at `max_len`.

- [ ] **Step 1: Write the failing tests**

```python
def test_reads_digits_left_to_right(digits):     # renders "407" in seven-segment -> value "407", TRUE
def test_ambiguous_glyph_is_unknown(digits):     # exemplars "8" and a near-"8" with margin < 0.05 -> UNKNOWN
def test_empty_region_is_unknown(digits):        # note "no glyphs"
def test_compare_with_result(ctx_with_result):   # result.hp = "407", compare result.hp >= 50 -> TRUE
def test_compare_unknown_operand(ctx_with_result):  # result verdict UNKNOWN -> compare UNKNOWN
def test_compare_counter(ctx_with_counter):      # counter.tries == 3 -> TRUE
```

Seven-segment digits are drawn by a test helper (`tests/fixtures/toy.py`,
`draw_digits(img, text, x, y, scale)`), filled rectangles only, so the
fixture is identical on every platform.

- [ ] **Step 2: Run, see them fail.** **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(nodes): glyph reader and comparisons`

---

### Task 6: Action nodes and humanised clicks

**Files:**
- Create: `nodes/core/actions.py`; locale keys
- Test: `tests/test_actions.py`

**Interfaces:**
- Produces:
  - `core.click` 1.0.0, `ACTION`, `{SEND_INPUT, INPUT_LOCK}`. Params:
    `at: str | None = None` (`"result.<as>"`, clicks that result's `position`),
    `point: Point | None = None`, `offset: Point = Point(0, 0)`,
    `jitter_px: int = 3`. Exactly one of `at`/`point` (validator). Target =
    base + offset + uniform jitter in `[-jitter_px, jitter_px]` from `ctx.rng`.
    If `at` names a result that is not `TRUE` or has no position →
    `Result(UNKNOWN)` and no input sent.
  - `core.counter` 1.0.0, `ACTION`, no effects. Params: `name: str`,
    `op: Literal["set", "add"]`, `value: str | float` (operand). Unknown operand
    → `UNKNOWN`, counter unchanged.

- [ ] **Step 1: Write the failing tests**

```python
def test_click_at_result_with_jitter_in_bounds(action_ctx):   # 50 runs, every click within 3px of position + offset
def test_click_is_deterministic_per_seed(action_ctx):         # same seed -> same click sequence
def test_click_refuses_unknown_target(action_ctx):            # result verdict UNKNOWN -> no backend input, UNKNOWN
def test_counter_add(action_ctx):                             # add 2 to 1 -> 3
def test_click_needs_send_input():                            # ctx built without SEND_INPUT -> EffectNotDeclared
```

- [ ] **Step 2–4:** fail, implement, pass.
- [ ] **Step 5: Commit** `feat(nodes): click and counter actions`

---

### Task 7: Scenario schema and loader

**Files:**
- Create: `scenario/__init__.py`, `scenario/schema.py`, `scenario/load.py`
- Test: `tests/test_scenario.py`

**Interfaces:**
- Consumes: `resolve`, `NodeSpec.params`, `TemplateStore`.
- Produces:
  - `SCHEMA_VERSION = 1`.
  - Models (pydantic, `extra="forbid"`): `NodeRef(node: str, major: int = 1,
    params: dict = {}, as_: str | None (alias "as"), irreversible: bool = False)`;
    `Expect(state: str, timeout_ms: int = 5000)`;
    `Event(id: str, type: Literal["trigger", "screen"] = "screen",
    operator: Literal["and", "or"] = "and", conditions: list[NodeRef] (min 1),
    actions: list[NodeRef] = [], keep_detecting: bool = False,
    cooldown_ms: int = 0, enabled: bool = True, expect: Expect | None = None)`;
    `State(identify: list[NodeRef] (min 1), events: list[Event] = [])`;
    `Counter(name: str, default: float = 0)`;
    `Limits(unknown_grace_ms: int = 3000, stuck_repeats: int = 5, frame_stall_ms: int = 5000)`;
    `Scenario(schema_version: int, id: str, name: str, requires: str | None = None,
    viewport: tuple[int, int], templates: str = "templates",
    counters: list[Counter] = [], states: dict[str, State],
    global_events: list[Event] = [], limits: Limits = Limits())`.
  - `LoadedScenario(scenario: Scenario, root: Path, templates: TemplateStore,
    version: str, params: dict[int, BaseModel])`: `version` = first 12 hex of
    sha256 over the YAML bytes and every template file (sorted by path);
    `params[id(node_ref)]` holds each ref's validated params model.
  - `load_scenario(path: Path) -> LoadedScenario`; `ScenarioError(Exception)`.

Load-time checks, each a `ScenarioError` with a message naming the place
(`states.list.events[1].conditions[0]`):
- `schema_version > SCHEMA_VERSION` → `needs PlayLikeMe {requires} or later`
  (or `needs a newer PlayLikeMe` when `requires` is absent). Never half-loads.
- unknown node / major; params that fail the node's model;
- a node of the wrong kind in a slot (conditions and identify: `CONDITION` or
  `PERCEPTION`; actions: `ACTION`);
- a trigger event using a node with `READ_SCREEN`;
- `counter.<name>` operands or `core.counter` names not declared in `counters`;
- `result.<as>` referring to an `as` not defined earlier in the same event;
- `expect.state` not in `states`; duplicate event ids across the scenario;
- templates and glyph directories that do not exist.

- [ ] **Step 1: Write the failing tests** (YAML strings written to `tmp_path`)

```python
def test_loads_minimal(tmp_path):                 # one state, one match -> LoadedScenario, version is 12 hex chars
def test_newer_schema_refused(tmp_path):          # schema_version 2, requires "0.4" -> "needs PlayLikeMe 0.4 or later"
def test_unknown_node(tmp_path):                  # node core.nope -> "unknown node core.nope (major 1)" and the path
def test_bad_param(tmp_path):                     # threshold: "high" -> error names states.menu.identify[0]
def test_undeclared_counter(tmp_path):            # compare counter.tries -> "counter tries is not declared"
def test_trigger_cannot_read_screen(tmp_path):    # trigger event with core.match -> error
def test_expect_unknown_state(tmp_path):
def test_version_changes_with_template(tmp_path): # rewrite a template -> different version
def test_loads_from_non_ascii_dir(tmp_path):      # scenario under tmp_path / "腳本"
```

- [ ] **Step 2–4:** fail, implement, pass.
- [ ] **Step 5: Commit** `feat(scenario): versioned schema and a strict loader`

---

### Task 8: Values and event processor (Klick'r port)

**Files:**
- Create: `engine/__init__.py`, `engine/values.py`, `engine/processor.py`, `engine/trace.py`
- Test: `tests/test_processor.py`

Upstream (read before porting; keep the attribution header):
- `core/smart/processing/src/main/java/com/buzbuz/smartautoclicker/core/processing/data/processor/ScenarioProcessor.kt`
- `.../processor/ConditionsVerifier.kt`
- `.../processor/state/CountersState.kt`

What carries over: trigger events evaluated before screen events, each list in
order; AND/OR short-circuit; per-event cooldown starting when the event fires;
a fired screen event stops the screen list unless `keep_detecting`; disabled
events (`enabled: false`, set by hand in the panel) are skipped; counters
created with defaults, writes to undeclared names ignored. What is dropped:
held gestures, broadcasts, timers, toggle-event actions, Android scaling. What
changes: conditions are tri-state, and an event fires only if its combined
verdict is `TRUE` (AND: all `TRUE`; OR: any `TRUE`); `UNKNOWN` never fires.

**Interfaces:**
- Consumes: `LoadedScenario`, `resolve`, `NodeContext`, `Clock`.
- Produces:
  - `TraceEntry(t_ms: int, seq: int, state: str | None, kind: str, detail: dict)`;
    `Trace(capacity: int = 200)` with `add(...)`, `entries() -> list[TraceEntry]`.
  - `Values(counters: list[Counter])`: `get(name) -> float`, `set(name, v)`,
    `snapshot() -> dict[str, float]`.
  - `Firing(event_id: str, results: dict[str, Result], irreversible: bool)`.
  - `EventProcessor(loaded: LoadedScenario, values: Values, clock: Clock, rng: random.Random, trace: Trace | None = None)`:
    - `evaluate(event: Event, frame: Frame) -> tuple[Verdict, dict[str, Result]]` — conditions only, no actions (also what the panel's Test button will call);
    - `select(events: list[Event], frame: Frame) -> list[Firing]` — events that would fire this frame, in order, applying cooldowns, trigger-before-screen and `keep_detecting`;
    - `execute(firing: Firing, frame: Frame, input: InputHandle | None) -> list[Result]` — runs the event's actions in order, stops at the first `UNKNOWN` action result, starts the cooldown;
    - nodes exceeding `budget_ms` add a `("budget", {...})` trace entry; the result is still used.
  - `Firing.irreversible` is true if any action ref has `irreversible: true` or
    its node declares `Effect.IRREVERSIBLE`.

- [ ] **Step 1: Write the failing tests** (events built with fake condition
  nodes registered under `local.test_*` that return a fixed verdict)

```python
def test_triggers_before_screen():          # screen event listed first, trigger second -> trigger fires first
def test_and_short_circuits():               # FALSE then a node that records calls -> second never called
def test_unknown_never_fires():              # AND(TRUE, UNKNOWN) and OR(UNKNOWN) -> no firing
def test_first_screen_event_stops_list():    # two matching screen events -> only the first
def test_keep_detecting_continues():         # keep_detecting on the first -> both
def test_cooldown_blocks_until_elapsed():    # cooldown 1000: fires at t=0, not at t=500, again at t=1000
def test_action_chain_stops_on_unknown():    # click on UNKNOWN result -> counter action after it not run
def test_undeclared_counter_write_ignored():
def test_disabled_event_skipped():          # enabled: false -> never selected
```

- [ ] **Step 2–4:** fail, port, pass.
- [ ] **Step 5: Commit** `feat(engine): event processor adapted from Klick'r`

---

### Task 9: State-graph runner

**Files:**
- Create: `engine/runner.py`; `tests/fixtures/__init__.py`, `tests/fixtures/toy.py`
- Test: `tests/test_runner.py`

**Interfaces:**
- Consumes: `EventProcessor`, `Values`, `Backend`, `Clock`, `LoadedScenario`.
- Produces:
  - `Mode(StrEnum)`: `OBSERVE`, `SAFE`, `LIVE`.
  - `RunStatus(StrEnum)`: `RUNNING`, `EXPECTING`, `PAUSED`.
  - `IncidentKind(StrEnum)` (in `engine/incident.py`, file created here with
    just the enum): `UNKNOWN_STATE`, `TRANSITION_TIMEOUT`, `STUCK`,
    `CAPTURE_STALLED`, `VIEWPORT_MISMATCH`.
  - `Pause(kind: IncidentKind, reason: str)` — `reason` is one sentence.
  - `StepReport(seq: int, state: str | None, fired: list[str], refused: list[tuple[str, str]], status: RunStatus, pause: Pause | None)`.
  - `Runner(loaded, backend, clock, mode=Mode.LIVE, incidents_dir: Path | None = None, seed: int = 0)`:
    `step() -> StepReport`, `run(max_steps: int) -> list[StepReport]` (stops at
    the first pause), attributes `status`, `state`, `trace`, `values`.
  - `tests/fixtures/toy.py`: `render(screen: str, **kw) -> np.ndarray` for
    screens `menu`, `list`, `result`, `popup` (640x360, shapes and
    seven-segment digits only); `ToyBackend(clock, popup_at_seq: int | None = None, row_values=(12, 73, 40), freeze_after: int | None = None)`
    implementing `Backend`, whose screen changes on clicks inside known button
    rects; `.chosen_row`; `write_toy_scenario(dir: Path) -> Path` writing
    `toy.yaml` and templates cut from `render()`.

Step order, every call:
1. Capture. `BackendError`, or `seq` unchanged for `limits.frame_stall_ms` →
   pause `CAPTURE_STALLED`.
2. `frame.size != scenario.viewport` → pause `VIEWPORT_MISMATCH`
   (reason: `The game view is {w}x{h} but the scenario was built at {W}x{H}.`).
3. Global events: `select` and run the first firing (interrupts); if one ran,
   the step ends here.
4. Identify: every state whose `identify` nodes are all `TRUE`. None or more
   than one → unknown for this frame (reason for more than one names both
   states). Unknown for longer than `limits.unknown_grace_ms` → pause
   `UNKNOWN_STATE`.
5. While `EXPECTING`: the expected state reached → `RUNNING`; past
   `timeout_ms` → pause `TRANSITION_TIMEOUT`; otherwise wait.
6. State events: `select`, then for each firing apply the mode:
   - `OBSERVE`: nothing executes; trace `would_fire`.
   - `SAFE`: an irreversible firing is refused (`refused`, reason
     `safe mode`), the whole event, not part of it.
   - `LIVE`: an irreversible firing captures a fresh frame and re-evaluates
     the event's conditions on it; anything but `TRUE` → refused
     (`precondition changed`). Otherwise `execute`.
   An executed event with `expect` → `EXPECTING`.
7. Stuck: the same event executed `limits.stuck_repeats` times in a row with
   the frame unchanged before and after (mean absolute difference < 1.0) →
   pause `STUCK`.

- [ ] **Step 1: Write the failing tests** (on the toy world)

```python
def test_happy_path_menu_to_result(toy):         # LIVE run -> states menu, list, result; chosen_row == 1 (73 >= 50)
def test_observe_sends_no_input(toy):            # OBSERVE -> backend.inputs == [], trace has would_fire
def test_safe_refuses_irreversible_pick(toy):    # SAFE -> refused [("pick_row_1", "safe mode")], chosen_row is None
def test_irreversible_reverified_on_fresh_frame(toy):  # row values change between frames -> refused "precondition changed"
def test_popup_dismissed_by_global_event(toy):   # popup_at_seq=3 -> closed, run continues to result
def test_unknown_state_pauses_after_grace(toy):  # blank screen -> PAUSED UNKNOWN_STATE only after 3000 ms
def test_two_states_match_is_unknown(toy):       # identify overlap -> reason names both states, pause after grace
def test_transition_timeout(toy):                # button does nothing -> TRANSITION_TIMEOUT
def test_viewport_mismatch(toy):                 # 800x450 frames -> immediate VIEWPORT_MISMATCH, no input
def test_capture_stalled(toy):                   # freeze_after=2 -> CAPTURE_STALLED after 5000 ms
def test_stuck_when_click_changes_nothing(toy):  # dead button with no expect -> STUCK after 5 repeats
```

- [ ] **Step 2–4:** fail, implement, pass.
- [ ] **Step 5: Commit** `feat(engine): state-graph runner with modes and alerts`

---

### Task 10: Incident bundles

**Files:**
- Modify: `engine/incident.py`, `engine/runner.py`
- Test: `tests/test_incident.py`

**Interfaces:**
- Produces: `write_incident(dir: Path, *, scenario: LoadedScenario, pause: Pause, mode: Mode, state: str | None, expected: str | None, frames: list[Frame], trace: list[TraceEntry], evidence: list[Evidence], values: dict[str, float]) -> Path`.
  Bundle `<incidents_dir>/<scenario_id>-<seq:06d>-<kind>/`:
  - `incident.json`: `{"bundle_schema": 1, "kind", "reason", "mode", "state", "expected", "scenario_id", "scenario_version", "protocol_version", "app_version", "nodes": {id: version}, "values", "trace": [...]}`;
  - `frames/<seq>.png` for the last 5 frames (the runner keeps a ring of 5);
  - `evidence/<n>-<node>.png` crops and `evidence.json` (`node`, `region`, `score`, `note`).
  The runner writes a bundle on every pause when `incidents_dir` is set and
  puts its path on `StepReport.incident: Path | None` (new field).

- [ ] **Step 1: Write the failing tests**

```python
def test_unknown_state_writes_bundle(toy, tmp_path):  # kind, reason, 5 frames, trace non-empty, version matches loaded
def test_bundle_under_non_ascii_dir(toy, tmp_path):   # incidents_dir = tmp_path / "事故"
def test_no_dir_no_bundle(toy):                       # incidents_dir None -> report.incident is None
```

- [ ] **Step 2–4:** fail, implement, pass.
- [ ] **Step 5: Commit** `feat(engine): incident bundles on every pause`

---

### Task 11: CLI and the reference decision corpus

**Files:**
- Modify: `cli.py`
- Create: `tests/corpus/toy.decisions.json`, `tests/test_corpus.py`
- Test: `tests/test_cli.py`

**Interfaces:**
- Produces:
  - `playlikeme check <scenario.yaml>` → prints `ok <id> <version>`, exit 0;
    on `ScenarioError` prints the message, exit 1.
  - `playlikeme replay <scenario.yaml> <frames_dir> [--mode observe|safe|live] [--incidents DIR] [--max-steps N]`
    → loads `*.png` sorted by name into a `ReplayBackend`, runs, prints one
    line per step `seq state fired refused status`, and the pause reason last;
    exit 0 when no pause, 2 on pause.
  - Corpus: `toy.decisions.json` holds, per seed scenario run (happy path,
    popup, safe), the list of `(seq, state, fired, refused, status)`. The test
    regenerates the runs and compares exactly; a mismatch fails with the first
    differing step. `UPDATE_CORPUS=1 uv run pytest tests/test_corpus.py`
    rewrites the file (document this in the test's docstring).

- [ ] **Step 1: Write the failing tests**

```python
def test_check_ok(toy_dir, capsys):         # exit 0, "ok toy "
def test_check_error(tmp_path, capsys):     # newer schema -> exit 1, message printed
def test_replay_observe(toy_frames, capsys):  # exit 0, no clicks, lines per step
def test_corpus_unchanged():                # decisions equal the stored file
```

- [ ] **Step 2–4:** fail, implement, generate the corpus once with
  `UPDATE_CORPUS=1`, inspect it by eye (states follow menu → list → result),
  then pass.
- [ ] **Step 5: Commit** `feat(cli): check and replay commands with a decision corpus`

---

### Task 12: Preprocessing with per-step previews

Added after the plan was first written, from the editor design (design.md,
Editing by hand: preprocess nodes, every node shows its output). Additive:
`source` defaults to `None`, so scenarios from Tasks 4-11 load unchanged.

**Files:**
- Create: `nodes/preprocess.py`, `nodes/core/preprocess.py`; locale keys
- Modify: `nodes/core/match.py`, `nodes/core/read.py`, `scenario/load.py`
- Test: `tests/test_preprocess.py`

**Interfaces:**
- Consumes: protocol, `TemplateStore`, `resolve_operand`-style `result.<as>` lookup in `ctx.results`.
- Produces:
  - `ImageValue(pixels: np.ndarray, origin: Point, scale: float, ops: tuple[Op, ...])`
    with `to_frame(p: Point) -> Point` (frame = origin + p / scale, rounded).
  - `Op`: pydantic discriminated union on `op`: `grayscale`,
    `threshold(value: int 0-255, invert: bool = False)`,
    `color_mask(lower: tuple[int, int, int], upper: tuple[int, int, int])` (HSV, OpenCV ranges),
    `scale(factor: float 0.25-4)`, `blur(ksize: odd int 1-31)`, `invert`.
    Every output stays 3-channel BGR uint8 so later steps and matching take one type.
  - `apply_ops(img: np.ndarray, ops: Sequence[Op]) -> list[np.ndarray]` — one
    image per step, pure.
  - `core.preprocess` 1.0.0, `PERCEPTION`, `{READ_SCREEN}`. Params:
    `region: Rect | None = None`, `source: str | None = None` (`"result.<as>"`
    of an earlier preprocess, to chain), `ops: list[Op]` (min 1). Value:
    `ImageValue`; verdict `TRUE`; one `Evidence` per step whose `crop` is
    that step's image and `note` the op name (the editor's preview).
    Region outside the frame, or an unknown source → `UNKNOWN`.
  - `core.match` and `core.read_glyphs` gain `source: str | None = None`
    (minor version 1.1.0). With a source, they search its `ImageValue`
    (region in source pixels), pass templates / glyph exemplars through
    `apply_ops(..., source.ops)` first, and map `position` back with
    `to_frame`. A source that is not `TRUE` → `UNKNOWN`.
  - Loader: `source` must name an `as` defined earlier in the same list by a
    `core.preprocess` ref; otherwise `ScenarioError`.

- [ ] **Step 1: Write the failing tests**

```python
def test_apply_ops_returns_each_step():           # [grayscale, threshold(128)] -> 2 images, last is 0/255 only, 3 channels
def test_preprocess_evidence_per_step(scene):     # evidence notes == ["grayscale", "threshold"], crops are those images
def test_color_mask_rescues_recoloured_button(scene):  # raw match on a re-tinted button UNKNOWN; via color_mask on its hue TRUE
def test_template_goes_through_same_ops(scene):   # threshold chain: match score > 0.99 on the binarised button
def test_scaled_source_maps_position_back(scene): # scale(0.5) -> match position equals the raw-frame centre within 1 px
def test_chained_preprocess(scene):               # preprocess B with source result.A -> ops of A then B recorded in ImageValue.ops
def test_unknown_source_is_unknown(scene):        # source preprocess region outside frame -> match UNKNOWN
def test_loader_rejects_bad_source(tmp_path):     # source result.x where x is core.match -> ScenarioError
def test_old_scenarios_still_load(tmp_path):      # Task 7 minimal YAML unchanged -> loads
```

- [ ] **Step 2–4:** fail, implement, pass.
- [ ] **Step 5: Commit** `feat(nodes): preprocessing with a preview per step`

---

## After this plan

Next plans, in order: CDP backend (starting with spike 4), pattern nodes plus
the composition-coverage spike (spike 0), then MCP and the author
panel.
