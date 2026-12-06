# Perception Patterns Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The general-purpose perception nodes a complex scenario needs to
read a screen that moves and scrolls: regions anchored to a detection, every
instance of an element, fields read per instance, n-way classification,
colour rules, binary glyph reading, "has this area stopped changing", items
collected across a scroll, and picking the best item, all composable without
writing a node for any one game.

**Architecture:** Builds on the engine core and its node protocol. Two
additions to the protocol carry most of it: a region may be anchored to an
earlier result or to the current item, and a node may run child nodes on
each item of a list (through the context, with the same capability limits).
Items are a typed value (`ItemList`). Collections are named lists kept by
the runner across frames. Everything is proven on an extended toy world (a
scrolling list of rows and a grid of cards drawn from shapes) and kept stable
by the decision corpus.

**Tech Stack:** Python 3.12, uv, numpy, OpenCV, pydantic v2, the engine core.

**Spec:** [docs/design.md](../../design.md) (Conditions beyond one image;
Composition first, including the bar for the node library; Pattern nodes;
The node protocol), [CLAUDE.md](../../../CLAUDE.md).

## Global Constraints

- No node, parameter, fixture or example refers to a real game. Every node
  is general: if a decision looks game-specific, implement the general rule
  behind it.
- Existing scenarios keep loading unchanged: new parameters have defaults,
  and changed nodes bump their minor version (core-node semver, design.md).
- "Not found" stays UNKNOWN. A list that comes back empty is a value, not a
  verdict about the screen, and can never identify a state (find_all is a
  perception node; identify needs a screen-reading condition).
- Nodes never wait. "Has it settled" is a condition on consecutive frames,
  evaluated by the runner each step.
- Child nodes run with no more capabilities than their parent declares, and
  never with input.
- New parameters get labels in all four locale files.
- Verification per task: `uv run pytest -q` and
  `uv run python -m pyflakes src tests spike` both clean. The decision
  corpus must not change unless a task says so.

## Review Focus

1. **An anchor that is UNKNOWN.** Every region anchored to it resolves to
   UNKNOWN with a note naming the anchor; nothing falls back to absolute
   coordinates. Test in Task 1.
2. **An anchored region that runs off the frame** (an anchor near the
   edge). The node returns UNKNOWN ("region outside frame"), with no clipping
   that silently shrinks the search. Test in Task 1.
3. **A list that scrolls by less than one row**, so the same row is seen
   twice in different places. Collect must count it once. Test in Task 8.
4. **Every candidate unreadable.** Pick returns UNKNOWN, never "no
   candidates" as FALSE, and never a guess. Test in Task 9.
5. **Two rows tie on the rank key.** Pick is deterministic: the earlier
   item in list order wins. Test in Task 9.

---

## File Structure

```
src/playlikeme/nodes/regions.py          RegionSpec, Anchored, resolve_region
src/playlikeme/nodes/items.py            Item, ItemList
src/playlikeme/nodes/core/find_all.py    core.find_all, core.grid
src/playlikeme/nodes/core/each.py        core.each, core.count_true
src/playlikeme/nodes/core/classify.py    core.classify
src/playlikeme/nodes/core/colour.py      core.color_fraction
src/playlikeme/nodes/core/unchanged.py   core.unchanged
src/playlikeme/nodes/core/collect.py     core.collect, core.clear
src/playlikeme/nodes/core/pick.py        core.pick
src/playlikeme/nodes/preprocess.py       + rule_mask, mask_within ops
src/playlikeme/nodes/protocol.py         + NodeContext.item, run_child, previous_frame
src/playlikeme/engine/values.py          + collections
src/playlikeme/engine/processor.py       + child execution, previous frame
src/playlikeme/scenario/schema.py        + Scenario.collections
src/playlikeme/scenario/load.py          + anchored regions, nested refs, collections
tests/fixtures/toy_list.py               scrolling list and card grid toy world
tests/test_regions.py, test_find_all.py, test_each.py, test_classify.py,
tests/test_colour.py, test_unchanged.py, test_collect.py, test_pick.py,
tests/test_list_world.py
tests/corpus/list.decisions.json
```

---

### Task 1: Anchored regions

**Files:** Create `nodes/regions.py`; modify `nodes/core/match.py`,
`nodes/core/read.py`, `nodes/core/preprocess.py`, `nodes/preprocess.py`
(`search_area`), `scenario/load.py`. Test `tests/test_regions.py`.

**Interfaces:**
- `Anchored(anchor: str, box: tuple[int, int, int, int], origin: Literal["top_left", "center"] = "top_left")`
  (pydantic). `anchor` is `"result.<as>"` or `"item"`. `box` is
  `(x0, y0, x1, y1)` relative to the anchor's box (its first evidence
  region) at `origin`.
- `RegionSpec = Rect | Anchored`.
- `resolve_region(spec: RegionSpec | None, ctx: NodeContext, node_id: str) -> Rect | None | Result`:
  a `Rect` or `None` (whole frame) passes through. An anchored spec returns
  the absolute `Rect`, or `Result(UNKNOWN)` with a note: `"anchor result.a is not confirmed"`,
  `"anchor result.a has no box"`, `"no current item"`.
- `match`, `read_glyphs` and `preprocess` accept `RegionSpec` for `region`
  (minor bumps: match 1.2.0, read_glyphs 1.2.0, preprocess 1.1.0).
- `core.match` gains `near_last: int | None = None`: search a window of that
  many px around the last confirmed match first, then the whole region; the
  last position is kept per node ref by the processor.
- Loader: `anchor: result.<as>` must name an earlier ref in the same list;
  `anchor: item` is allowed only inside `core.each` fields (Task 3).

- [ ] **Step 1: Failing tests**

```python
def test_region_relative_to_anchor_top_left(scene):     # anchor at (200,100); box (10,20,50,40) -> Rect(210,120,40,20)
def test_region_relative_to_anchor_center(scene):
def test_unknown_anchor_makes_region_unknown(scene):    # note names the anchor; no absolute fallback
def test_anchored_region_off_frame_is_unknown(scene):   # anchor near the right edge -> "region outside frame"
def test_match_with_anchored_region_finds_child(scene):
def test_near_last_finds_moved_target(scene):           # moved 30 px: found in window; moved 300 px: found by full search
def test_loader_rejects_anchor_defined_later(tmp_path):
def test_loader_rejects_item_anchor_outside_each(tmp_path):
def test_plain_rect_scenarios_still_load(tmp_path):
```

- [ ] **Steps 2-4:** fail, implement, pass. Corpus unchanged.
- [ ] **Step 5: Commit** `feat(nodes): regions anchored to a detection`

---

### Task 2: Item lists, `core.find_all` and `core.grid`

**Files:** Create `nodes/items.py`, `nodes/core/find_all.py`; locale keys.
Test `tests/test_find_all.py`.

**Interfaces:**
- `Item(box: Rect, score: float, fields: dict[str, Result] = {})`;
  `ItemList = tuple[Item, ...]` (the `value` of a list result).
- `core.find_all` 1.0.0, PERCEPTION, `{READ_SCREEN}`. Params: `template`,
  `region: RegionSpec | None`, `threshold = 0.9`, `max_items = 50`,
  `suppress: tuple[int, int] | None` (half-size of the band suppressed around
  each hit; default the template size), `fully_inside: tuple[int, int, int, int] = (0, 0, 0, 0)`
  (margins: an item counts only if its box grown by these margins lies inside
  the region). Result: `TRUE`, value `ItemList` sorted top to bottom then left
  to right, `confidence` = lowest kept score (1.0 when empty). Region
  UNKNOWN or flat template → UNKNOWN.
- `core.grid` 1.0.0, PERCEPTION, no effects: items at fixed positions
  relative to an anchor. Params: `anchor: str`, `cells: list[tuple[int, int, int, int]]`
  (boxes relative to the anchor), `labels: list[str] = []`. UNKNOWN when the
  anchor is not confirmed. Used for layouts that never scroll (a card grid).

- [ ] **Step 1: Failing tests**

```python
def test_find_all_returns_every_row_in_order(list_world):     # 4 visible rows -> 4 items, y ascending
def test_find_all_suppresses_duplicates(list_world):          # one row never yields two items
def test_find_all_fully_inside_drops_cut_rows(list_world):    # row cut by the region edge is dropped
def test_find_all_empty_is_true_with_no_items(list_world):    # empty list is a value, verdict TRUE
def test_find_all_unknown_region_is_unknown(list_world):
def test_find_all_cannot_identify_a_state(tmp_path):          # identify: [find_all] only -> ScenarioError
def test_grid_positions_follow_anchor(card_world):
```

- [ ] **Steps 2-5:** fail, implement, pass; commit `feat(nodes): find every instance, and fixed grids`

---

### Task 3: Child nodes per item: `core.each` and `core.count_true`

**Files:** Create `nodes/core/each.py`; modify `nodes/protocol.py`,
`engine/processor.py`, `scenario/load.py`; locale keys. Test `tests/test_each.py`.

**Interfaces:**
- `NodeContext` gains `item: Item | None` and
  `run_child(ref: NodeRef, item: Item | None) -> Result`, supplied by the
  processor. A child whose spec declares an effect the parent lacks, or any
  `SEND_INPUT`, raises `EffectNotDeclared`.
- `core.each` 1.0.0, PERCEPTION, `{READ_SCREEN}`. Params:
  `items: str` (`result.<as>` of an `ItemList`),
  `fields: dict[str, NodeRef]`. For every item it runs each field with
  `ctx.item` set, so field regions can use `anchor: item`. Value: a new
  `ItemList` whose items carry `fields`. UNKNOWN when `items` is not a
  confirmed list. Individual field results may be UNKNOWN; that is data for
  `core.pick`, not a failure of `each`.
- `core.count_true` 1.0.0, PERCEPTION, `{READ_SCREEN}`: params
  `checks: list[NodeRef]` (usually item-anchored matches); value = how many
  are TRUE; UNKNOWN if any is UNKNOWN.
- Loader: nested `NodeRef`s in `fields` and `checks` are resolved and
  validated like top-level refs (kind, params, templates), stored in
  `LoadedScenario.params`, and may use `anchor: item`.

- [ ] **Step 1: Failing tests**

```python
def test_each_reads_fields_per_row(list_world):          # field "value" read_glyphs at item-relative box -> per-row values
def test_each_field_unknown_is_kept_not_fatal(list_world):
def test_count_true_counts_empty_slots(list_world):      # rows with 0, 1, 2 empty slots
def test_child_cannot_send_input(tmp_path):              # core.click in fields -> ScenarioError
def test_loader_validates_nested_params(tmp_path):       # bad threshold inside a field -> path names the field
```

- [ ] **Steps 2-5:** fail, implement, pass; commit `feat(nodes): read fields on every item of a list`

---

### Task 4: `core.classify`

**Files:** Create `nodes/core/classify.py`; locale keys. Test `tests/test_classify.py`.

**Interfaces:** `core.classify` 1.0.0, CONDITION, `{READ_SCREEN}`. Params:
`region: RegionSpec`, `classes: dict[str, str]` (label → template name,
variants allowed), `threshold = 0.85`, `min_margin = 0.05`,
`source: str | None` (preprocessed input, as match). Each class is scored at
its best position in the region. Result: value = winning label,
`confidence` = its score, `value_margin` over the runner-up in `evidence`;
`TRUE` only if score ≥ threshold and margin ≥ min_margin; otherwise UNKNOWN.
Labels are text, so they are tested with `core.pick`'s `equals` clause
(Task 9); `core.compare` stays numeric.

- [ ] **Step 1: Failing tests**

```python
def test_classify_picks_the_icon(list_world):               # 4 icon classes -> "star", margin > 0.1
def test_classify_close_runner_up_is_unknown(list_world):  # two near-identical classes -> UNKNOWN
def test_classify_digit_against_rivals(list_world):        # first digit "6" vs 2,3,5 classes
def test_classify_with_anchor_item(list_world):            # inside core.each
```

- [ ] **Steps 2-5:** fail, implement, pass; commit `feat(nodes): classify a region among labelled templates`

---

### Task 5: Colour rules: `core.color_fraction`, `rule_mask`, `mask_within`

**Files:** Create `nodes/core/colour.py`; modify `nodes/preprocess.py`;
locale keys. Test `tests/test_colour.py`.

**Interfaces:**
- `ColourRule`: a list of terms, all of which must hold per pixel. Term:
  `{a: "r"|"g"|"b"|"h"|"s"|"v", op: ">"|">="|"<"|"<=", b: <channel> | None, value: int = 0}`,
  meaning `a op (b + value)` when `b` is given, else `a op value`.
- `core.color_fraction` 1.0.0, PERCEPTION, `{READ_SCREEN}`: params
  `region: RegionSpec`, `rule: ColourRule`; value = fraction of pixels in
  the region that satisfy the rule (0..1), `TRUE` when the region resolves.
- Preprocess ops: `{op: rule_mask, rule: ColourRule}` (white where the rule
  holds) and `{op: mask_within, rule: ColourRule, min_row_pixels: int = 1}`:
  keep the current mask only between the first and last pixel, row by row,
  of the pixels matching `rule` on the step's input (rows with fewer than
  `min_row_pixels` such pixels are cleared). Preprocess bumps to 1.2.0.

- [ ] **Step 1: Failing tests**

```python
def test_rule_terms(colour):                       # g > r + 12 and g > b + 12 on known pixels
def test_color_fraction_on_card(card_world):       # highlighted card 0.7, others < 0.05
def test_rule_mask_is_binary(card_world):
def test_mask_within_clips_to_shape_rows(card_world):  # text outside a slanted tag is removed
```

- [ ] **Steps 2-5:** fail, implement, pass; commit `feat(nodes): colour rules for fractions and masks`

---

### Task 6: Binary glyph reading and patterns

**Files:** Modify `nodes/core/read.py` (1.3.0); locale keys. Test in `tests/test_read.py`.

**Interfaces:** `core.read_glyphs` gains
`metric: Literal["ccoeff", "jaccard"] = "ccoeff"` (jaccard: both window and
exemplar binarised at 128, score = intersection over union, tried at
vertical offsets ±1) and `pattern: str | None = None` (a regular expression
the whole reading must match; its first group, if any, becomes the value).
A reading that does not match the pattern is UNKNOWN with the note
`"reading 'x' does not match pattern"`.

- [ ] **Step 1: Failing tests**

```python
def test_jaccard_reads_masked_badge(card_world):   # "+140%" on a mask -> value "140" with pattern r"\+(\d+)%"
def test_pattern_mismatch_is_unknown(card_world):  # "+14" without % -> UNKNOWN
def test_ccoeff_default_unchanged(digits):          # existing behaviour, corpus unchanged
```

- [ ] **Steps 2-5:** fail, implement, pass; commit `feat(nodes): binary glyph reading with a value pattern`

---

### Task 7: Frame memory and `core.unchanged`

**Files:** Create `nodes/core/unchanged.py`; modify `nodes/protocol.py`,
`engine/processor.py`, `engine/runner.py`; locale keys. Test `tests/test_unchanged.py`.

**Interfaces:**
- `NodeContext.previous_frame: Frame | None`: the frame of the previous
  runner step (not the re-verification frame).
- `core.unchanged` 1.0.0, CONDITION, `{READ_SCREEN}`: params
  `region: RegionSpec`, `max_diff: float = 1.5`, `downscale: int = 4`.
  Grey, downscaled region of this frame against the same region of the
  previous frame: TRUE if the mean absolute difference < `max_diff`, FALSE
  if not, UNKNOWN on the first frame or when the region does not resolve on
  both frames.

- [ ] **Step 1: Failing tests**

```python
def test_unchanged_true_when_list_stops(list_world):    # wheel at the end of the list -> TRUE
def test_unchanged_false_while_scrolling(list_world):
def test_unchanged_unknown_on_first_frame(list_world):
```

- [ ] **Steps 2-5:** fail, implement, pass; commit `feat(nodes): tell whether an area has stopped changing`

---

### Task 8: Collections: `core.collect` and `core.clear`

**Files:** Create `nodes/core/collect.py`; modify `engine/values.py`,
`scenario/schema.py`, `scenario/load.py`, `nodes/operands.py`; locale keys.
Test `tests/test_collect.py`.

**Interfaces:**
- `Scenario.collections: list[CollectionDecl(name: str)] = []`.
- `Values.collection(name) -> list[Item]`, created empty; kept across
  frames like counters.
- `core.collect` 1.0.0, ACTION, no effects: params `name`, `items: str`,
  `dedupe_by: str` (a field whose result has an evidence crop),
  `same_above: float = 0.93`. Adds each item whose dedupe crop matches no
  stored item's crop at ≥ `same_above` (template match of equal-size crops,
  trimmed by 3 px). Items whose dedupe field is UNKNOWN are not added and
  are reported in the evidence.
- `core.clear` 1.0.0, ACTION, no effects: params `name`.
- Operand `collection.<name>.count`. Loader checks the collection is
  declared.

- [ ] **Step 1: Failing tests**

```python
def test_collect_counts_distinct_rows_across_scroll(list_world):  # 10 rows, scrolled in steps -> count 10
def test_collect_half_row_scroll_counts_once(list_world):          # Review Focus 3
def test_collect_unknown_dedupe_field_not_added(list_world):
def test_clear_resets(list_world):
def test_undeclared_collection_refused(tmp_path):
```

- [ ] **Steps 2-5:** fail, implement, pass; commit `feat(nodes): collect distinct items across frames`

---

### Task 9: `core.pick`

**Files:** Create `nodes/core/pick.py`; locale keys. Test `tests/test_pick.py`.

**Interfaces:** `core.pick` 1.0.0, PERCEPTION, no effects. Params:
- `items: str` (an `ItemList` with fields);
- `where: list[Clause]`, all must hold. Clause:
  `{field: str, is_true: bool}` | `{field, equals: str}` | `{field, op, value: float}`;
  a clause on an UNKNOWN field makes the item ineligible and counts it as
  unknown;
- `rank_by: str | None`, `order: Literal["desc", "asc"] = "desc"`;
- `refuse_when_unknown_below: float | None`: if the best eligible item's
  rank value is below this and any item's rank field is UNKNOWN, refuse
  (UNKNOWN: "an unread item might be better");
- `monotonic: Literal["desc", "asc"] | None`: items are expected sorted by
  the rank field in list order; an item that breaks the order has its rank
  treated as UNKNOWN;
- `target: str | None`: a field whose result position becomes the pick's
  position (for example a button inside the row); default the item's centre.

Result: `TRUE` with the chosen `Item` as value and the target position, the
earlier item winning ties; `FALSE` ("no item qualifies") only when every
item was read and none qualifies; `UNKNOWN` when no item qualifies and some
were unknown, or the guard refuses.

- [ ] **Step 1: Failing tests**

```python
def test_pick_first_row_meeting_rules(list_world):        # icon equals star, value >= 500, empty slots >= 1
def test_pick_best_by_rank(card_world):
def test_pick_tie_earlier_wins(card_world):               # Review Focus 5
def test_pick_all_unknown_is_unknown(card_world):         # Review Focus 4
def test_pick_none_qualifies_is_false(card_world):        # every item read, none qualifies
def test_pick_refuses_below_while_unread(card_world):
def test_pick_monotonic_marks_outlier_unknown(card_world):
def test_pick_target_field_position(list_world):          # position of the row's button
```

- [ ] **Steps 2-5:** fail, implement, pass; commit `feat(nodes): pick the best item by rules`

---

### Task 10: The composition, end to end

**Files:** Create `tests/fixtures/toy_list.py`, `tests/test_list_world.py`,
`tests/corpus/list.decisions.json`.

**The toy world** (shapes and seven-segment digits only): a panel title
(anchor) above a scrolling list of 10 rows; each row has a header shape, an
icon from 4 shapes, a 3-digit value, two slots (empty or filled) and a
button. A refresh button reshuffles the rows. Clicking a row's button opens
a card grid: 8 cards in 2 rows, each with a "+NN%" badge drawn as text on a
slanted coloured tag, some cards highlighted (busy). Clicking a card
"commits" it.

**The scenario** (YAML in the fixture, built only from core nodes):
- the list state: anchor match (`near_last`), `find_all` rows
  (`fully_inside`), `each` with fields icon (`classify`), value
  (`read_glyphs`), slots (`count_true`), button (`match`); `collect` rows
  by a name strip; `pick` the first row with icon = star, value ≥ 500,
  slots ≥ 1, target = button; click it (irreversible);
- when nothing qualifies and the list has stopped (`unchanged`), refresh;
- the grid state: `grid` cards, `each` with badge (`preprocess` rule_mask +
  mask_within, `read_glyphs` jaccard + pattern), busy (`color_fraction`);
  `pick` the highest badge not busy, `refuse_when_unknown_below`,
  `monotonic: desc`; click it.

- [ ] **Step 1: Failing tests**

```python
def test_list_world_picks_the_right_row(list_world_runner):   # seeded rows -> the expected row index
def test_list_world_refreshes_when_none_qualify(list_world_runner)
def test_card_grid_picks_highest_free_badge(list_world_runner)
def test_list_corpus_unchanged(list_world_runner):            # decisions == tests/corpus/list.decisions.json
```

- [ ] **Steps 2-5:** fail, implement, pass; generate the list corpus once,
  inspect it, commit `test(nodes): a scrolling list and a card grid built from core nodes`

---

## After this plan

- A check on recorded frames, kept outside the repo as user data: build a
  real scenario's list and grid states from these nodes and compare their
  decisions with the recorded frames, in Observe mode.
- Next plan (runtime and control): configurable humanised gestures and
  delays, wheel and drag action nodes, timers, counter freshness, recovery
  events for unknown screens, try-candidates, settle before an irreversible
  action, a stop action, near-miss samples, user-first input with an idle
  resume, pause and resume.
