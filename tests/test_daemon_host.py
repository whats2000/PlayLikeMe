# PlayLikeMe - daemon
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""The bus and the runner host: runs step on worker threads, clients never block them."""
import gc
import logging
import threading
import time
import weakref

import pytest
from fixtures.runs import read_run

from fixtures.toy import render, write_toy_scenario
from fixtures.toy_frames import frames  # noqa: F401  (other tests import it from here)
from fixtures.workspace import toy_workspace
from playlikeme.authoring.core import Authoring
from playlikeme.backends.base import BackendError
from playlikeme.backends.replay import ReplayBackend
from playlikeme.clock import FakeClock
from playlikeme.daemon.bus import Bus
from playlikeme.daemon.host import RunnerHost
from playlikeme.i18n import LANGS, t
from playlikeme.store.git import StoreError

WAIT_S = 10  # generous: a timeout here is a failure, never a pacing device


def endless_backend(target):
    """A backend that never runs out of frames: a run on it ends only when stopped."""
    return ReplayBackend([render("menu")], FakeClock())


def make(tmp_path, backend_factory=endless_backend, extra=()):
    root = toy_workspace(tmp_path)
    for sid in extra:
        write_toy_scenario(root / "scenarios" / sid)
    auth = Authoring(root, FakeClock())
    bus = Bus()
    host = RunnerHost(auth, bus, FakeClock, backend_factory)
    return auth, bus, host


def wait_for(sub, pred, timeout=WAIT_S):
    """Read `sub` until an item matches; every item read is returned with it."""
    seen, deadline = [], time.monotonic() + timeout
    while (left := deadline - time.monotonic()) > 0:
        item = sub.get(timeout=left)
        if item is None:
            continue
        seen.append(item)
        if pred(item):
            return item, seen
    raise AssertionError(f"no matching item within {timeout}s; saw {seen[-5:]}")


def ended(run):
    return lambda it: it["type"] == "run" and it["run"] == run and it["status"] in ("stopped", "error")


def test_replay_run_writes_a_readable_run(tmp_path):
    auth, bus, host = make(tmp_path)
    sub = bus.subscribe()
    rid = host.replay("toy", frames(tmp_path, 5))
    end, _ = wait_for(sub, ended(rid))
    assert end["status"] == "stopped" and end["scenario"] == "toy"
    st = next(s for s in auth.status() if s.id == "toy")
    assert st.run == rid
    assert auth.step(rid, 0) is not None
    assert auth.step(rid, 4) is not None
    host.shutdown()


def test_bus_receives_steps_in_order(tmp_path):
    _, bus, host = make(tmp_path)
    sub = bus.subscribe()
    rid = host.replay("toy", frames(tmp_path, 12))
    _, seen = wait_for(sub, ended(rid))
    seqs = [it["seq"] for it in seen if it["type"] == "step" and it["run"] == rid]
    assert len(seqs) == 12
    assert all(a < b for a, b in zip(seqs, seqs[1:]))
    step = next(it for it in seen if it["type"] == "step")
    assert set(step) == {"type", "scenario", "run", "seq", "t_ms", "state", "status", "fired", "swapped",
                         "refused", "pause", "acts", "would", "frame"}
    assert step["scenario"] == "toy" and step["state"] == "menu" and step["swapped"] is False
    host.shutdown()


def test_step_items_carry_the_logged_time_and_frame(tmp_path):
    """A live client grows its timeline from the bus: each step item carries the time and
    the frame ref of the run-log line for that seq."""
    auth, bus, host = make(tmp_path)
    sub = bus.subscribe()
    rid = host.replay("toy", frames(tmp_path, 6))
    _, seen = wait_for(sub, ended(rid))
    items = {it["seq"]: it for it in seen if it["type"] == "step" and it["run"] == rid}
    lines = read_run(auth.ws.runs_dir / rid)
    by_seq = {}
    for ln in lines:
        by_seq.setdefault(ln["seq"], ln)
    assert items and set(items) <= set(by_seq)
    for seq, it in items.items():
        ln = by_seq[seq]
        assert it["t_ms"] == ln["t_ms"]
        assert it["frame"] == (f"run/{rid}/{ln['frame']}" if ln["frame"] else None)
        assert (it["acts"], it["would"]) == (ln["acts"], ln["would"])
        assert it["refused"] == ln["refused"]
        assert (it["pause"] or {}).get("reason") == (ln["pause"] or {}).get("reason")
    assert any(it["would"] for it in items.values())      # a replay only suggests
    assert any(it["frame"] for it in items.values())
    assert len({it["t_ms"] for it in items.values()}) == len(items)
    host.shutdown()


def test_slow_subscriber_never_blocks_step(tmp_path):
    _, bus, host = make(tmp_path)
    stuck = bus.subscribe(maxsize=4)  # never read until the run is over
    watcher = bus.subscribe()
    d = frames(tmp_path, 50)
    t0 = time.monotonic()
    rid = host.replay("toy", d)
    wait_for(watcher, ended(rid), timeout=5)
    assert time.monotonic() - t0 < 5
    first = stuck.get(timeout=0)
    assert first["type"] == "gap" and first["dropped"] >= 46
    rest = [stuck.get(timeout=0) for _ in range(4)]
    assert rest[-1]["type"] == "run" and rest[-1]["status"] == "stopped"
    assert stuck.get(timeout=0) is None
    host.shutdown()


class FailingBackend(ReplayBackend):
    """Raises on its third capture, once `release` is set."""
    def __init__(self, release):
        super().__init__([render("menu")], FakeClock())
        self.release, self.calls = release, 0

    def capture(self):
        self.calls += 1
        if self.calls == 3:
            self.release.wait(WAIT_S)
            raise RuntimeError("capture broke on frame 3\nsecond line is dropped")
        return super().capture()


def test_runner_exception_is_isolated(tmp_path):
    release = threading.Event()
    auth, bus, host = make(tmp_path, lambda target: FailingBackend(release), extra=("other",))
    sub = bus.subscribe()
    bad = host.start("toy", "tab", mode="observe")
    good = host.replay("other", frames(tmp_path, 20))
    # The failing run raises only once the replay is stepping beside it.
    wait_for(sub, lambda it: it["type"] == "step" and it["run"] == good)
    release.set()
    err, _ = wait_for(sub, ended(bad))
    assert err["status"] == "error" and err["reason"] == "capture broke on frame 3"
    done, _ = wait_for(sub, ended(good))
    assert done["status"] == "stopped"
    runs = {r["run"]: r for r in host.runs()}
    assert runs[bad]["status"] == "error" and runs[bad]["scenario"] == "toy"
    assert runs[good]["status"] == "stopped" and runs[good]["scenario"] == "other"
    assert auth.step(good, 19) is not None
    # The host still takes work after a crash, on the same scenario.
    again = host.replay("toy", frames(tmp_path, 3, name="again"))
    assert wait_for(sub, ended(again))[0]["status"] == "stopped"
    host.shutdown()


def test_second_start_same_scenario_refused(tmp_path):
    _, bus, host = make(tmp_path)
    sub = bus.subscribe()
    rid = host.start("toy", "tab", mode="observe")
    with pytest.raises(StoreError, match="^toy is already running$"):
        host.start("toy", "tab", mode="observe")
    with pytest.raises(StoreError, match="^toy is already running$"):
        host.replay("toy", frames(tmp_path, 3))
    host.stop(rid)
    assert wait_for(sub, ended(rid))[0]["status"] == "stopped"
    rid2 = host.start("toy", "tab", mode="observe")  # free again once stopped
    assert rid2 != rid
    host.shutdown()


def test_hold_and_resume_publish_run_events(tmp_path):
    _, bus, host = make(tmp_path)
    sub = bus.subscribe()
    rid = host.start("toy", "tab", mode="observe")
    wait_for(sub, lambda it: it["type"] == "step" and it["run"] == rid)
    host.hold(rid)
    wait_for(sub, lambda it: it["type"] == "run" and it["run"] == rid and it["status"] == "held")
    assert next(r for r in host.runs() if r["run"] == rid)["status"] == "held"
    host.resume(rid)
    wait_for(sub, lambda it: it["type"] == "run" and it["run"] == rid and it["status"] == "running")
    host.stop(rid)
    wait_for(sub, ended(rid))
    with pytest.raises(StoreError):
        host.hold("toy-9999")
    host.shutdown()


def test_shutdown_stops_all_runs(tmp_path):
    _, bus, host = make(tmp_path, extra=("other",))
    sub = bus.subscribe()
    a = host.start("toy", "tab", mode="observe")
    b = host.start("other", "tab", mode="observe")
    host.hold(b)  # a held run, waiting to be resumed, stops too
    wait_for(sub, lambda it: it["type"] == "step" and it["run"] == a)
    host.shutdown(timeout_s=WAIT_S)
    assert {r["run"]: r["status"] for r in host.runs()} == {a: "stopped", b: "stopped"}
    assert not [t for t in threading.enumerate() if t.name.startswith("playlikeme-run-")]


# -- fix round 1 ----------------------------------------------------------------

class StallingBackend(ReplayBackend):
    """Its third capture fails with a BackendError, once: the engine pauses.
    Every frame is new (a one-frame replay repeats its seq), so a resumed run shows."""
    def __init__(self):
        super().__init__([render("menu")] * 1000, FakeClock())
        self.calls = 0

    def capture(self):
        self.calls += 1
        if self.calls == 3:
            raise BackendError("the tab went away")
        return super().capture()


def test_engine_pause_is_paused_and_resumable(tmp_path):
    _, bus, host = make(tmp_path, lambda target: StallingBackend())
    sub = bus.subscribe()
    rid = host.start("toy", "tab", mode="observe")
    paused, _ = wait_for(sub, lambda it: it["type"] == "run" and it["run"] == rid
                         and it["status"] != "running")
    assert paused["status"] == "paused" and "the tab went away" in paused["reason"]
    assert "\n" not in paused["reason"]
    assert next(r for r in host.runs() if r["run"] == rid)["status"] == "paused"
    assert set(paused["reasons"]) == set(LANGS) and paused["reasons"]["en"] == paused["reason"]
    assert next(r for r in host.runs() if r["run"] == rid)["reasons"] == paused["reasons"]
    for lang in LANGS:
        assert "the tab went away" in paused["reasons"][lang] and "\n" not in paused["reasons"][lang]
    assert paused["reasons"]["zh-TW"] == t("pause.capture_failed", "zh-TW").format(error="the tab went away")
    with pytest.raises(StoreError, match=r"^toy is paused; resume or stop it$"):
        host.start("toy", "tab", mode="observe")
    with pytest.raises(StoreError, match=r"^toy is paused; resume or stop it$"):
        host.replay("toy", frames(tmp_path, 3))
    host.hold(rid)  # a no-op on a paused run
    assert next(r for r in host.runs() if r["run"] == rid)["status"] == "paused"
    host.resume(rid)
    wait_for(sub, lambda it: it["type"] == "run" and it["run"] == rid and it["status"] == "running")
    wait_for(sub, lambda it: it["type"] == "step" and it["run"] == rid)
    host.stop(rid)
    assert wait_for(sub, ended(rid))[0]["status"] == "stopped"
    host.shutdown()


def test_crash_is_logged_with_traceback(tmp_path, caplog):
    release = threading.Event()
    release.set()
    _, bus, host = make(tmp_path, lambda target: FailingBackend(release))
    sub = bus.subscribe()
    with caplog.at_level(logging.ERROR, logger="playlikeme.daemon.host"):
        rid = host.start("toy", "tab", mode="observe")
        wait_for(sub, ended(rid))
    crashes = [r for r in caplog.records if r.name == "playlikeme.daemon.host" and r.exc_info]
    assert crashes and "capture broke on frame 3" in str(crashes[0].exc_info[1])
    host.shutdown()


class GoLiveOnLastStep(Bus):
    """Goes live from inside the last frame's step, as an author might at that moment."""
    def __init__(self, last_seq):
        super().__init__()
        self.auth = self.ref = self.state = None
        self.last_seq = last_seq

    def publish(self, item):
        if item["type"] == "step" and item["seq"] == self.last_seq and self.state is None:
            self.state = self.auth.go_live("toy", self.ref)
        super().publish(item)


def test_go_live_during_the_last_step_is_settled(tmp_path):
    from test_authoring_live import AGENT, yaml_with
    auth = Authoring(toy_workspace(tmp_path), FakeClock())
    bus = GoLiveOnLastStep(last_seq=4)
    bus.auth, bus.ref = auth, auth.propose("toy", {"toy.yaml": yaml_with(0.85)}, "tune", AGENT)
    host = RunnerHost(auth, bus, FakeClock, endless_backend)
    sub = bus.subscribe()
    rid = host.replay("toy", frames(tmp_path, 5))
    wait_for(sub, ended(rid))
    assert bus.state is not None and bus.state.going_live == 2  # it landed mid-run
    st = auth.live_state("toy")
    assert (st.live, st.going_live) == (2, None)
    assert auth.draft("toy", bus.ref).state == "live"
    assert next(s for s in auth.status() if s.id == "toy").run == rid
    host.shutdown()


def test_finished_run_lets_go_of_runner_backend_and_frames(tmp_path, monkeypatch):
    import playlikeme.daemon.host as host_mod
    decoded, alive_max, held = [], [0], []

    def counting_read(path):
        img = host_mod_read(path)
        decoded.append(weakref.ref(img))
        alive_max[0] = max(alive_max[0], sum(r() is not None for r in decoded))
        return img
    host_mod_read = host_mod.read_image
    monkeypatch.setattr(host_mod, "read_image", counting_read)

    class TrackedRunner(host_mod.Runner):
        def __init__(self, loaded, backend, *a, **kw):
            super().__init__(loaded, backend, *a, **kw)
            held.extend([weakref.ref(self), weakref.ref(backend)])
    monkeypatch.setattr(host_mod, "Runner", TrackedRunner)

    _, bus, host = make(tmp_path)
    sub = bus.subscribe()
    rid = host.replay("toy", frames(tmp_path, 50))
    wait_for(sub, ended(rid))
    host.shutdown()
    gc.collect()
    assert len(held) == 2 and all(r() is None for r in held)
    assert len(decoded) == 50          # each frame decoded once, when it is captured
    assert alive_max[0] <= 8           # the runner keeps a handful, never the folder


def test_shutdown_closes_the_host(tmp_path):
    _, _, host = make(tmp_path)
    host.shutdown()
    with pytest.raises(StoreError, match=r"^the daemon is shutting down$"):
        host.start("toy", "tab", mode="observe")
    with pytest.raises(StoreError, match=r"^the daemon is shutting down$"):
        host.replay("toy", frames(tmp_path, 3))


class StuckBackend(ReplayBackend):
    """Its second capture never returns until `release` is set."""
    def __init__(self, release):
        super().__init__([render("menu")], FakeClock())
        self.release, self.calls = release, 0

    def capture(self):
        self.calls += 1
        if self.calls == 2:
            self.release.wait(WAIT_S)
        return super().capture()


def test_worker_that_does_not_stop_is_marked_error(tmp_path):
    release = threading.Event()
    _, bus, host = make(tmp_path, lambda target: StuckBackend(release))
    sub = bus.subscribe()
    rid = host.start("toy", "tab", mode="observe")
    wait_for(sub, lambda it: it["type"] == "step" and it["run"] == rid)
    host.shutdown(timeout_s=0.2)
    r = next(r for r in host.runs() if r["run"] == rid)
    assert (r["status"], r["reason"]) == ("error", "did not stop in time")
    release.set()
    for t in [t for t in threading.enumerate() if t.name == f"playlikeme-run-{rid}"]:
        t.join(WAIT_S)
    assert next(r for r in host.runs() if r["run"] == rid)["status"] == "error"


def test_setup_errors_are_one_sentence(tmp_path):
    _, _, host = make(tmp_path)
    with pytest.raises(StoreError, match=r"^unknown mode bogus$"):
        host.start("toy", "tab", mode="bogus")
    with pytest.raises(StoreError, match=r"^no folder "):
        host.replay("toy", tmp_path / "missing")
    (tmp_path / "empty").mkdir()
    with pytest.raises(StoreError, match=r"^no PNG frames in "):
        host.replay("toy", tmp_path / "empty")
    bad = frames(tmp_path, 2, name="bad")
    (bad / "0001.png").write_bytes(b"not a picture")
    with pytest.raises(StoreError, match=r"^0001\.png is not a PNG image$"):
        host.replay("toy", bad)
    assert host.replay("toy", frames(tmp_path, 2, name="good"))  # nothing stayed reserved
    host.shutdown()


class TabUserBackend(ReplayBackend):
    """A backend that watches its own tab: here the user is always in it."""

    def user_activity(self):
        from playlikeme.engine.activity import FakeActivity
        return FakeActivity(idle=0)


def test_a_yield_in_the_game_tab_says_so_in_every_language():
    from types import SimpleNamespace

    from playlikeme.engine.activity import FakeActivity
    from playlikeme.engine.runner import RunStatus, Runner

    class InTab(FakeActivity):
        reason_key = "pause.user_in_tab"

    fake = SimpleNamespace(activity=InTab(idle=0),
                           scenario=SimpleNamespace(settings=SimpleNamespace(resume_after_idle_ms=60_000)))
    fake.yield_reason = lambda lang="en": Runner.yield_reason(fake, lang)
    status, reason, reasons = RunnerHost._waiting(fake, SimpleNamespace(status=RunStatus.YIELDED))
    assert status == "yielded" and reason == reasons["en"] == fake.yield_reason()
    assert set(reasons) == set(LANGS)
    for lang in LANGS:
        assert reasons[lang] == t("pause.user_in_tab", lang).format(seconds="60")
    assert RunnerHost._waiting(fake, SimpleNamespace(status=RunStatus.HELD)) == ("held", "", {})


def test_live_run_yields_to_the_user_in_its_tab_not_the_computer(tmp_path, monkeypatch):
    import playlikeme.engine.activity as activity_mod
    from playlikeme.engine.activity import FakeActivity
    monkeypatch.setattr(activity_mod, "default_activity", lambda: FakeActivity(idle=10**9))
    auth, bus, host = make(tmp_path, lambda target: TabUserBackend([render("menu")], FakeClock()))
    sub = bus.subscribe(maxsize=10_000)
    try:
        rid = host.start("toy", "toy", "live")
        yielded, _ = wait_for(sub, lambda it: it["type"] == "run" and it["run"] == rid
                              and it["status"] == "yielded")
        assert set(yielded["reasons"]) == set(LANGS) and yielded["reasons"]["en"] == yielded["reason"]
        assert yielded["reasons"]["zh-TW"] == t("pause.user_active", "zh-TW").format(seconds="60")
        assert yielded["reasons"]["ja"] != yielded["reasons"]["en"]
        assert "\n" not in "".join(yielded["reasons"].values())
        assert next(r for r in host.runs() if r["run"] == rid)["reasons"] == yielded["reasons"]
    finally:
        host.shutdown()
