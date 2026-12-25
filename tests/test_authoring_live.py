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
from playlikeme.clock import FakeClock
from playlikeme.engine.runner import Mode, Runner
from playlikeme.store.git import DirtyRepo, StoreError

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
    d1 = propose(a, 0.85)
    runner.step()
    a.go_live("toy", d1)
    d2 = propose(a, 0.8)
    st = a.go_live("toy", d2)
    assert st.going_live == 3
    assert a.draft("toy", d1).state == "superseded"
    reports = [runner.step() for _ in range(3)]
    assert sum(r.swapped for r in reports) == 1 and len(swaps(runner)) == 1
    assert a.draft("toy", d1).state == "superseded" and a.draft("toy", d2).state == "live"
    assert a.versions("toy")[-1].draft == 2
    assert a.live_state("toy").live == 3 and toy_yaml(tmp_path) == yaml_with(0.8)


def test_go_live_while_pinned_moves_pin(tmp_path):
    a = Authoring(toy_workspace(tmp_path), FakeClock())
    ref = propose(a)
    a.pin("toy", 1)
    try:
        a.go_live("toy", ref)
        refused = None
    except StoreError as e:
        refused = str(e)
    assert refused is None
    assert a.pinned("toy") == a.live_state("toy").live == 2
    assert a.live_state("toy").pinned == 2 and a.draft("toy", ref).state == "live"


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


def test_a_rollback_names_the_version_it_repeats(tmp_path):
    """The history only grows (a rollback is a new commit), but the new version says which one it
    repeats, so a reader can show that version live; a rollback of a rollback names the first."""
    a = Authoring(toy_workspace(tmp_path), FakeClock())
    a.go_live("toy", propose(a))
    a.go_live("toy", "v1")
    a.go_live("toy", "v2")
    a.go_live("toy", "v3")
    vs = a.versions("toy")
    assert [v.same_as for v in vs] == [None, None, 1, 2, 1]


def test_a_rollback_to_the_version_live_now_is_refused(tmp_path):
    a = Authoring(toy_workspace(tmp_path), FakeClock())
    a.go_live("toy", propose(a))
    a.go_live("toy", "v1")
    with pytest.raises(StoreError, match="v1 is already live"):
        a.go_live("toy", "v1")
    assert len(a.versions("toy")) == 3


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
    d1 = propose(a, 0.85)
    a.go_live("toy", d1)
    d2 = propose(a, 0.8)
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


# -- final review fixes -------------------------------------------------------

def _step_in_thread(runner):
    import threading
    done = threading.Event()

    def work():
        runner.step()
        done.set()
    threading.Thread(target=work, daemon=True).start()
    return done


def test_step_does_not_wait_for_the_authoring_lock(tmp_path):
    import threading
    a, runner = setup(tmp_path)
    a.attach("toy", runner)
    held, release = threading.Event(), threading.Event()

    def hold():
        with a._lock:
            held.set()
            release.wait(10)
    holder = threading.Thread(target=hold, daemon=True)
    holder.start()
    assert held.wait(5)
    try:
        assert _step_in_thread(runner).wait(5), "a step waited for the authoring lock"
    finally:
        release.set()
        holder.join(5)


def test_verify_replays_outside_the_lock(tmp_path, monkeypatch):
    import threading
    from playlikeme.authoring import core
    a = Authoring(toy_workspace(tmp_path), FakeClock())
    ref = propose(a)
    real, got = core.run_verify, []

    def replay(*args, **kw):
        t = threading.Thread(target=lambda: got.append(a._lock.acquire(timeout=5) and (a._lock.release() or True)))
        t.start()
        t.join(10)
        return real(*args, **kw)
    monkeypatch.setattr(core, "run_verify", replay)
    a.verify("toy", ref)
    assert got == [True]
    assert a.draft("toy", ref).verify is not None


def test_failed_tree_update_leaves_nothing_live(tmp_path, monkeypatch):
    from playlikeme.store.git import Git, StoreError
    a = Authoring(toy_workspace(tmp_path), FakeClock())
    ref = propose(a)
    before = toy_yaml(tmp_path)
    real, failed = Git.run, []

    def run(self, repo, *args, **kw):
        if not failed and (args[0] == "reset" or (args[0] == "read-tree" and "-u" in args)):
            failed.append(args)
            raise StoreError(f"git {args[0]} failed: error: unable to unlink old 'toy.yaml'")
        return real(self, repo, *args, **kw)
    monkeypatch.setattr(Git, "run", run)
    with pytest.raises(StoreError) as e:
        a.go_live("toy", ref)
    assert len(a.versions("toy")) == 1 and a.live_state("toy").live == 1
    msg = str(e.value).lower()
    assert "git" not in msg and "reset" not in msg and "commit" not in msg
    assert a.draft("toy", ref).state == "pending"
    assert a._repo("toy").dirty() == [] and toy_yaml(tmp_path) == before
    assert a.go_live("toy", ref).live == 2 and toy_yaml(tmp_path) == yaml_with(0.85)


def test_older_live_draft_reads_superseded(tmp_path):
    a = Authoring(toy_workspace(tmp_path), FakeClock())
    d1 = propose(a, 0.85)
    a.go_live("toy", d1)
    d2 = propose(a, 0.8)
    a.go_live("toy", d2)
    assert (a.draft("toy", d1).state, a.draft("toy", d2).state) == ("superseded", "live")


def test_rollback_supersedes_live_drafts(tmp_path):
    a = Authoring(toy_workspace(tmp_path), FakeClock())
    d1 = propose(a, 0.85)
    a.go_live("toy", d1)
    d2 = propose(a, 0.8)
    a.go_live("toy", d2)
    a.go_live("toy", "v1")
    assert (a.draft("toy", d1).state, a.draft("toy", d2).state) == ("superseded", "superseded")


def test_attaching_another_runner_settles_a_pending_go_live(tmp_path):
    clock = FakeClock()
    a, runner = setup(tmp_path)
    a.attach("toy", runner)
    ref = propose(a)
    runner.step()
    assert a.go_live("toy", ref).going_live == 2
    other = Runner(a.load_live("toy"), ToyBackend(clock, start="menu"), clock, mode=Mode.OBSERVE, seed=1)
    a.attach("toy", other)
    assert a.draft("toy", ref).state == "live"
    st = a.live_state("toy")
    assert (st.live, st.going_live) == (2, None)
    assert a.go_live("toy", propose(a, 0.8)).going_live == 3


def test_go_live_on_a_going_live_draft_says_going_live(tmp_path):
    from playlikeme.store.git import StoreError
    a, runner = setup(tmp_path)
    a.attach("toy", runner)
    ref = propose(a)
    runner.step()
    a.go_live("toy", ref)
    with pytest.raises(StoreError, match=f"^{ref} is going live$"):
        a.go_live("toy", ref)


def test_rejected_draft_cannot_go_live(tmp_path):
    from playlikeme.store.git import StoreError
    a = Authoring(toy_workspace(tmp_path), FakeClock())
    ref = propose(a)
    a.reject("toy", ref, "no")
    with pytest.raises(StoreError, match="rejected"):
        a.go_live("toy", ref)
    assert len(a.versions("toy")) == 1 and a.draft("toy", ref).state == "rejected"


def test_verify_keeps_stored_state(tmp_path):
    import json
    a = Authoring(toy_workspace(tmp_path), FakeClock())
    d1 = propose(a, 0.85)
    a.go_live("toy", d1)
    d2 = propose(a, 0.8)
    a.go_live("toy", d2)
    assert a.draft("toy", d1).state == "superseded"
    a.verify("toy", d1)
    meta = json.loads(a._draft_file("toy", 1).read_text(encoding="utf-8"))
    assert meta["state"] == "live" and meta["verify"] is not None


def test_go_live_while_pinned_with_runner_moves_pin_at_safe_point(tmp_path):
    a, runner = setup(tmp_path)
    a.attach("toy", runner)
    ref = propose(a)
    runner.step()
    a.pin("toy", 1)
    st = a.go_live("toy", ref)
    assert (st.live, st.going_live, a.pinned("toy")) == (1, 2, 2)
    assert runner.step().swapped
    assert a.pinned("toy") == a.live_state("toy").live == 2
