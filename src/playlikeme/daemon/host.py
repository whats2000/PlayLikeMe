# PlayLikeMe - daemon
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""Runs scenarios and replays on worker threads, one active run per scenario,
and fans their steps out on the bus. A run that raises ends as ``error``;
the host and the other runs carry on."""
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path

from playlikeme.authoring.core import Authoring
from playlikeme.clock import FakeClock
from playlikeme.daemon.bus import Bus
from playlikeme.engine.activity import default_activity
from playlikeme.engine.runner import Mode, RunStatus, Runner
from playlikeme.store.git import StoreError

_POLL_S = 0.25  # as cli._run: how often a yielded, held or paused run looks again
_WAITING = (RunStatus.YIELDED, RunStatus.HELD, RunStatus.PAUSED)


def _one_line(e: BaseException) -> str:
    lines = str(e).strip().splitlines()
    return lines[0] if lines else type(e).__name__


@dataclass
class _Hosted:
    run: str
    scenario: str
    kind: str                 # "live" or "replay"
    mode: str
    runner: Runner
    backend: object
    log: object
    max_steps: int | None
    status: str = "running"
    reason: str = ""
    wake: threading.Event = field(default_factory=threading.Event)
    thread: threading.Thread | None = None


class RunnerHost:
    def __init__(self, auth: Authoring, bus: Bus, clock_factory: Callable[[], object],
                 backend_factory: Callable[[str], object]):
        self.auth = auth
        self.bus = bus
        self.clock_factory = clock_factory
        self.backend_factory = backend_factory
        self._lock = threading.Lock()
        self._runs: dict[str, _Hosted] = {}
        self._active: set[str] = set()  # scenarios with a run that has not ended

    # -- starting -----------------------------------------------------------

    def _reserve(self, scenario: str) -> None:
        with self._lock:
            if scenario in self._active:
                raise StoreError(f"{scenario} is already running")
            self._active.add(scenario)

    def _release(self, scenario: str) -> None:
        with self._lock:
            self._active.discard(scenario)

    def start(self, scenario: str, target: str, mode: str = "live") -> str:
        """Run the live version of `scenario` on `target` until stopped."""
        self._reserve(scenario)
        try:
            loaded = self.auth.load_live(scenario)
            clock = self.clock_factory()
            backend = self.backend_factory(target)
            run = self.auth.ws.new_run(scenario)
            runner = Runner(loaded, backend, clock, mode=Mode(mode),
                            incidents_dir=self.auth.ws.incidents_dir, run_log=run.log,
                            frame_store=run.frames, activity=default_activity())
            h = _Hosted(run.id, scenario, "live", str(Mode(mode)), runner, backend, run.log, None)
            return self._launch(h, target)
        except BaseException:
            self._release(scenario)
            raise

    def replay(self, scenario: str, frames_dir: Path, interval_ms: int = 100) -> str:
        """Run the live version of `scenario`, observing only, over the PNGs in
        `frames_dir` in name order, as a normal run with its log and frames."""
        from playlikeme.backends.replay import ReplayBackend
        from playlikeme.imageio import read_image
        self._reserve(scenario)
        try:
            files = sorted(Path(frames_dir).glob("*.png"))
            if not files:
                raise StoreError(f"no PNG frames in {frames_dir}")
            loaded = self.auth.load_live(scenario)
            clock = FakeClock()
            backend = ReplayBackend([read_image(f) for f in files], clock, interval_ms)
            run = self.auth.ws.new_run(scenario)
            runner = Runner(loaded, backend, clock, mode=Mode.OBSERVE,
                            incidents_dir=self.auth.ws.incidents_dir, run_log=run.log,
                            frame_store=run.frames)
            h = _Hosted(run.id, scenario, "replay", str(Mode.OBSERVE), runner, backend, run.log,
                        len(files))
            return self._launch(h, None)
        except BaseException:
            self._release(scenario)
            raise

    def _launch(self, h: _Hosted, target: str | None) -> str:
        # Stays attached after the run ends, so status keeps showing the last run;
        # the next run of this scenario attaches in its place.
        self.auth.attach(h.scenario, h.runner, h.run)
        unsubscribe = h.runner.subscribe(self._listener(h))
        h.thread = threading.Thread(target=self._work, args=(h, target, unsubscribe),
                                    name=f"playlikeme-run-{h.run}", daemon=True)
        with self._lock:
            self._runs[h.run] = h
        h.thread.start()
        return h.run

    def _listener(self, h: _Hosted) -> Callable:
        last = -1

        def listener(report) -> None:
            # On the step thread: it only publishes. A held, paused or yielded
            # step repeats the last seq and is not news.
            nonlocal last
            if report.seq <= last:
                return
            last = report.seq
            self.bus.publish({"type": "step", "scenario": h.scenario, "run": h.run,
                              "seq": report.seq, "state": report.state,
                              "status": str(report.status), "fired": list(report.fired),
                              "swapped": bool(report.swapped)})
        return listener

    # -- the worker ---------------------------------------------------------

    def _set(self, h: _Hosted, status: str, reason: str = "") -> None:
        with self._lock:
            if (h.status, h.reason) == (status, reason):
                return
            h.status, h.reason = status, reason
        self.bus.publish({"type": "run", "scenario": h.scenario, "run": h.run,
                          "status": status, "reason": reason})

    def _waiting(self, h: _Hosted, r) -> tuple[str, str]:
        if r.status is RunStatus.YIELDED:
            return "yielded", h.runner.yield_reason()
        if r.status is RunStatus.PAUSED and r.pause is not None:
            try:
                return "held", r.pause.text("en")
            except (KeyError, IndexError, ValueError):  # as RunLog: a bad template keeps its key
                return "held", r.pause.key
        return "held", ""

    def _work(self, h: _Hosted, target: str | None, unsubscribe: Callable[[], None]) -> None:
        """Mirrors cli._run: waiting steps do not count, a stop ends the run."""
        runner, final = h.runner, ("stopped", "")
        try:
            self._set(h, "running")
            if target is not None:
                h.backend.attach(target)
            steps = 0
            while h.max_steps is None or steps < h.max_steps:
                r = runner.step()
                if r.status is RunStatus.STOPPED:
                    final = ("stopped", r.stop_reason)
                    break
                if r.status in _WAITING:
                    self._set(h, *self._waiting(h, r))
                    h.wake.wait(_POLL_S)
                    h.wake.clear()
                    continue
                self._set(h, "running")
                steps += 1
            else:
                runner.stop("end of frames")
                final = ("stopped", "end of frames")
        except Exception as e:
            final = ("error", _one_line(e))
            try:
                runner.stop(final[1])
            except Exception:
                pass
        finally:
            unsubscribe()
            for close in (h.log.close, h.backend.detach):
                try:
                    close()
                except Exception:
                    pass
            self._release(h.scenario)
            self._set(h, *final)

    # -- control ------------------------------------------------------------

    def _get(self, run: str) -> _Hosted:
        with self._lock:
            h = self._runs.get(run)
        if h is None:
            raise StoreError(f"no run {run}")
        return h

    def hold(self, run: str) -> None:
        h = self._get(run)
        h.runner.hold()
        h.wake.set()

    def resume(self, run: str) -> None:
        h = self._get(run)
        h.runner.resume()
        h.wake.set()

    def stop(self, run: str) -> None:
        h = self._get(run)
        h.runner.stop("stopped by the author")
        h.wake.set()

    def runs(self) -> list[dict]:
        with self._lock:
            return [{"run": h.run, "scenario": h.scenario, "kind": h.kind, "mode": h.mode,
                     "status": h.status, "reason": h.reason} for h in self._runs.values()]

    def shutdown(self, timeout_s: float = 5) -> None:
        """Stop every run and wait up to `timeout_s` in all for their threads."""
        with self._lock:
            hosted = list(self._runs.values())
        for h in hosted:
            if h.thread is not None and h.thread.is_alive():
                h.runner.stop("daemon shutting down")
                h.wake.set()
        deadline = time.monotonic() + timeout_s
        for h in hosted:
            if h.thread is not None:
                h.thread.join(max(0.0, deadline - time.monotonic()))
