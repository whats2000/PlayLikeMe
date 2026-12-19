# PlayLikeMe - a run in a process of its own
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""The run loop is a real-time target, and a Python process runs one thread at a time: a panel
reading a long log, or an agent verifying a draft, would hold up a loop that shares the
daemon's process. So a live run gets a process of its own.

The loop runs freely there. What a step leaves (frames, crops, the log, the report) goes to a
writer thread, which keeps it and then sends the report here; a daemon slow to read it only
makes that thread wait. `RunProcess` is the daemon's end: it has the parts of a Runner the host
and the authoring core use."""
import logging
import multiprocessing
import signal
import threading
from collections.abc import Callable
from dataclasses import dataclass, replace
from pathlib import Path

from playlikeme.engine.runner import Mode, Runner, RunStatus, StepReport
from playlikeme.i18n import LANGS

log = logging.getLogger(__name__)

WAITING = (RunStatus.YIELDED, RunStatus.HELD, RunStatus.PAUSED)
POLL_S = 0.25        # how often a yielded, held or paused run looks again
_WRITE_S = 30.0      # at the end: how long what is left to write may take
_EXIT_S = 5.0        # and then the process, before it is ended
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


def activity_of(backend):
    """The backend's own notion of the user being in the way, else the computer's."""
    from playlikeme.engine.activity import default_activity
    own = getattr(backend, "user_activity", None)
    return own() if callable(own) else default_activity()


# -- the run's process ---------------------------------------------------------

def main(conn, spec: RunSpec, target: str) -> None:
    from playlikeme.clock import SystemClock
    from playlikeme.engine.frames import FrameStore
    from playlikeme.engine.runlog import RunLog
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
    end = ("end", "")
    try:
        backend = spec.backend()
        backend.attach(target)
        title = getattr(backend, "title", None)
        run_log = RunLog(spec.log_file)
        run_log.continues = spec.continues
        frames = FrameStore(spec.frames_dir, janitor=cleaner)
        runner = Runner(load_scenario(spec.scenario_file), backend, SystemClock(), mode=Mode(spec.mode),
                        incidents_dir=spec.incidents_dir, run_log=run_log, frame_store=frames,
                        activity=activity_of(backend), writer=writer)
        wake = threading.Event()
        told: tuple | None = None

        def tell(report: StepReport) -> None:
            """On the writer's thread. A run that waits looks again and again: told once."""
            nonlocal told
            now = (report.status, report.pause and report.pause.key, report.seq) \
                if report.status in WAITING else None
            if now is not None and now == told and not report.swapped:
                return
            told = now
            why = {lang: runner.yield_reason(lang) for lang in LANGS} \
                if report.status is RunStatus.YIELDED else {}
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
                    if what == "swap":
                        runner.request_swap(load_scenario(*args))
                    else:
                        getattr(runner, what)(*args)
                except Exception:
                    log.exception("%s failed", what)
                wake.set()

        runner.subscribe(tell)
        send("up", title if isinstance(title, str) else None)
        threading.Thread(target=listen, name="plm-control", daemon=True).start()
        while True:
            report = runner.step()
            if report.status is RunStatus.STOPPED:
                break
            if report.status in WAITING:
                wake.wait(POLL_S)
                wake.clear()
    except Exception as e:
        log.exception("the run failed")
        lines = str(e).strip().splitlines()
        end = ("failed", lines[0] if lines else type(e).__name__)
    for what, close in (("write the last steps", lambda: writer.close(_WRITE_S)),
                        ("close the log", lambda: run_log and run_log.close()),
                        ("keep only the frames that matter", lambda: frames and frames.finalize()),
                        ("delete the others", lambda: cleaner.close(_WRITE_S)),
                        ("detach the backend", lambda: backend and backend.detach())):
        try:
            close()
        except Exception:
            log.exception("could not %s", what)
    send(*end)
    conn.close()


# -- the daemon's end ------------------------------------------------------------

class RunProcess:
    def __init__(self, loaded, spec: RunSpec):
        self.loaded = loaded
        self.title: str | None = None
        self._spec = spec
        self._conn, self._far = multiprocessing.Pipe()
        self._process: multiprocessing.process.BaseProcess | None = None
        self._lock = threading.Condition()
        self._swaps: list = []              # versions asked for, oldest first
        self._listeners: list[Callable[[StepReport], None]] = []
        self._why: dict[str, str] = {}
        self._last: StepReport | None = None

    # -- as a backend: the process holds the real one --------------------------

    def attach(self, target: str) -> None:
        """Start the process and wait until it drives the tab."""
        self._process = multiprocessing.get_context("spawn").Process(
            target=main, args=(self._far, self._spec, target), name="playlikeme-run", daemon=True)
        self._process.start()
        self._far.close()                   # the process has it: its end is now seen here
        self.title = self._receive()[0]

    def detach(self) -> None:
        """The run is over: wait for the process to finish its files and go."""
        if self._process is None:
            return
        self._send("stop", "")
        while True:
            try:
                if not self._conn.poll(_WRITE_S):
                    break
                self._conn.recv()           # steps nobody follows any more, then the end
            except (EOFError, OSError):
                break
        self._process.join(_EXIT_S)
        if self._process.is_alive():
            log.warning("a run's process did not end by itself")
            self._process.terminate()
        self._conn.close()

    # -- as a runner -----------------------------------------------------------

    def step(self) -> StepReport:
        """The next step the run took (it does not wait for this)."""
        report, self._why = self._receive()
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
            self._send("swap", loaded.file)
            if self._last is not None and self._last.status in WAITING:
                self._lock.wait_for(lambda: self.loaded is loaded, _SWAP_S)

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

    def _receive(self) -> list:
        try:
            what, *rest = self._conn.recv()
        except (EOFError, OSError):
            raise RunFailed("the run's process ended unexpectedly") from None
        if what == "failed":
            raise RunFailed(*rest)
        if what == "end":
            raise RunFailed("the run ended without saying why")
        return rest
