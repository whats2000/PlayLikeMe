# PlayLikeMe - a run in a process of its own
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""The run loop is a real-time target, and a Python process runs one thread at a time: a panel
reading a long log, or an agent verifying a draft, would hold up a loop that shares the
daemon's process. So a live run gets a process of its own.

The loop runs freely there. What a step leaves (frames, crops, the log, the report) goes to a
writer thread, which keeps it and then sends the report here; a daemon slow to read it only
makes that thread wait. How the loop ended is told at once, ahead of what that thread still has
to write; then the tab is let go, and the rest is written with nobody waiting. `RunProcess` is the daemon's end: it has the parts of a Runner the host
and the authoring core use."""
import logging
import multiprocessing
import signal
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass, replace
from pathlib import Path

from playlikeme.engine.runner import Mode, Runner, RunStatus, StepReport
from playlikeme.i18n import LANGS
from playlikeme.nodes.local import Code

log = logging.getLogger(__name__)

WAITING = (RunStatus.YIELDED, RunStatus.HELD, RunStatus.PAUSED)
POLL_S = 0.25        # how often a yielded, held or paused run looks again
_WRITE_S = 600.0     # at the end: how long what is left to write may take (nothing waits for it)
_EXIT_S = 5.0        # and then the process, before it is ended
_RELEASE_S = 5.0     # how long the tab may take to be let go
_LOOK_S = 2.0        # how long to wait for the run's latest frame
_SWAP_S = 1.0        # a run that waits takes a new version at once: how long to wait for its word


class RunFailed(Exception):
    """The run's process reported a failure, or ended without a word."""


@dataclass(frozen=True)
class RunSpec:
    """All the process needs to run. Everything in it can be pickled."""
    scenario_file: Path
    mode: str
    log_file: Path
    frames_dir: Path
    incidents_dir: Path
    backend: Callable[[], object]       # makes the backend, in the process
    continues: str | None = None
    scenario: str | None = None         # what the scenario goes by here (its folder's name)
    view: tuple[tuple[int, int], float | None] | None = None    # the size the run keeps, when not the scenario's
    settings: Path | None = None        # workspace.json: what of the frames is kept, read on each put
    code: Code | None = None            # the scenario is trusted: its own nodes may run
    given: dict[str, int] | None = None # this computer's run settings, above the scenario's


def activity_of(backend):
    """The backend's own notion of the user being in the way, else the computer's."""
    from playlikeme.engine.activity import default_activity
    own = getattr(backend, "user_activity", None)
    return own() if callable(own) else default_activity()


def _look(runner: Runner, max_side: int | None) -> tuple[int, bytes] | None:
    """The run's latest frame as PNG bytes and its step, or None when it has looked at none yet."""
    from playlikeme.daemon.frames import encode
    frame = runner.latest
    return None if frame is None else (frame.seq, encode(frame.image, max_side=max_side))


# -- the run's process ---------------------------------------------------------

def main(conn, spec: RunSpec, target: str) -> None:
    from playlikeme.clock import SystemClock
    from playlikeme.engine.frames import FrameStore
    from playlikeme.engine.rundb import RunDb
    from playlikeme.scenario.load import load_scenario
    from playlikeme.store.janitor import Janitor

    signal.signal(signal.SIGINT, signal.SIG_IGN)   # Ctrl+C is the daemon's: it stops its runs
    sending = threading.Lock()

    def send(*message) -> None:
        with sending:
            try:
                conn.send(message)
            except OSError:
                pass   # the daemon is gone; `listen` stops the run

    writer, cleaner = Janitor("plm-writer"), Janitor()
    backend = run_log = frames = None
    try:
        backend = spec.backend()
        backend.attach(target)
        title = getattr(backend, "title", None)
        run_log = RunDb(spec.log_file)
        run_log.continues = spec.continues
        frames = FrameStore(spec.frames_dir, janitor=cleaner, settings=spec.settings)
        runner = Runner(load_scenario(spec.scenario_file, spec.scenario, spec.code), backend, SystemClock(), mode=Mode(spec.mode),
                        incidents_dir=spec.incidents_dir, run_log=run_log, frame_store=frames,
                        activity=activity_of(backend), writer=writer, view=spec.view, given=spec.given)
        wake = threading.Event()
        told: tuple | None = None

        def tell(report: StepReport) -> None:
            """On the writer's thread. A run that waits looks again and again: told once."""
            nonlocal told
            writer.submit(run_log.thin, key="thin")     # old steps, a block at a time, behind what waits
            reason = report.pause or report.waiting
            now = (report.status, reason and reason.key, report.seq) \
                if report.status in WAITING else None
            if now is not None and now == told and not report.swapped:
                return
            told = now
            why = {lang: runner.yield_reason(lang) for lang in LANGS} \
                if report.status is RunStatus.YIELDED and report.waiting is None else {}
            send("step", replace(report, decisions=[]), why)

        def listen() -> None:
            while True:
                try:
                    what, *args = conn.recv()
                except (EOFError, OSError):
                    what, args = "stop", ["the daemon ended"]
                    runner.stop(*args)
                    wake.set()
                    return
                try:
                    if what == "look":
                        send("look", args[0], _look(runner, args[1]))
                        continue        # the run goes on as it was
                    if what == "swap":
                        runner.request_swap(load_scenario(*args))
                    else:
                        getattr(runner, what)(*args)
                except Exception:
                    log.exception("%s failed", what)
                wake.set()

        runner.subscribe(tell)
        send("up", title if isinstance(title, str) else None, getattr(backend, "dpr", None))
        threading.Thread(target=listen, name="plm-control", daemon=True).start()
        while True:
            report = runner.step()
            if report.status is RunStatus.STOPPED:
                send("stopped", report.stop_reason)
                break
            if report.status in WAITING:
                wake.wait(POLL_S)
                wake.clear()
    except Exception as e:
        log.exception("the run failed")
        lines = str(e).strip().splitlines()
        send("failed", lines[0] if lines else type(e).__name__)
    for what, close in (("detach the backend", lambda: backend and backend.detach()),
                        ("say the tab is free", lambda: send("released")),
                        ("write the last steps", lambda: writer.close(_WRITE_S)),
                        ("close the log", lambda: run_log and run_log.close()),
                        ("keep only the frames that matter", lambda: frames and frames.finalize()),
                        ("delete the others", lambda: cleaner.close(_WRITE_S))):
        try:
            close()
        except Exception:
            log.exception("could not %s", what)
    send("end")
    conn.close()


# -- the daemon's end ------------------------------------------------------------

class RunProcess:
    def __init__(self, loaded, spec: RunSpec):
        self.loaded = loaded
        self.title: str | None = None
        self.dpr: float | None = None       # the display's pixel density, once attached
        self._spec = spec
        self._conn, self._far = multiprocessing.Pipe()
        self._process: multiprocessing.process.BaseProcess | None = None
        self._lock = threading.Condition()
        self._swaps: list = []              # versions asked for, oldest first
        self._listeners: list[Callable[[StepReport], None]] = []
        self._why: dict[str, str] = {}
        self._last: StepReport | None = None
        self._looking = threading.Lock()    # one look at a time: the pipe never fills with them
        self._looks = 0                     # looks asked for so far: names each answer
        self._seen: tuple[int, tuple[int, bytes] | None] = (0, None)   # the look answered last

    # -- as a backend: the process holds the real one --------------------------

    def attach(self, target: str) -> None:
        """Start the process and wait until it drives the tab."""
        self._process = multiprocessing.get_context("spawn").Process(
            target=main, args=(self._far, self._spec, target), name="playlikeme-run", daemon=True)
        self._process.start()
        self._far.close()                   # the process has it: its end is now seen here
        _, self.title, self.dpr = self._read()

    def release(self) -> None:
        """The loop is over: wait until the process has let go of the tab. Another run may take it."""
        if self._process is None:
            return
        self._send("stop", "")
        self._drain("released", _RELEASE_S)

    def detach(self) -> None:
        """Wait for the process to finish its files and go; the steps it still had to write are
        told as they come."""
        if self._process is None:
            return
        self._send("stop", "")
        self._drain("end", _WRITE_S)
        self._process.join(_EXIT_S)
        if self._process.is_alive():
            log.warning("a run's process did not end by itself")
            self._process.terminate()
        self._conn.close()

    # -- as a runner -----------------------------------------------------------

    def step(self) -> StepReport:
        """The next step the run took (it does not wait for this), or that it stopped."""
        what, *rest = self._read()
        if what == "stopped":
            return StepReport(-1, None, status=RunStatus.STOPPED, stop_reason=rest[0])
        return self._tell(*rest)

    def _tell(self, report: StepReport, why: dict[str, str]) -> StepReport:
        self._why = why
        with self._lock:
            if report.swapped:
                taken = [i for i, new in enumerate(self._swaps) if new.version == report.version]
                if taken:
                    self.loaded = self._swaps[taken[-1]]
                    del self._swaps[:taken[-1] + 1]
            self._last = report
            listeners = list(self._listeners)
            self._lock.notify_all()
        for fn in listeners:
            try:
                fn(report)
            except Exception:
                log.exception("a listener failed")
        return report

    def hold(self, reason: str = "") -> None:
        self._send("hold", reason)

    def resume(self) -> None:
        self._send("resume")

    def stop(self, reason: str = "") -> None:
        self._send("stop", reason)

    def request_swap(self, loaded) -> None:
        with self._lock:
            self._swaps.append(loaded)
            self._send("swap", loaded.file, loaded.scenario.id, loaded.code)
            if self._last is not None and self._last.status in WAITING:
                self._lock.wait_for(lambda: self.loaded is loaded, _SWAP_S)

    def look(self, max_side: int | None = None) -> tuple[int, bytes] | None:
        """The step and PNG bytes of the frame the run looked at last, straight from its memory; None
        when it has none yet, or does not answer in time (it has ended)."""
        with self._looking:
            with self._lock:
                self._looks += 1
                n = self._looks
            self._send("look", n, max_side)
            with self._lock:
                if not self._lock.wait_for(lambda: self._seen[0] == n, _LOOK_S):
                    return None
                got, self._seen = self._seen[1], (n, None)
                return got

    def yield_reason(self, lang: str = "en") -> str:
        return self._why.get(lang, "")

    def subscribe(self, fn: Callable[[StepReport], None]) -> Callable[[], None]:
        with self._lock:
            self._listeners.append(fn)

        def unsubscribe() -> None:
            with self._lock:
                if fn in self._listeners:
                    self._listeners.remove(fn)
        return unsubscribe

    # -- the pipe ----------------------------------------------------------------

    def _send(self, *message) -> None:
        with self._lock:
            try:
                self._conn.send(message)
            except OSError:
                pass   # it has ended: `step` says so

    def _looked(self, n: int, got: tuple[int, bytes] | None) -> None:
        with self._lock:
            self._seen = (n, got)
            self._lock.notify_all()

    def _read(self) -> tuple:
        while True:
            try:
                message = self._conn.recv()
            except (EOFError, OSError):
                raise RunFailed("the run's process ended unexpectedly") from None
            if message[0] != "look":
                break
            self._looked(*message[1:])
        if message[0] == "failed":
            raise RunFailed(*message[1:])
        return message

    def _drain(self, until: str, timeout_s: float) -> None:
        """Read up to the message `until`, the process's end, or `timeout_s` without either."""
        deadline = time.monotonic() + timeout_s
        while (left := deadline - time.monotonic()) > 0:
            try:
                if not self._conn.poll(left):
                    return
                what, *rest = self._conn.recv()
            except (EOFError, OSError):
                return
            if what == "step":
                self._tell(*rest)
            elif what == "look":
                self._looked(*rest)
            elif what in (until, "end"):
                return
