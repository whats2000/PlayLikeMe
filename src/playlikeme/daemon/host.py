# PlayLikeMe - daemon
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""Runs scenarios and replays, one active run per scenario, and fans their steps
out on the bus. Each has a worker thread here; a live run's loop has a process of
its own when its backend can be made there (daemon/worker.py), so that nothing the
daemon does slows it down. A run that raises ends as ``error``;
the host and the other runs carry on."""
import logging
import threading
import time
from collections.abc import Callable, Sequence
from contextlib import contextmanager
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np

from playlikeme.authoring.core import Authoring
from playlikeme.backends.replay import ReplayBackend
from playlikeme.clock import FakeClock
from playlikeme.daemon.bus import Bus
from playlikeme.daemon.frames import encode
from playlikeme.daemon.uidata import pause_in
from playlikeme.daemon.wire import to_json
from playlikeme.daemon.worker import POLL_S, WAITING, RunProcess, RunSpec, activity_of
from playlikeme.engine.runlog import pause_record, write_end
from playlikeme.engine.runner import Mode, RunStatus, Runner
from playlikeme.i18n import LANGS
from playlikeme.imageio import read_image
from playlikeme.scenario.launch import at_density, view_for
from playlikeme.scenario.run_settings import usable
from playlikeme.store.frame_budget import FrameBudget
from playlikeme.store.git import StoreError

log = logging.getLogger(__name__)


class Refused(StoreError):
    """This scenario does not run like that. `code` is what the panel words."""
    def __init__(self, status: int, code: str, message: str):
        self.status, self.code = status, code
        super().__init__(message)


def _something_in(loaded, mode: Mode) -> None:
    """A scenario with no states yet can observe (to record the real app for its first
    template); it has nothing to act on, so the other modes are refused."""
    if not loaded.scenario.states and mode is not Mode.OBSERVE:
        raise Refused(400, "nothing", f"{loaded.scenario.id} has nothing to run yet")


RELEASE_S = 6.0   # a new run waits this long for the last one's tab
SWEEP_S = 30.0    # while a run is live, the storage limit is applied this often
_PNG = b"\x89PNG\r\n\x1a\n"


def _one_line(text: str, fallback: str = "") -> str:
    lines = str(text).strip().splitlines()
    return lines[0] if lines else fallback


class _PngFrames(Sequence):
    """A folder's PNGs, decoded one at a time as the replay reaches them."""
    def __init__(self, files: list[Path]):
        self._files = files

    def __len__(self) -> int:
        return len(self._files)

    def __getitem__(self, i) -> np.ndarray:
        return read_image(self._files[i])


@dataclass
class _Hosted:
    run: str
    scenario: str
    kind: str                 # "live" or "replay"
    mode: str
    runner: Runner | RunProcess | None     # dropped, with the backend, once the run has ended
    backend: object
    log: object
    max_steps: int | None
    status: str = "running"
    reason: str = ""
    reasons: dict[str, str] = field(default_factory=dict)   # `reason` in every locale, for the panel
    wake: threading.Event = field(default_factory=threading.Event)
    thread: threading.Thread | None = None
    detach: Callable[[], None] | None = None
    abandoned: bool = False   # shutdown gave up waiting for it
    ended: bool = False       # it has ended, and said how; its files may still be being written
    free: threading.Event = field(default_factory=threading.Event)   # it has let go of its tab
    done: threading.Event = field(default_factory=threading.Event)   # everything of it is written
    title: str | None = None  # the attached tab's title; None for a replay
    target: str | None = None  # the tab the run was started on; None for a replay
    view: tuple[tuple[int, int], float | None] | None = None   # the size it keeps, when not the scenario's


class RunnerHost:
    def __init__(self, auth: Authoring, bus: Bus, clock_factory: Callable[[], object],
                 backend_factory: Callable[[str], object], janitor=None):
        self.auth = auth
        self.janitor = janitor   # frame cleanup runs on its thread when given, else on the caller's
        if janitor is not None:
            auth.ws.janitor = janitor
        self.bus = bus
        self.clock_factory = clock_factory
        # a factory with `isolated()` (what makes the backend, as something to pickle) gets
        # its runs a process each; a plain function's run on this one's threads
        self.backend_factory = backend_factory
        self._lock = threading.Lock()
        self._runs: dict[str, _Hosted] = {}
        self._active: dict[str, _Hosted | None] = {}  # scenario -> its unfinished run
        self._closed = False
        self.budget = FrameBudget(auth.ws, live=self._live_runs)
        self._ticking: threading.Thread | None = None
        self._stop_ticking = threading.Event()
        self._finish_old()   # runs of earlier sessions: nothing of this one is running yet

    def _finish_old(self, scenario: str | None = None, leaving: int = 0) -> None:
        """End-of-run frame cleanup for runs not in progress here. With a janitor it is
        queued and this returns at once: only the runs that exist now are cleaned, and
        those in progress when the job runs are skipped, so a run that starts meanwhile
        is never touched."""
        known = set(self.auth.ws.runs(scenario))

        def job() -> None:
            with self._lock:
                live = {h.run for h in self._runs.values() if h.runner is not None}
            began = set(self.auth.ws.runs(scenario)) - known   # runs that started since: room was made for them
            skip = live | began
            try:
                self.auth.ws.prune_runs(scenario, skip=skip, leaving=max(0, leaving - len(began)))
                self.auth.ws.finish_runs(scenario, skip=skip)
            except Exception:
                log.exception("could not clean the frames of earlier runs")
            with self._lock:
                in_use = [h.runner.loaded.root for h in self._runs.values()
                          if h.runner is not None and getattr(h.runner, "loaded", None) is not None]
            for sid in ([scenario] if scenario else self.auth.ws.scenario_ids()):
                try:
                    self.auth.tidy_cache(sid, in_use)   # only the versions still used stay exported
                except Exception:
                    log.exception("could not tidy the version cache of %s", sid)
            try:
                self.auth.tidy_handoffs()   # items dealt with long enough ago go, with their own files
            except Exception:
                log.exception("could not tidy the handoffs")

        if self.janitor is None:
            job()
        else:
            self.janitor.submit(job)

    # -- the frames of all runs -----------------------------------------------

    def _live_runs(self) -> set[str]:
        with self._lock:
            return {h.run for h in self._runs.values() if h.runner is not None}

    def _publish_usage(self) -> None:
        try:
            self.bus.publish({"type": "frames.usage", **self.budget.usage().as_json()})
        except Exception:
            log.exception("could not measure the frames")

    def sweep_frames(self) -> None:
        """Apply the frame settings across runs (the storage limit, a changed window), on the
        janitor when there is one, never on a run's thread; then tell the panel the usage."""
        known = set(self.auth.ws.runs())

        def job() -> None:
            began = set(self.auth.ws.runs()) - known   # a run that started since: its own store keeps it
            try:
                self.budget.sweep(skip=began)
            except Exception:
                log.exception("could not apply the frame settings")
            self._publish_usage()

        if self.janitor is None:
            job()
        else:
            self.janitor.submit(job, key="frame-budget")

    def clear_frames(self) -> int:
        """Delete every ordinary frame now (Clear now); the bytes freed."""
        freed = self.budget.clear()
        self._publish_usage()
        return freed

    def _tick(self) -> None:
        while not self._stop_ticking.wait(SWEEP_S):
            if self._live_runs():
                self.sweep_frames()

    # -- starting -----------------------------------------------------------

    def _reserve(self, scenario: str) -> None:
        with self._lock:
            h = self._active.get(scenario)
            ending = h if h is not None and h.ended else None
        if ending is not None:       # stopped, and letting go of its tab: a moment
            ending.free.wait(RELEASE_S)
        with self._lock:
            if self._closed:
                raise StoreError("the daemon is shutting down")
            if scenario in self._active:
                h = self._active[scenario]
                if h is not None and h.status == "paused":
                    raise StoreError(f"{scenario} is paused; resume or stop it")
                raise StoreError(f"{scenario} is already running")
            self._active[scenario] = None

    def _release(self, scenario: str) -> None:
        with self._lock:
            self._active.pop(scenario, None)

    def start(self, scenario: str, target: str, mode: str = "live", continues: str | None = None) -> str:
        """Run the live version of `scenario` on `target` until stopped. The
        runner keeps time with `clock_factory()`; the backend has its own clock.
        `continues` is the run this one carries on from (after a restart): its first
        log line names it."""
        try:
            mode = Mode(mode)
        except ValueError:
            raise StoreError(f"unknown mode {mode}") from None
        self.auth.need_trust(scenario)
        self._reserve(scenario)
        try:
            loaded = self.auth.load_live(scenario)
            _something_in(loaded, mode)
            view = view_for(loaded.scenario, self.auth.ws.launch_choice(scenario))   # what the launch opened
            given = usable(self.auth.ws.run_choice(scenario))
            isolated = getattr(self.backend_factory, "isolated", None)
            if isolated is not None:
                self._finish_old(scenario, leaving=1)
                run = self.auth.ws.new_run(scenario)
                run.log.close()          # the process writes it
                runner = RunProcess(loaded, RunSpec(loaded.file, str(mode), run.log.path, run.frames.dir,
                                                    self.auth.ws.run_incidents_dir(run.id), isolated(), continues, scenario,
                                                    view, self.auth.ws.settings_file, loaded.code, given))
                h = _Hosted(run.id, scenario, "live", str(mode), runner, runner, run.log, None, target=target, view=view)
                return self._launch(h, target)
            clock = self.clock_factory()
            backend = self.backend_factory(target)
            self._finish_old(scenario, leaving=1)
            run = self.auth.ws.new_run(scenario)
            runner = Runner(loaded, backend, clock, mode=mode,
                            incidents_dir=self.auth.ws.run_incidents_dir(run.id), run_log=run.log,
                            frame_store=run.frames, activity=activity_of(backend), view=view, given=given)
            run.log.continues = continues
            h = _Hosted(run.id, scenario, "live", str(mode), runner, backend, run.log, None, target=target, view=view)
            return self._launch(h, target)
        except BaseException:
            self._release(scenario)
            raise

    @staticmethod
    def _png_files(frames_dir: Path) -> list[Path]:
        d = Path(frames_dir)
        if not d.is_dir():
            raise StoreError(f"no folder {frames_dir}")
        files = sorted(d.glob("*.png"))
        if not files:
            raise StoreError(f"no PNG frames in {frames_dir}")
        for f in files:  # the header only: frames are decoded as the replay reaches them
            try:
                with f.open("rb") as fh:
                    head = fh.read(len(_PNG))
            except OSError:
                raise StoreError(f"{f.name} could not be read") from None
            if head != _PNG:
                raise StoreError(f"{f.name} is not a PNG image")
        return files

    def replay(self, scenario: str, frames_dir: Path, interval_ms: int = 100) -> str:
        """Run the live version of `scenario`, observing only, over the PNGs in
        `frames_dir` in name order, as a normal run with its log and frames."""
        self.auth.need_trust(scenario)
        self._reserve(scenario)
        try:
            files = self._png_files(frames_dir)
            loaded = self.auth.load_live(scenario)
            _something_in(loaded, Mode.OBSERVE)
            clock = FakeClock()
            backend = ReplayBackend(_PngFrames(files), clock, interval_ms)
            self._finish_old(scenario, leaving=1)
            run = self.auth.ws.new_run(scenario)
            runner = Runner(loaded, backend, clock, mode=Mode.OBSERVE,
                            incidents_dir=self.auth.ws.run_incidents_dir(run.id), run_log=run.log,
                            frame_store=run.frames)
            h = _Hosted(run.id, scenario, "replay", str(Mode.OBSERVE), runner, backend, run.log,
                        len(files))
            return self._launch(h, None)
        except BaseException:
            self._release(scenario)
            raise

    def _launch(self, h: _Hosted, target: str | None) -> str:
        h.detach = self.auth.attach(h.scenario, h.runner, h.run)
        unsubscribe = h.runner.subscribe(self._listener(h))
        h.thread = threading.Thread(target=self._work, args=(h, target, unsubscribe),
                                    name=f"playlikeme-run-{h.run}", daemon=True)
        with self._lock:
            if self._closed:
                raise StoreError("the daemon is shutting down")
            self._runs[h.run] = h
            self._active[h.scenario] = h
            if self._ticking is None:
                self._ticking = threading.Thread(target=self._tick, name="playlikeme-frame-budget", daemon=True)
                self._ticking.start()
        h.thread.start()
        return h.run

    def _listener(self, h: _Hosted) -> Callable:
        last = -1

        def told(report) -> dict:
            # t_ms and frame are those of the step's run-log line (None if it wrote none)
            return {"type": "step", "scenario": h.scenario, "run": h.run,
                          "seq": report.seq, "t_ms": report.t_ms, "state": report.state,
                          "status": str(report.status), "fired": list(report.fired),
                          "refused": [list(r) for r in report.refused],
                          "pause": pause_in(pause_record(report.pause)),
                          "swapped": bool(report.swapped),
                          "acts": list(report.acts),
                          "would": list(report.would) if h.mode == "observe" else None,
                          "frame": f"run/{h.run}/{report.frame}" if report.frame else None}

        def listener(report) -> None:
            # On the step thread: it only publishes. A held, paused or yielded
            # step repeats the last seq and is not news; a swap is, whatever its seq.
            nonlocal last
            if report.seq > last or report.swapped:
                last = report.seq
                self.bus.publish(told(report))
            if report.kept_frame:   # what a hold or a stop kept, after the step it is of
                self.bus.publish({"type": "held", "scenario": h.scenario, "run": h.run, "seq": report.seq,
                                  "frame": f"run/{h.run}/{report.kept_frame}"})
        return listener

    # -- the worker ---------------------------------------------------------

    def _set(self, h: _Hosted, status: str, reason: str = "", reasons: dict[str, str] | None = None,
             force: bool = False, written: bool = True) -> None:
        reasons = reasons or {}
        with self._lock:
            if (h.status, h.reason) == (status, reason) and not force:
                return
            h.status, h.reason, h.reasons = status, reason, reasons
        self.bus.publish({"type": "run", "scenario": h.scenario, "run": h.run,
                          "status": status, "reason": reason, "reasons": reasons,
                          "title": h.title, "mode": h.mode, "written": written})

    def _publish_live(self, scenario: str) -> None:
        """A go-live the run left waiting has settled: the panel's live and pending
        views change. On the worker thread, which may wait for the authoring lock."""
        try:
            state = self.auth.live_state(scenario)
            self.bus.publish({"type": "live", "scenario": scenario, **to_json(state)})
            self.bus.publish({"type": "pending", "count": len(self.auth.pending())})
        except Exception:
            log.exception("could not publish the live state of %s", scenario)

    @staticmethod
    def _waiting(runner: Runner, r) -> tuple[str, str, dict[str, str]]:
        """The status a waiting run is in, why (English, for the CLI, MCP and logs) and the
        same sentence in every locale (for the panel)."""
        why = r.pause if r.status is RunStatus.PAUSED else getattr(r, "waiting", None)
        if r.status is RunStatus.YIELDED and why is None:
            reasons = {lang: _one_line(runner.yield_reason(lang)) for lang in LANGS}
            return "yielded", reasons["en"], reasons
        if r.status in (RunStatus.PAUSED, RunStatus.YIELDED):
            if why is None:
                return "paused", "", {}
            reasons = {}
            for lang in LANGS:
                try:
                    text = why.text(lang)
                except (KeyError, IndexError, ValueError):  # as RunLog: a bad template keeps its key
                    text = why.key
                reasons[lang] = _one_line(text, why.key)
            # Observe with the game out of sight goes on: it is not the author's turn
            return "paused" if r.status is RunStatus.PAUSED else "running", reasons["en"], reasons
        return "held", "", {}

    def _work(self, h: _Hosted, target: str | None, unsubscribe: Callable[[], None]) -> None:
        """Mirrors cli._run: waiting steps do not count, a stop ends the run. Unlike
        the CLI, an engine pause keeps the run, so the author can fix it and resume."""
        runner, final = h.runner, ("stopped", "")
        release = getattr(runner, "release", None)   # a run in its own process writes on after its end
        try:
            if target is not None:
                h.backend.attach(target)
                title = getattr(h.backend, "title", None)
                with self._lock:
                    h.title = title if isinstance(title, str) else None
                    h.view = at_density(h.view, getattr(h.backend, "dpr", None))
                self._set(h, "running", force=True)   # now naming the tab it drives
            steps = 0
            while h.max_steps is None or steps < h.max_steps:
                r = runner.step()
                if r.status is RunStatus.STOPPED:
                    final = ("stopped", r.stop_reason)
                    break
                if r.status in WAITING:
                    self._set(h, *self._waiting(runner, r))
                    h.wake.wait(POLL_S)
                    h.wake.clear()
                    continue
                self._set(h, "running")
                steps += 1
            else:
                runner.stop("end of frames")
                final = ("stopped", "end of frames")
        except Exception as e:
            log.exception("run %s failed", h.run)
            final = ("error", _one_line(str(e), type(e).__name__))
            try:
                runner.stop(final[1])
            except Exception:
                log.exception("run %s: stopping after the failure failed", h.run)
        finally:
            try:
                write_end(h.log.path.parent, *final)
            except OSError:
                log.exception("run %s: could not record how it ended", h.run)
            if release is None:
                unsubscribe()
            else:
                self._end_early(h, final, release)
            try:
                going_live = self.auth.live_state(h.scenario).going_live is not None
            except Exception:
                log.exception("run %s: could not read the live state", h.run)
                going_live = False
            # Detaching settles a go-live the last step left pending; Authoring
            # keeps the run id, so status and incidents still name this run.
            frames = getattr(runner, "frame_store", None)
            for what, close in (("detach", h.detach), ("close the log", h.log.close),
                                ("keep only the frames that matter",
                                 frames.finalize if frames is not None else (lambda: None)),
                                ("detach the backend", h.backend.detach)):
                try:
                    close()
                except Exception:
                    log.exception("run %s: could not %s", h.run, what)
            unsubscribe()
            with self._lock:
                h.runner = h.backend = h.detach = h.log = None
                if self._active.get(h.scenario) is h:
                    del self._active[h.scenario]
                abandoned = h.abandoned
            if going_live:
                self._publish_live(h.scenario)
            if not abandoned:
                self._set(h, *final)
                if release is not None:   # not a second `run`: the scenario may have a new one by now
                    self.bus.publish({"type": "written", "scenario": h.scenario, "run": h.run})
                self.sweep_frames()
            h.free.set()
            h.done.set()

    def _end_early(self, h: _Hosted, final: tuple[str, str], release: Callable[[], None]) -> None:
        """Say how the run ended and let a new one start, while its last steps are written."""
        with self._lock:
            h.ended, abandoned = True, h.abandoned
        if not abandoned:
            self._set(h, *final, written=False)
        try:
            release()
        except Exception:
            log.exception("run %s: could not let go of the tab", h.run)
        with self._lock:
            if self._active.get(h.scenario) is h:
                del self._active[h.scenario]
        h.free.set()

    # -- control ------------------------------------------------------------

    def _runner(self, run: str) -> tuple[_Hosted, Runner | None]:
        with self._lock:
            h = self._runs.get(run)
            if h is None:
                raise StoreError(f"no run {run}")
            return h, h.runner

    def look(self, run: str, max_side: int | None = None) -> tuple[int, bytes] | None:
        """The step and PNG bytes of the frame `run` looked at last, from its memory (nothing is
        saved). None: it has none yet. Raises StoreError for a run that is not going on here."""
        h, runner = self._runner(run)
        if runner is None:
            if h.ended or h.status in ("stopped", "error"):
                raise StoreError(f"{run} has ended")
            return None     # it is only starting
        if isinstance(runner, RunProcess):
            return runner.look(max_side)
        frame = runner.latest
        return None if frame is None else (frame.seq, encode(frame.image, max_side=max_side))

    def hold(self, run: str) -> None:
        """Hold a running run; a paused or ended one is left as it is."""
        h, runner = self._runner(run)
        if runner is not None:
            runner.hold()
            h.wake.set()

    def resume(self, run: str) -> None:
        h, runner = self._runner(run)
        if runner is not None:
            runner.resume()
            h.wake.set()

    def stop(self, run: str) -> None:
        h, runner = self._runner(run)
        if runner is not None:
            runner.stop("stopped by the author")
            h.wake.set()

    @contextmanager
    def set_aside(self, scenario: str):
        """No run of `scenario` is under way inside this, and none begins."""
        with self._lock:
            h = self._active.get(scenario)
            if scenario in self._active and (h is None or not h.ended):
                raise Refused(409, "running", f"{scenario} is running; stop it first")
        self._reserve(scenario)
        try:
            yield
        finally:
            with self._lock:
                self._active.pop(scenario, None)

    def running(self, scenario: str) -> bool:
        """A run of `scenario` is under way, or about to be."""
        with self._lock:
            h = self._active.get(scenario)
            return scenario in self._active and (h is None or not h.ended)

    def runs(self) -> list[dict]:
        with self._lock:
            return [{"run": h.run, "scenario": h.scenario, "kind": h.kind, "mode": h.mode,
                     "status": h.status, "reason": h.reason, "reasons": dict(h.reasons),
                     "title": h.title, "viewport": h.view and list(h.view[0])}
                    for h in self._runs.values()]

    def stop_for_restart(self, timeout_s: float = 5) -> list[dict]:
        """Stop every run, each at its next step, with the stop reason ``restart`` and wait up to
        `timeout_s` in all for their threads; no new run starts after this. Answers the live runs
        that were going (running, or yielded to the user) as the start API takes them, for the new
        process to begin again. A held or paused run is stopped but not listed: someone stopped
        it on purpose, and a restart does not start it."""
        self.auth.adding.close()
        self.auth.trusting.close()
        self.auth.removing.close()
        with self._lock:
            self._closed = True
            self._stop_ticking.set()
            hosted = [(h, h.runner, h.status) for h in self._runs.values()]
        going = []
        for h, runner, status in hosted:
            if runner is None:
                continue
            if h.kind == "live" and status in ("running", "yielded"):
                going.append({"run": h.run, "scenario": h.scenario, "mode": h.mode, "tab": h.target})
            runner.stop("restart")
            h.wake.set()
        deadline = time.monotonic() + timeout_s
        for h, _, _ in hosted:
            if h.thread is not None and h.thread.ident is not None:
                h.thread.join(max(0.0, deadline - time.monotonic()))
        return going

    def shutdown(self, timeout_s: float = 5) -> None:
        """Stop every run and wait up to `timeout_s` in all for their threads. A run
        still going at the deadline is marked ``error``; no new run starts after this."""
        self.auth.adding.close()   # a clone under way ends too
        self.auth.trusting.close()
        self.auth.removing.close()
        with self._lock:
            self._closed = True
            self._stop_ticking.set()
            hosted = [(h, h.runner) for h in self._runs.values()]
        for h, runner in hosted:
            if runner is not None:
                runner.stop("daemon shutting down")
                h.wake.set()
        deadline = time.monotonic() + timeout_s
        for h, _ in hosted:
            if h.thread is not None and h.thread.ident is not None:
                h.thread.join(max(0.0, deadline - time.monotonic()))
        for h, _ in hosted:
            if h.thread is not None and h.thread.is_alive():
                with self._lock:
                    h.abandoned = True
                    ended = h.ended
                if ended:      # only its last steps are missing
                    continue
                self._set(h, "error", "did not stop in time")
        if self.janitor is not None:   # finish what is queued, give up on the rest: the next start redoes it
            self.janitor.close(3.0)
