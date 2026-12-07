# Store and Authoring Core Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One in-process module holds the author's and the agent's shared state and every operation on it:
- scenario versions and drafts, kept in git;
- labelled samples, marks and incident feedback;
- the handoff queue;
- the read side the panel and the agent show;
- propose, verify and go-live.

**Architecture:** Two packages.
- `playlikeme.store` owns files on disk: the workspace layout, a thin git CLI wrapper, one git repo per scenario, sample sets, incident feedback and the handoff queue.
- `playlikeme.authoring` is the edit API. `Authoring(root, clock)` is the single facade that plans 3–5 wrap. It validates through the scenario loader, replays through the engine for verify, and hands a loaded version to `Runner.request_swap` to go live.

Drafts are written with git plumbing (a temporary index plus `commit-tree`), so a draft never touches the working tree. The working tree always equals the live version on `main`.

**Tech Stack:** Python 3.12, uv, pytest, the `git` CLI through `subprocess`, stdlib `tarfile` for `git archive`. No new Python dependencies.

**Spec:** [docs/superpowers/specs/2026-12-07-author-panel-mcp.md](../specs/2026-12-07-author-panel-mcp.md), sections "Authoring core", "Store", "Going live at a safe point" and build-order step 3.

**This is plan 2 of 5:**
1. Engine observability (landed on `feat/engine-observability`)
2. Store and authoring core (this plan)
3. Daemon and MCP server
4. Claude Code plugin
5. Panel port

## Global Constraints

- **Generic only.** No real game in code, tests, fixtures or docs. Tests use `tests/fixtures/toy.py`.
- **Behaviour unchanged.** Existing runs make the same decisions. `playlikeme check/replay/run` are untouched. Both decision corpora (`tests/test_corpus.py`) stay unchanged. The only engine change is two extra run-log fields (Task 6).
- **Engine clock only.** Stamps come from the injected clock: `clock.local_now().isoformat(timespec="seconds")` for `added`, and `clock.now_ms()` for ordering. Tests use `FakeClock`.
- **Never drive a real game to test.** Everything runs on the toy backend, replay frames or a fake.
- **No git words outside `playlikeme.store`.** Callers see versions (`v<n>`) and drafts (`draft/<n>`), never shas, branches or "commit".
- **Scenario repos are the store's own.** Each repo is set up at init with `core.autocrlf=false` and `commit.gpgsign=false`, branch `main`. Every commit carries the identity `PlayLikeMe <playlikeme@localhost>`, set through `GIT_AUTHOR_*`/`GIT_COMMITTER_*` env vars, so no user git config is needed. Bytes round-trip exactly, because the loader's version hash reads raw bytes.
- **Commits:** one per task, with the trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Verification:** `uv run pytest -q` stays green after every task. `uv run --extra dev python -m pyflakes src tests` reports nothing.

## Review Focus

Tests must pin each of these to the task that owns it:
1. **A draft whose patch does not load.** It raises `ProposeError` with the loader's message. No branch and no draft record are left, the next draft number is not consumed, and the live version is untouched. → Task 2 `test_bad_patch_leaves_no_draft`.
2. **A second go-live while the first is still waiting for a safe point.** The second replaces the first, as `request_swap` does. The first draft ends `superseded` and is never reported live. `main` ends on the second, and the runner applies exactly one swap. → Task 3 `test_second_go_live_supersedes_pending`.
3. **A mark on a frame id that was pruned.** `FrameGone` is raised and nothing is written: no sample, no feedback, no queue item. A handoff validates every mark before writing any. → Task 4 `test_mark_on_pruned_frame_writes_nothing`, Task 5 `test_handoff_with_gone_frame_writes_nothing`.
4. **Verify with no samples for the draft's templates.** The result is `proven=False` with `why_not` naming the missing samples, never a pass. Recorded frames are still checked. → Task 7 `test_verify_without_samples_is_not_proven`.
5. **Git repo missing, git missing, or a dirty working tree.**
   - A scenario folder with no `.git` is imported as v1 on open.
   - A missing `git` executable raises `GitMissing` with one plain sentence.
   - Hand edits in the working tree make `go_live` refuse with `DirtyRepo` naming the files. `propose` still works, because plumbing never touches the working tree.
   → Task 1 `test_folder_without_git_is_imported_as_v1`, `test_missing_git_is_one_sentence`, Task 3 `test_go_live_refuses_hand_edits`.

---

## Workspace layout (decided here; Task 1 creates it)

```
<root>/
  scenarios/<scenario>/          git repo: exactly one top-level *.yaml, plus templates/
  incidents/<bundle>/            as the runner writes today, plus feedback.json
  samples/<scenario>/<template>/ <frame id>.png, crops/<frame id>-<i>.png, labels.json
  runs/<run>/log.jsonl, frames/  RunLog + FrameStore; run id "<scenario>-<nnnn>"
  queue/handoffs.jsonl           append-only ops, folded on read
  drafts/<scenario>/<n>.json     draft state, verify result, reject note
  state/<scenario>.json          {"pinned": n | null}
  cache/<scenario>/<commit>/     exported trees for loading; disposable
```

**Frame refs** are the only way marks and views name a frame:
- `run/<run>/<frame id>`: a `FrameStore` frame.
- `incident/<bundle>/<seq>`: `incidents/<bundle>/frames/<seq:06d>.png`.

Anything else is a `ValueError`. There are no bare ids.

---

### Task 1: Workspace, git wrapper and scenario repos

**Files:**
- Create: `src/playlikeme/store/__init__.py`, `src/playlikeme/store/workspace.py`, `src/playlikeme/store/git.py`, `src/playlikeme/store/repo.py`
- Create: `tests/fixtures/workspace.py`
- Test: `tests/test_store_repo.py`

**Interfaces:**
- Produces, in `playlikeme.store.git`:
  - `class StoreError(Exception)`, `class GitMissing(StoreError)`, `class DirtyRepo(StoreError)` with `paths: list[str]`.
  - `class Git(exe: str = "git")`, with `run(repo: Path, *args: str, input: bytes | None = None, env: dict | None = None) -> bytes`. A non-zero exit raises `StoreError` carrying stderr; `FileNotFoundError` raises `GitMissing("git is not installed or not on PATH")`.
- Produces, in `playlikeme.store.repo`:
  - `@dataclass(frozen=True) class Version`: `n: int` (1-based on `main`'s first-parent line, oldest first), `commit: str`, `author_kind: str`, `author_name: str`, `reason: str`, `load_version: str | None`, `draft: int | None`.
  - `class ScenarioRepo`:
    - `open(dir: Path, git: Git) -> ScenarioRepo` (classmethod)
    - `id: str` (the folder name), `dir: Path`
    - `scenario_file() -> str`: the single top-level `*.yaml`; none or several raise `StoreError`
    - `head() -> str`
    - `versions() -> list[Version]`
    - `write_commit(files: dict[str, bytes | None], base: str, trailers: dict[str, str], subject: str) -> str`: plumbing only (`GIT_INDEX_FILE` temp index, `read-tree base`, `hash-object -w`, `update-index`, `write-tree`, `commit-tree`); `None` deletes; returns the commit, updates no ref
    - `set_ref(name: str, commit: str) -> None`, `refs(prefix: str) -> dict[str, str]`
    - `tree(commit: str) -> str`
    - `trailers(commit: str) -> dict[str, str]`
    - `export(commit: str, dest: Path) -> Path`: `git archive --format=tar` piped into `tarfile`; idempotent
    - `dirty() -> list[str]`: from `status --porcelain`
    - `advance_main(commit: str) -> None`: fast-forward when `commit`'s parent is `head()`. Otherwise it writes a new commit on `head()` with `commit`'s tree and trailers. Then `reset --hard` (callers check `dirty()` first).
  - Trailer keys: `Author-Kind`, `Author-Name`, `Reason`, `Load-Version`, `Draft`, `Incident`.
- Produces, in `playlikeme.store.workspace`:
  - `class Workspace(root: Path)`, with:
    - `scenarios_dir`, `incidents_dir`, `runs_dir`, `queue_file: Path`
    - `samples_dir(scenario)`, `drafts_dir(scenario)`, `state_file(scenario)`, `cache_dir(scenario) -> Path`
    - `scenario_ids() -> list[str]`
    - `new_run(scenario: str, max_bytes: int = 200_000_000, keep_recent: int = 50) -> Run`
    - `runs(scenario: str | None = None) -> list[str]`
  - `@dataclass class Run`: `id: str`, `dir: Path`, `log: RunLog`, `frames: FrameStore`. The run id is `<scenario>-<nnnn>`, the next free number.
- Produces, in `tests/fixtures/workspace.py`: `toy_workspace(tmp_path, doc: dict | None = None) -> Path`. It writes the toy scenario (`write_toy_scenario`) into `<tmp>/ws/scenarios/toy/` and returns the root.

- [ ] **Step 1: Write the failing tests** in `tests/test_store_repo.py`:

```python
def test_folder_without_git_is_imported_as_v1(tmp_path):
    root = toy_workspace(tmp_path)
    repo = ScenarioRepo.open(root / "scenarios/toy", Git())
    [v1] = repo.versions()
    assert (v1.n, v1.author_kind, v1.reason) == (1, "author", "imported")
    assert repo.dirty() == []

def test_write_commit_leaves_working_tree_alone(tmp_path):
    repo = ScenarioRepo.open(toy_workspace(tmp_path) / "scenarios/toy", Git())
    before = (repo.dir / "toy.yaml").read_bytes()
    c = repo.write_commit({"toy.yaml": b"x: 1\n"}, repo.head(), {"Reason": "t"}, "t")
    assert (repo.dir / "toy.yaml").read_bytes() == before and repo.head() != c
    assert repo.trailers(c)["Reason"] == "t"

def test_export_round_trips_bytes(tmp_path): ...      # exported toy.yaml and templates/*.png byte-equal
def test_reason_keeps_non_ascii(tmp_path): ...        # trailer "Reason: 誤認 incident 12" reads back equal
def test_missing_git_is_one_sentence(tmp_path):
    with pytest.raises(GitMissing, match="git is not installed"):
        ScenarioRepo.open(toy_workspace(tmp_path) / "scenarios/toy", Git("no-such-git-exe"))
def test_two_yaml_files_refused(tmp_path): ...         # StoreError names both files
def test_new_run_numbers_runs(tmp_path): ...            # toy-0001 then toy-0002; log and frames dirs exist
```

- [ ] **Step 2: Run** `uv run pytest tests/test_store_repo.py -q`. Expected: FAIL, `ModuleNotFoundError: playlikeme.store`.
- [ ] **Step 3: Implement.** `open` on a folder without `.git` runs:
  - `init -b main` and the repo config from Global Constraints;
  - `add -A`, `write-tree`, `commit-tree`, `update-ref refs/heads/main`, with trailers `Author-Kind: author`, `Reason: imported`.

  Import never validates the scenario. It writes `Load-Version` only if `load_scenario` succeeds. Commit messages go through stdin as UTF-8 (`commit-tree -F -`).
- [ ] **Step 4: Run** `uv run pytest -q` and pyflakes. Expected: pass and clean.
- [ ] **Step 5: Commit:** `git commit -m "Keep each scenario in its own git repo inside a workspace"`.

---

### Task 2: Propose, drafts, pin and reject

**Files:**
- Create: `src/playlikeme/authoring/__init__.py` (exports `Authoring`), `src/playlikeme/authoring/core.py`, `src/playlikeme/authoring/drafts.py`
- Test: `tests/test_authoring_drafts.py`

**Interfaces:**
- Consumes: `Workspace`, `ScenarioRepo`, `Git` (Task 1); `load_scenario`, `ScenarioError`, `LoadedScenario` (`playlikeme.scenario.load`).
- Produces, in `playlikeme.authoring.drafts`:
  - `@dataclass(frozen=True) class Author`: `kind: Literal["agent", "author"]`, `name: str`.
  - `Patch = dict[str, bytes | str | None]`: repo-relative POSIX path to new content. `str` is UTF-8 encoded; `None` deletes. The whole YAML is sent, not a diff.
  - `class ProposeError(StoreError)`.
  - `@dataclass(frozen=True) class Draft`, with fields:
    - `n: int`, `ref: str` (`"draft/<n>"`)
    - `author: Author`, `reason: str`, `incident: str | None`
    - `base_version: int`
    - `state: Literal["pending", "going_live", "live", "superseded", "rejected"]`
    - `verify: dict | None`, `reject: dict | None`
- Produces, on `Authoring(root: Path, clock, git: Git | None = None)` in `playlikeme.authoring.core`:
  - `scenario_ids() -> list[str]`, `versions(scenario: str) -> list[Version]`
  - `propose(scenario: str, patch: Patch, reason: str, author: Author, incident: str | None = None) -> str`: returns `"draft/<n>"`
  - `drafts(scenario: str) -> list[Draft]`, `draft(scenario: str, ref: str) -> Draft`
  - `load(scenario: str, ref: str) -> LoadedScenario`: `ref` is `"live"`, `"v<n>"` or `"draft/<n>"`; it loads from `cache/<scenario>/<commit>/`
  - `pin(scenario: str, version: int) -> None`, `unpin(scenario: str) -> None`, `pinned(scenario: str) -> int | None`
  - `reject(scenario: str, ref: str, note: str, marks: list[Mark] = ()) -> None`. Marks are stored only from Task 4 on; until then a non-empty `marks` raises `NotImplementedError`.
  - One `threading.RLock` guards every write in `Authoring`.
- Patch rules:
  - Paths must be relative and must not contain `..`.
  - Paths must not start with `.git`.
  - At least one change, and the resulting tree differs from the base (else `ProposeError("the change changes nothing")`).
  - The base is always the live head.
- Draft numbers come from the highest existing `draft/<n>` ref, plus 1.

- [ ] **Step 1: Write the failing tests:**

```python
def test_propose_makes_a_pending_draft(tmp_path):
    a = Authoring(toy_workspace(tmp_path), FakeClock())
    ref = a.propose("toy", {"toy.yaml": yaml_with(go_threshold=0.85)}, "incident 12", Author("agent", "Claude"))
    d = a.draft("toy", ref)
    assert (ref, d.state, d.author.kind, d.reason, d.base_version) == ("draft/1", "pending", "agent", "incident 12", 1)
    assert a.load("toy", ref).scenario.id == "toy" and len(a.versions("toy")) == 1

def test_bad_patch_leaves_no_draft(tmp_path):
    a = Authoring(toy_workspace(tmp_path), FakeClock())
    with pytest.raises(ProposeError, match="template nope not found"):
        a.propose("toy", {"toy.yaml": yaml_with(go_template="nope")}, "r", Author("agent", "x"))
    assert a.drafts("toy") == []
    assert a.propose("toy", {"toy.yaml": yaml_with(go_threshold=0.8)}, "r", Author("agent", "x")) == "draft/1"

def test_patch_cannot_leave_the_repo(tmp_path): ...    # "../x", "/x", ".git/config" -> ProposeError, nothing written
def test_empty_change_refused(tmp_path): ...           # patch equal to live -> ProposeError("the change changes nothing")
def test_patch_adds_a_template_variant(tmp_path): ...  # templates/go.v2.png bytes; the draft loads, live does not have it
def test_pin_and_unpin(tmp_path): ...                  # pinned() round-trips; pin(9) on 1 version -> StoreError
def test_reject_records_note(tmp_path): ...            # state "rejected", reject["note"] kept
```
  `yaml_with(**edits) -> str` is a helper in the test file. It edits `toy_doc()` (the `go` match of `pick_row_*` is `conditions[2]`) and dumps it.
- [ ] **Step 2: Run** `uv run pytest tests/test_authoring_drafts.py -q`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement.** `propose` runs in this order:
  1. Check the paths.
  2. `write_commit` onto the live head, with trailers `Author-Kind`, `Author-Name`, `Reason`, `Incident` (if any) and `Draft: <n>`.
  3. Export the commit to the cache and `load_scenario` it. On `ScenarioError`, delete the cache folder and raise `ProposeError(str(e))`. The unreferenced commit is left for git gc.
  4. Add the `Load-Version` trailer with an amend-free rewrite (a second `commit-tree` on the same tree).
  5. Only then `set_ref("refs/heads/draft/<n>")` and write `drafts/<scenario>/<n>.json`, as `{"state": "pending", "verify": null, "reject": null}`.
- [ ] **Step 4: Run** `uv run pytest -q` and pyflakes. Expected: pass and clean.
- [ ] **Step 5: Commit:** `git commit -m "Propose scenario changes as drafts that must load before they exist"`.

---

### Task 3: Go live at a safe point

**Files:**
- Create: `src/playlikeme/authoring/live.py`
- Modify: `src/playlikeme/authoring/core.py`
- Test: `tests/test_authoring_live.py`

**Interfaces:**
- Consumes: `Runner.request_swap`, `Runner.pending_swap`, `Runner.subscribe`, `Runner.loaded`, `StepReport.swapped` (plan 1); `ScenarioRepo.advance_main`, `dirty` (Task 1); `Authoring.load`, `pinned`, `Draft` (Task 2).
- Produces, in `playlikeme.authoring.live`:
  - `class Pinned(StoreError)`
  - `@dataclass(frozen=True) class LiveState`:
    - `live: int`: the version the attached runner runs, or `main`'s version when none is attached
    - `going_live: int | None`
    - `pinned: int | None`
- Produces, on `Authoring`:
  - `attach(scenario: str, runner, run_id: str | None = None) -> Callable[[], None]`: subscribes to the runner; the return detaches.
  - `go_live(scenario: str, ref: str) -> LiveState`:
    - `ref` is `"draft/<n>"` or `"v<n>"` (a rollback). A rollback writes a new version with that version's tree and `Reason: rollback to v<n>`.
    - Order of checks:
      1. If pinned to a version other than the target, raise `Pinned("unpin v<p> first")`.
      2. If `repo.dirty()`, raise `DirtyRepo`.
      3. Load the target, then `advance_main`.
    - With no runner attached, the result is applied at once (`going_live=None`).
    - With a runner, call `runner.request_swap(loaded)`. If afterwards `runner.loaded is loaded` (a halted runner switches at once), it is applied; otherwise `going_live=<n>`.
  - `live_state(scenario: str) -> LiveState`
  - `load_live(scenario: str) -> LoadedScenario`: the same as `load(scenario, "live")`.
- Draft states:
  - `going_live` until the listener sees a report with `swapped` and `runner.loaded is` that loaded, then `live`;
  - a draft still `going_live` when another go-live comes becomes `superseded`.

- [ ] **Step 1: Write the failing tests.** Use `ToyBackend` + `Runner` in `Mode.OBSERVE` on `a.load_live("toy")`.
  - `test_go_live_without_runner_is_immediate`: `live_state().live == 2`, the draft is `live`, the working tree yaml equals the draft's.
  - `test_go_live_waits_for_safe_point`: the runner has just fired `start` (an expect is pending). After `go_live`, `going_live == 2` and the draft is `going_live`. Step until `list` is identified: the draft is `live` and `going_live is None`.
  - `test_go_live_on_stopped_runner_applies_at_once`.
  - `test_second_go_live_supersedes_pending`: `go_live(draft/1)`, then `go_live(draft/2)` before a step. Step through. `draft/1` is `superseded`, `draft/2` is `live`, `versions()[-1].draft == 2`, and the trace has exactly one `swapped` entry.
  - `test_pinned_refuses_other_version`: `pin(1)`; `go_live("draft/1")` raises `Pinned`; `unpin`; it then succeeds.
  - `test_go_live_refuses_hand_edits`: write to `scenarios/toy/toy.yaml` → `DirtyRepo` whose `paths == ["toy.yaml"]`; `main` unchanged; `propose` still returns a draft.
  - `test_rollback_is_a_new_version`: v2 live, `go_live("v1")` makes v3 with v1's tree.
- [ ] **Step 2: Run** `uv run pytest tests/test_authoring_live.py -q`. Expected: FAIL.
- [ ] **Step 3: Implement.** The listener runs on the runner's thread and takes the `Authoring` lock. `go_live` calls `request_swap` after releasing that lock.
- [ ] **Step 4: Run** `uv run pytest -q` and pyflakes. Expected: pass and clean.
- [ ] **Step 5: Commit:** `git commit -m "Go live only when the author says so, at the runner's next safe point"`.

---

### Task 4: Frame refs, samples and marks

**Files:**
- Create: `src/playlikeme/store/samples.py`
- Modify: `src/playlikeme/store/workspace.py` (`frame`), `src/playlikeme/authoring/core.py` (`mark`, `reject` marks)
- Test: `tests/test_store_samples.py`

**Interfaces:**
- Consumes: `Workspace`, `Run` (Task 1); `FrameStore` (plan 1); `TemplateStore.inside` (template-name check).
- Produces:
  - `Workspace.frame(ref: str) -> np.ndarray | None`, for the frame-ref grammar above. A malformed ref is a `ValueError`; a well-formed ref whose file is gone returns `None`.
  - In `playlikeme.store.samples`:
    - `class FrameGone(StoreError)`
    - `@dataclass(frozen=True) class Mark`: `frame: str`, `box: tuple[int, int, int, int]` (x, y, w, h, frame pixels), `label: Literal["should_match", "look_alike"]`, `template: str`
    - `@dataclass(frozen=True) class Sample`: `id: str` (`"<frame id>-<i>"`), `frame_file: Path`, `crop_file: Path`, `label: str`, `box: tuple[int, int, int, int]`, `source: Literal["auto", "author", "agent"]`, `added: str`, `origin: str` (the frame ref)
    - `class SampleSet(dir: Path)`:
      - `add(image: np.ndarray, mark: Mark, source: str, added: str) -> Sample`. The frame is stored once by content id (sha1 of the PNG, first 16 hex, as in `FrameStore`). An identical frame, box and label is not added twice; the existing sample is returned.
      - `list() -> list[Sample]`
      - `labels.json` is a list of `{"id", "frame", "crop", "label", "box", "source", "added", "origin"}`, written atomically (tmp + `os.replace`).
  - `Authoring.check_mark(mark: Mark) -> np.ndarray`. It raises `FrameGone`, or `ValueError` for a box with `w <= 0` or `h <= 0`, a box outside the frame, an unknown label or a template name that leaves the folder. The template need not exist yet: 漏認 may name one still to be cut.
  - `Authoring.mark(scenario: str, mark: Mark, source: str = "author") -> Sample`
  - `reject` now stores its marks as samples (source `"author"`).

- [ ] **Step 1: Write the failing tests:**
  - `test_mark_from_run_frame`: put `render("list")` into a run's `FrameStore` and mark the `go0` button box as `should_match` for `go`. One sample; the crop equals that box; `source == "author"`.
  - `test_mark_from_incident_frame`: write a bundle `frames/000003.png` and mark `incident/<bundle>/3`.
  - `test_same_mark_twice_is_one_sample`.
  - `test_mark_on_pruned_frame_writes_nothing`: a `FrameStore` with `max_bytes` for 1 frame and `keep_recent=1`. Put 2 frames and mark the first id. `FrameGone` is raised, and `samples/toy/go/` does not exist.
  - `test_box_outside_frame_refused`, `test_malformed_ref_refused` (`"abc123"` → `ValueError`).
  - `test_reject_marks_become_samples`.
- [ ] **Step 2: Run** `uv run pytest tests/test_store_samples.py -q`. Expected: FAIL.
- [ ] **Step 3: Implement.** Resolve and check the frame before creating any folder.
- [ ] **Step 4: Run** `uv run pytest -q` and pyflakes. Expected: pass and clean.
- [ ] **Step 5: Commit:** `git commit -m "Keep the author's marks as labelled samples, copied out of frames that may be pruned"`.

---

### Task 5: Incident feedback and the handoff queue

**Files:**
- Create: `src/playlikeme/store/feedback.py`, `src/playlikeme/store/handoffs.py`
- Modify: `src/playlikeme/authoring/core.py`
- Test: `tests/test_store_handoffs.py`

**Interfaces:**
- Consumes: `Mark`, `check_mark`, `SampleSet` (Task 4); `propose` (Task 2).
- Produces:
  - `class UnknownIncident(StoreError)`.
  - In `playlikeme.store.feedback`:
    - `add_feedback(bundle: Path, note: str, marks: list[Mark], by: str, added: str) -> None`: appends to `feedback.json` (`{"items": [{"note", "marks", "by", "added"}]}`), written atomically.
    - `read_feedback(bundle: Path) -> list[dict]`
  - In `playlikeme.store.handoffs`:
    - `@dataclass(frozen=True) class Handoff`: `id: int`, `incident: str`, `note: str`, `marks: list[Mark]`, `state: Literal["new", "seen", "answered"]`, `added: str`, `reply: str | None`, `draft: str | None`
    - `class HandoffQueue(path: Path)`, with:
      - `add(incident: str, note: str, marks: list[Mark], added: str) -> int`
      - `items() -> list[Handoff]` (newest first)
      - `mark_seen(ids: list[int]) -> None`
      - `answer(id: int, text: str | None, draft: str | None) -> None`
    - The file holds append-only op lines (`{"op": "add" | "seen" | "answer", ...}`) folded on read. A partial last line is skipped, as `RunLog.read` does.
  - On `Authoring`:
    - `handoff(incident: str, note: str, marks: list[Mark]) -> int`. It checks that `incidents/<incident>/incident.json` exists and runs `check_mark` on every mark before writing anything. It then writes the samples (source `"author"`), the feedback (`by="author"`) and the queue item.
    - `handoffs(mark_seen: bool = True) -> list[Handoff]`
    - `reply_handoff(id: int, text: str) -> None`
    - `propose(..., incident=...)` now answers the newest unanswered handoff for that incident, with `draft="draft/<n>"`.

- [ ] **Step 1: Write the failing tests:**
  - `test_handoff_lifecycle`: `handoff` gives `new`; `handoffs()` gives `new` once, then `seen`; `reply_handoff` gives `answered` with the reply.
  - `test_propose_answers_the_handoff`: the state is `answered` with `draft == "draft/1"`.
  - `test_handoff_with_gone_frame_writes_nothing`: one good mark and one pruned. `FrameGone` is raised; there is no `feedback.json`, no queue file and no sample.
  - `test_unknown_incident_refused`.
  - `test_queue_survives_partial_line`: append half a line; `items()` still returns the earlier items.
  - `test_feedback_keeps_marks_as_boxes`: `feedback.json` marks carry `frame` and `box`; the bundle's frame PNGs are byte-identical before and after.
- [ ] **Step 2: Run** `uv run pytest tests/test_store_handoffs.py -q`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `uv run pytest -q` and pyflakes. Expected: pass and clean.
- [ ] **Step 5: Commit:** `git commit -m "Hand incidents to the agent with the author's note and marks, and track the answer"`.

---

### Task 6: Read side

**Files:**
- Create: `src/playlikeme/authoring/views.py`
- Modify: `src/playlikeme/engine/runlog.py` (`append` gains `values` and `version`), `src/playlikeme/engine/runner.py` (`_log` passes them), `src/playlikeme/authoring/core.py`
- Test: `tests/test_authoring_views.py`, plus one case in `tests/test_run_log.py`

**Interfaces:**
- Consumes: `RunLog.read`, `EventRecord` JSON (plan 1); everything above.
- Produces:
  - `RunLog.append(report, t_ms: int, frame_id: str | None, values: dict | None = None, version: str | None = None)`: the line gains `"values"` and `"version"` (both `null` when not given). `Runner._log` passes `self.values.snapshot()` and `self.loaded.version`. No decision changes.
  - In `playlikeme.authoring.views` (all frozen dataclasses):
    - `RunSummary`: `time_ms: int`, `stops: int`, `dwell_ms: dict[str, int]`, computed over one run log. The spec's "today's summary" is the attached run's; scoping by day is the daemon's (plan 3).
    - `ScenarioStatus`: `id`, `live: LiveState`, `run: str | None`, `run_status: str | None`, `state: str | None`, `last_decisions: list[dict]`, `summary: RunSummary | None`.
    - `StepView`:
      - `run`, `seq`, `state`
      - `version: int | None`: the `Load-Version` mapped to `v<n>`
      - `rules: list[dict]`: the logged decision dicts, in logged (priority) order
      - `fired: list[str]`, `values: dict | None`, `frame: str | None` (a frame ref)
    - `IncidentView`:
      - `id`, `kind`, `reason`, `state`, `expected`
      - `frames: list[str]` (incident frame refs), `frames_after: list[str]`
      - `evidence: list[dict]`, `trace: list[dict]`
      - `scenario_version: str`, `version: int | None`, `nodes: dict[str, str]`
      - `feedback: list[dict]`
    - `ScenarioView`:
      - `id`, `ref`, `yaml: str`
      - `graph: dict`: `Scenario.model_dump(by_alias=True, exclude_defaults=True)`
      - `edges: list[tuple[str, str, str]]`: (state, event id, expected state)
    - `SampleView`: `sample: Sample`, `score: float | None`, the best score of the live template's variants (`core.match.best_match`) in the box padded by 8 px. It is `None` when the template is missing.
    - `PendingItem`: `scenario`, `draft: Draft`
  - On `Authoring`:
    - `status() -> list[ScenarioStatus]`
    - `step(run: str, seq: int) -> StepView | None`
    - `incident(id: str) -> IncidentView` (`UnknownIncident` when absent)
    - `scenario(id: str, ref: str = "live") -> ScenarioView`
    - `samples(scenario: str, template: str) -> list[SampleView]`
    - `pending() -> list[PendingItem]`: drafts in `pending` or `going_live`, newest first
- `frames_after`: frame refs from the attached runs' logs. The log must have a `pause` line at the bundle's seq with the bundle's kind; take up to 5 following lines that carry a frame. When nothing matches, the list is empty.

- [ ] **Step 1: Write the failing tests:**
  - `test_run_log_carries_values_and_version`: in `test_run_log.py`.
  - `test_step_view_has_rules_in_order_and_blocker`: toy run to `list` through `Workspace.new_run`. `rules[0]["event_id"] == "pick_row_0"`, its blocker is 1, `fired == ["pick_row_1"]`, `version == 1`, and `values` is a dict.
  - `test_step_on_unknown_seq_is_none`.
  - `test_status_reports_going_live_and_summary`: dwell over `menu`/`list` > 0; `stops == 0`.
  - `test_incident_view_maps_version_and_feedback`: force a pause with `ToyBackend(dead={"start"})` and `incidents_dir=workspace.incidents_dir`. `version == 1`, frames resolve through `Workspace.frame`, and feedback added through `handoff` shows.
  - `test_scenario_view_edges`: contains `("menu", "start", "list")`.
  - `test_samples_view_scores`: a `should_match` go-button sample scores ≥ 0.9.
  - `test_pending_lists_drafts_not_rejected`.
- [ ] **Step 2: Run** `uv run pytest tests/test_authoring_views.py tests/test_run_log.py -q`. Expected: FAIL.
- [ ] **Step 3: Implement.** The views read files only; none of them writes, except `handoffs(mark_seen=True)` (Task 5).
- [ ] **Step 4: Run** `uv run pytest -q` (the corpus unchanged) and pyflakes. Expected: pass and clean.
- [ ] **Step 5: Commit:** `git commit -m "Read status, steps, incidents, scenarios and samples for the panel and the agent"`.

---

### Task 7: Verify a draft

**Files:**
- Create: `src/playlikeme/authoring/verify.py`
- Modify: `src/playlikeme/authoring/core.py`
- Test: `tests/test_authoring_verify.py`

**Interfaces:**
- Consumes: `Authoring.load`, `pinned`, `versions` (Tasks 1–3); `SampleSet` (Task 4); `Workspace.frame`, `runs`, `RunLog.read` (Tasks 1, 6); `EventProcessor.run_node`, `Runner`, `ReplayBackend`, `Mode.OBSERVE`.
- Produces, in `playlikeme.authoring.verify` (frozen dataclasses):
  - `SampleCheck`: `template`, `sample: str`, `label`, `where: str`, `score: float | None`, `bar: float`, `margin: float | None`, `passed: bool`.
    - `where` is a location like `states.list.events.pick_row_0.conditions[2]`, using event ids, not indexes.
    - `margin` is the node's look-alike margin (`Result.value["margin"]`).
    - `passed`:
      - for `should_match`: the node's verdict is `TRUE`;
      - for `look_alike`: it is not `TRUE`.
  - `FrameCheck`: `frame: str` (a ref), `live: tuple[str | None, list[str]]`, `draft: tuple[str | None, list[str]]` (state, fired).
  - `ThresholdChange`: `where: str`, `template: str | None`, `field: str` (`threshold` | `min_margin` | `absent_below`), `before: float | None`, `after: float | None`.
  - `VerifyResult`, with fields:
    - `draft: str`, `since: int`
    - `samples_checked: int`, `samples_passed: int`
    - `missed: list[SampleCheck]`, `look_alike_hits: list[SampleCheck]`
    - `min_margin: dict[str, float]`: per template, over passing `should_match` checks
    - `frames_checked: int`, `frames_identified: int`, `changed: list[FrameCheck]`
    - `thresholds: list[ThresholdChange]`
    - `skipped: list[str]`: refs with a `source`, which cannot be run alone
    - `proven: bool`, `why_not: str`
  - `def to_json(r: VerifyResult) -> dict`
  - `Authoring.verify(scenario: str, ref: str, since: int | None = None, max_frames: int = 200) -> VerifyResult`. `since` defaults to the pinned version, else v1. The result is stored as `verify` in `drafts/<scenario>/<n>.json`.
- Algorithm (the signatures leave these open):
  - **Samples.** For every `core.match` ref in the draft (child refs included; they are in `loaded.params`) whose `template` has samples, check each sample:
    1. Copy its params with `region` set to the sample box padded by 8 px and clipped to the frame, and `near_last=None`.
    2. Register them under a temporary `NodeRef` in `loaded.params` and run them once through a fresh `EventProcessor.run_node`.
    3. Remove the temporary entry.

    A sample whose template no `core.match` ref uses is not counted.
  - **Recorded frames.** Use the newest `max_frames` of:
    - this scenario's incident frames (bundle names start with `"<scenario>-"`);
    - frames still present that are named in its runs' logs.

    Run each frame through the live version and through the draft separately: a fresh `Runner(loaded, ReplayBackend([img], FakeClock()), clock, mode=Mode.OBSERVE)` for one `step()`. `changed` holds the frames whose (state, fired) differ.
  - **Thresholds.** Walk the refs of `since` and of the draft by `where`. Compare the validated params (`loaded.params_for`, so a removed explicit value that falls back to a default counts as a change), and list every field that differs.
  - **Proven.** `proven = samples_checked > 0 and not missed and not look_alike_hits`. `why_not` is `"no samples for the templates this draft uses"`, `"<n> should-match samples missed"` or `"<n> look-alikes matched"`, joined with `"; "`.

- [ ] **Step 1: Write the failing tests** (samples made with `Authoring.mark` on toy renders):

```python
def test_verify_passes_good_draft(tmp_path):
    # should_match: go0 box on render("list"); look_alike for go: the ok-button box on render("result")
    r = a.verify("toy", a.propose("toy", {"toy.yaml": yaml_with(go_threshold=0.85)}, "r", AGENT))
    assert r.proven and r.samples_checked == 2 * 3 and not r.look_alike_hits   # three pick rows use "go"
    assert [(t.field, t.before, t.after) for t in r.thresholds][:1] == [("threshold", 0.9, 0.85)]

def test_lowered_threshold_hits_look_alike(tmp_path):   # threshold 0.0, min_margin 0.0 -> look_alike_hits non-empty, not proven
def test_swapped_template_misses(tmp_path):              # templates/go.png replaced by the start crop -> missed non-empty
def test_verify_without_samples_is_not_proven(tmp_path):
    r = a.verify("toy", draft)
    assert not r.proven and "no samples" in r.why_not and r.frames_checked > 0
def test_threshold_change_is_cumulative_since_pin(tmp_path):  # v2 at 0.85 live, pin(1), draft at 0.8: before 0.9, after 0.8
def test_changed_frames_reported(tmp_path):              # draft disables pick_row_1: the list frame's fired differs
def test_verify_result_is_stored_on_draft(tmp_path):     # a.draft(...).verify["proven"] equals r.proven
```
- [ ] **Step 2: Run** `uv run pytest tests/test_authoring_verify.py -q`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `uv run pytest -q` and pyflakes. Expected: pass and clean; the corpus unchanged.
- [ ] **Step 5: Commit:** `git commit -m "Verify a draft on the author's samples and recorded frames before it can go live"`.

---

## Spec rulings made in this plan

- **Patch format:** a file map (`path → bytes | str | None`), not a diff. It covers a whole YAML and new template variants.
- **Samples are per scenario:** `samples/<scenario>/<template>/`, because template names collide across scenarios. `samples()` therefore takes the scenario.
- **Drafts and go-live take `(scenario, ref)`:** draft numbers are per scenario repo. `go_live("v<n>")` is a rollback, written as a new version.
- **Pin** only records the pin and blocks going live on any other version. It does not switch by itself.
- **The live version is `main`'s head,** loaded from an export, never from the working tree. Hand edits must go through `propose` (or be undone) before `go_live` will run.
- **"Today's summary"** is computed per attached run. Day scoping belongs to the daemon.
- **`source: auto`** is accepted in `labels.json`, but nothing in this plan writes it. The near-miss crops are named by node, not template.

## After this plan

- Ask before pushing; the branch PR covers plans 1–2 or follows plan 1's PR, as the user chooses.
- Write plan 3 (daemon and MCP server) against the merged code. It wraps `Authoring` one to one and adds `Workspace.new_run` to `playlikeme serve`.
