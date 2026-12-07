# PlayLikeMe - daemon
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""The bus and the runner host: runs step on worker threads, clients never block them."""
import threading
import time

import pytest

from fixtures.toy import render, write_toy_scenario
from fixtures.workspace import toy_workspace
from playlikeme.authoring.core import Authoring
from playlikeme.backends.replay import ReplayBackend
from playlikeme.clock import FakeClock
from playlikeme.daemon.bus import Bus
from playlikeme.daemon.host import RunnerHost
from playlikeme.imageio import write_image
from playlikeme.store.git import StoreError

WAIT_S = 10  # generous: a timeout here is a failure, never a pacing device


def frames(tmp_path, n, name="frames", screens=("menu", "list", "result")):
    d = tmp_path / name
    for i in range(n):
        write_image(d / f"{i:04d}.png", render(screens[i % len(screens)]))
    return d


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
    assert set(step) == {"type", "scenario", "run", "seq", "state", "status", "fired", "swapped"}
    assert step["scenario"] == "toy" and step["state"] == "menu" and step["swapped"] is False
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
