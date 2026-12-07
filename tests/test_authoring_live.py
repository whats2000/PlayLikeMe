# PlayLikeMe - authoring go-live tests
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import pytest
import yaml

from fixtures.toy import ToyBackend, toy_doc
from fixtures.workspace import toy_workspace
from playlikeme.authoring import Authoring
from playlikeme.authoring.drafts import Author
from playlikeme.authoring.live import Pinned
from playlikeme.clock import FakeClock
from playlikeme.engine.runner import Mode, Runner
from playlikeme.store.git import DirtyRepo

AGENT = Author("agent", "Claude")


def yaml_with(threshold: float) -> str:
    doc = toy_doc()
    for ev in doc["states"]["list"]["events"]:
        ev["conditions"][2]["params"]["threshold"] = threshold
    return yaml.safe_dump(doc, sort_keys=False)


def setup(tmp_path, start="menu"):
    clock = FakeClock()
    a = Authoring(toy_workspace(tmp_path), clock)
    runner = Runner(a.load_live("toy"), ToyBackend(clock, start=start), clock, mode=Mode.OBSERVE, seed=1)
    return a, runner


def propose(a, threshold=0.85):
    return a.propose("toy", {"toy.yaml": yaml_with(threshold)}, "tune", AGENT)


def swaps(runner):
    return [e for e in runner.trace.entries() if e.kind == "swapped"]


def toy_yaml(tmp_path) -> str:
    return (tmp_path / "ws" / "scenarios" / "toy" / "toy.yaml").read_text(encoding="utf-8")


def test_go_live_without_runner_is_immediate(tmp_path):
    a = Authoring(toy_workspace(tmp_path), FakeClock())
    ref = propose(a)
    st = a.go_live("toy", ref)
    assert (st.live, st.going_live, st.pinned) == (2, None, None)
    assert a.live_state("toy") == st
    assert a.draft("toy", ref).state == "live"
    assert toy_yaml(tmp_path) == yaml_with(0.85)
    assert a.versions("toy")[-1].draft == 1


def test_go_live_waits_for_safe_point(tmp_path):
    a, runner = setup(tmp_path)
    a.attach("toy", runner)
    ref = propose(a)
    runner.step()  # start fired, `list` expected
    st = a.go_live("toy", ref)
    assert st.going_live == 2 and st.live == 1
    assert a.draft("toy", ref).state == "going_live" and runner.pending_swap
    assert runner.step().swapped
    st = a.live_state("toy")
    assert (st.live, st.going_live) == (2, None)
    assert a.draft("toy", ref).state == "live"


def test_go_live_on_stopped_runner_applies_at_once(tmp_path):
    a, runner = setup(tmp_path)
    a.attach("toy", runner)
    ref = propose(a)
    runner.step()
    runner.stop("done")
    st = a.go_live("toy", ref)
    assert (st.live, st.going_live) == (2, None)
    assert a.draft("toy", ref).state == "live" and not runner.pending_swap


def test_second_go_live_supersedes_pending(tmp_path):
    a, runner = setup(tmp_path)
    a.attach("toy", runner)
    d1, d2 = propose(a, 0.85), propose(a, 0.8)
    runner.step()
    a.go_live("toy", d1)
    st = a.go_live("toy", d2)
    assert st.going_live == 3
    assert a.draft("toy", d1).state == "superseded"
    reports = [runner.step() for _ in range(3)]
    assert sum(r.swapped for r in reports) == 1 and len(swaps(runner)) == 1
    assert a.draft("toy", d1).state == "superseded" and a.draft("toy", d2).state == "live"
    assert a.versions("toy")[-1].draft == 2
    assert a.live_state("toy").live == 3 and toy_yaml(tmp_path) == yaml_with(0.8)


def test_pinned_refuses_other_version(tmp_path):
    a = Authoring(toy_workspace(tmp_path), FakeClock())
    ref = propose(a)
    a.pin("toy", 1)
    with pytest.raises(Pinned, match="unpin v1 first"):
        a.go_live("toy", ref)
    assert len(a.versions("toy")) == 1 and a.draft("toy", ref).state == "pending"
    a.unpin("toy")
    assert a.go_live("toy", ref).live == 2


def test_go_live_refuses_hand_edits(tmp_path):
    a = Authoring(toy_workspace(tmp_path), FakeClock())
    ref = propose(a)
    head = a._repo("toy").head()
    (tmp_path / "ws" / "scenarios" / "toy" / "toy.yaml").write_text("# hand edit\n", encoding="utf-8")
    with pytest.raises(DirtyRepo) as e:
        a.go_live("toy", ref)
    assert e.value.paths == ["toy.yaml"]
    assert a._repo("toy").head() == head and a.draft("toy", ref).state == "pending"
    assert a.propose("toy", {"toy.yaml": yaml_with(0.7)}, "again", AGENT) == "draft/2"


def test_rollback_is_a_new_version(tmp_path):
    a = Authoring(toy_workspace(tmp_path), FakeClock())
    original = toy_yaml(tmp_path)
    a.go_live("toy", propose(a))
    st = a.go_live("toy", "v1")
    vs = a.versions("toy")
    assert st.live == 3 and len(vs) == 3
    repo = a._repo("toy")
    assert repo.tree(vs[2].commit) == repo.tree(vs[0].commit)
    assert vs[2].reason == "rollback to v1" and vs[2].draft is None
    assert toy_yaml(tmp_path) == original


def test_detach_with_pending_swap_marks_draft_live(tmp_path):
    a, runner = setup(tmp_path)
    detach = a.attach("toy", runner)
    ref = propose(a)
    runner.step()
    assert a.go_live("toy", ref).going_live == 2
    detach()
    assert a.draft("toy", ref).state == "live"
    st = a.live_state("toy")
    assert (st.live, st.going_live) == (2, None)


def test_restart_reconciles_going_live_drafts(tmp_path):
    a = Authoring(toy_workspace(tmp_path), FakeClock())
    d1, d2 = propose(a, 0.85), propose(a, 0.8)
    a.go_live("toy", d1)
    a.go_live("toy", d2)
    a._set_draft_state("toy", 1, "going_live")  # as left by a process that died mid-swap
    a._set_draft_state("toy", 2, "going_live")
    b = Authoring(tmp_path / "ws", FakeClock())
    assert b.draft("toy", d1).state == "superseded"
    assert b.draft("toy", d2).state == "live"


def test_runner_on_a_rollback_version_is_live_at_that_version(tmp_path):
    clock = FakeClock()
    a = Authoring(toy_workspace(tmp_path), clock)
    a.go_live("toy", propose(a))
    a.go_live("toy", "v1")
    runner = Runner(a.load_live("toy"), ToyBackend(clock, start="menu"), clock, mode=Mode.OBSERVE, seed=1)
    a.attach("toy", runner)
    assert a.live_state("toy").live == 3


def test_going_live_twice_with_the_same_draft_is_refused(tmp_path):
    from playlikeme.store.git import StoreError
    a = Authoring(toy_workspace(tmp_path), FakeClock())
    ref = propose(a)
    a.go_live("toy", ref)
    with pytest.raises(StoreError, match="already live"):
        a.go_live("toy", ref)
    assert len(a.versions("toy")) == 2
