# PlayLikeMe - run a scenario as a state machine
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""The runner: identify the state on each new frame, run its events, and
pause with a reason whenever it cannot go on with confidence."""
import random
import threading
from collections import deque
from collections.abc import Callable
from dataclasses import dataclass, field
from enum import StrEnum
from pathlib import Path

import numpy as np

from playlikeme.backends.base import BackendError
from playlikeme.engine.frames import STREAK_MS
from playlikeme.engine.humanize import delay
from playlikeme.engine.incident import IncidentKind, Pause, write_incident
from playlikeme.engine.activity import NoActivity
from playlikeme.engine.decisions import Check, ConditionRecord, EventRecord
from playlikeme.engine.processor import EventProcessor, Firing, Interrupted, NodeError
from playlikeme.engine.trace import Trace
from playlikeme.nodes.core.actions import StopRequest
from playlikeme.engine.values import Values
from playlikeme.frame import Frame
from playlikeme.i18n import t
from playlikeme.nodes.protocol import Verdict
from playlikeme.scenario.launch import at_density
from playlikeme.scenario.run_settings import SETTINGS, own
from playlikeme.scenario.schema import Event


class Mode(StrEnum):
    OBSERVE = "observe"  # perception only, no input
    SAFE = "safe"        # input allowed, irreversible events refused
    LIVE = "live"        # everything


class RunStatus(StrEnum):
    RUNNING = "running"
    EXPECTING = "expecting"
    PAUSED = "paused"        # stopped with an incident
    YIELDED = "yielded"      # the user is using the computer, or (Observe) hides the game; goes on by itself
    HELD = "held"            # paused by the user (hold / resume)
    STOPPED = "stopped"


# How far the writer may fall behind before steps go to it with less
QUEUE_STEPS = 200
QUEUE_BYTES = 100_000_000


@dataclass
class StepReport:
    seq: int
    state: str | None
    fired: list[str] = field(default_factory=list)
    refused: list[tuple[str, str]] = field(default_factory=list)
    status: RunStatus = RunStatus.RUNNING
    pause: Pause | None = None
    incident: Path | None = None
    stop_reason: str = ""
    decisions: list[EventRecord] = field(default_factory=list)
    swapped: bool = False  # a new scenario version took over at the start of this step
    t_ms: int | None = None    # the time its run-log line records (None: not logged)
    frame: str | None = None   # the frame id its run-log line records
    # What an incident's story is told from, recorded as the step ran (templates may be re-cut
    # since, so none of it is worked out again later):
    closest: dict | None = None    # the state the screen came closest to: {state, score, bar}
    clicks: list = field(default_factory=list)   # per fired event, its click point [x, y] or None
    acts: list[dict] = field(default_factory=list)   # every input sent: {event, index, kind, at, to, notches, key}
    would: list[dict] = field(default_factory=list)  # Observe: the inputs it would send, as `acts`
    changed: bool | None = None    # the frame is not the previous step's (None: no previous one)
    before_frame: str | None = None   # turning unknown: the last recognised step's frame, kept now
    version: str | None = None     # the scenario version this step ended on
    shed: bool = False             # its details were let go: the writer was too far behind
    waiting: Pause | None = None   # Observe, yielded: why there is nothing to look at now
    kept_frame: str | None = None  # held or stopped here: what the run saw last, saved for the author to look at


@dataclass
class _Record:
    """A finished step, as the loop leaves it: all that is kept of it is worked out from this."""
    report: StepReport
    now: int
    frame: Frame | None            # the step's new frame (None: it captured none)
    previous: Frame | None         # the step before's
    loaded: object
    state: str | None              # the state the run was in, for trace entries
    values: dict
    warnings: int                  # the trace's count when the step ended
    listeners: list


_FRAMES_KEPT = 5
_UNCHANGED = 1.0  # mean absolute pixel difference below which two frames are the same


_UNKNOWN = "<unknown>"   # the logged state of an unidentified screen


def _differs(prev: Frame | None, frame: Frame) -> bool | None:
    """Whether `frame` is not `prev` (mean absolute pixel difference, as _UNCHANGED);
    None when there is no previous frame."""
    if prev is None:
        return None
    a, b = prev.image, frame.image
    if a.shape != b.shape:
        return True
    return float(np.abs(a.astype(np.int16) - b.astype(np.int16)).mean()) >= _UNCHANGED


def _deciding(records: list[ConditionRecord]) -> ConditionRecord | None:
    """The identify condition that decided a state: the first that did not hold, or, when all
    held, the one nearest its bar. Only conditions with a score and a bar count."""
    scored = [r for r in records if r.score is not None and r.bar is not None]
    failed = [r for r in scored if r.check is not Check.TRUE]
    if failed:
        return failed[0]
    return min(scored, key=lambda r: r.score - r.bar, default=None)


class Runner:
    def __init__(self, loaded, backend, clock, mode: Mode = Mode.LIVE,
                 incidents_dir: Path | None = None, seed: int = 0, activity=None,
                 run_log=None, frame_store=None, writer=None, view=None, given: dict | None = None):
        """`view` ((width, height) in device pixels, density): the size the run keeps to its end, whatever
        version it runs; None: the scenario's own. `given`: this computer's run settings (ms, by name,
        scenario/run_settings.py), above the scenario's in the same way; one not in it is the scenario's.
        `writer` (a store.janitor.Janitor) takes everything a step leaves to be kept or told
        (frames, the log, the listeners), in order, on its own thread, so the
        loop never waits for a disk or a reader. None: all of it is done within the step."""
        self.loaded = loaded
        self.scenario = loaded.scenario
        self.given = dict(given or {})
        self.backend = backend
        self.clock = clock
        self.mode = mode
        self.incidents_dir = incidents_dir
        self.trace = Trace()
        self.values = Values(self.scenario.counters, [c.name for c in self.scenario.collections],
                             self.scenario.flags)
        self.processor = EventProcessor(loaded, self.values, clock, random.Random(seed), self.trace)
        self.view = view
        self.processor.viewport = view and view[0]
        self.status = RunStatus.RUNNING
        self.state: str | None = None
        self.pause: Pause | None = None
        self.frames: deque[Frame] = deque(maxlen=_FRAMES_KEPT)
        self._expect: tuple[str, int, int, str] | None = None  # state, since, timeout, event
        self._unknown_since: int | None = None
        self._last_seq: int | None = None
        self._last_new_ms: int | None = None
        self._repeat: tuple[str, np.ndarray, int] | None = None  # event, frame, count
        self._safe_refused: tuple[str, int] | None = None  # event, consecutive refusals
        self._step_frame: Frame | None = None
        self._hold_until = 0  # no input before this time (an event's delay_after_ms)
        self._recoveries = 0  # on_unknown events run during this unknown spell
        self._needs_fit = True        # lock the tab to the recorded view first
        self._refitted = False        # Observe: locked again by itself since the last frame of the right size
        self._waits_for: str | None = None    # Observe: what the trace last said it waits for
        self.activity = activity or NoActivity()
        self._warned_no_activity = False
        self._resumed_ms: int | None = None   # when the user last pressed continue
        self._control = threading.Lock()
        self._held_reason = ""
        self.stop_reason = ""
        self.run_log = run_log
        if run_log is not None:
            run_log.run_settings = {k: {"ms": self._run_setting(k), "from": "computer" if k in self.given else "scenario"}
                                    for k in SETTINGS}
        self.frame_store = frame_store
        self.writer = writer
        self._behind, self._behind_lock = [0, 0], threading.Lock()   # waiting to be written: steps, bytes of frames
        self._last_state: str | None = None
        self._write_failed = False     # keeping this step's record failed somewhere: a warning
        self._logged_wait: tuple | None = None   # the waiting span the log last wrote
        self._prev_state: str | None = None
        self._this_frame: Frame | None = None
        self._latest: Frame | None = None      # the last frame a step looked at (`latest`)
        self._swap = None              # a version waiting for a safe point
        self._swapped = False          # applied since the last report
        # Trace entry owed by a swap applied off the step thread. Only the latest is
        # kept on purpose: a later swap replaces an earlier one, as in request_swap.
        self._swap_note: str | None = None
        self._stepping = False
        self._step_fid: str | None = None   # the frame id this step's log line carries
        self._warnings_seen = 0
        self._step_mark = 0                     # the frame store's mark before this step
        self._streaks: dict[str, tuple[int, int]] = {}  # name -> (start ms, store mark)
        self._listeners: list[Callable[[StepReport], None]] = []
        self._closest: dict | None = None        # this step's, from _identify
        self._prev_frame: Frame | None = None    # the previous new frame and what its step logged:
        self._prev_kept: str | None = None       # its stored frame id (None: it stored none)

    # -- public -------------------------------------------------------------

    def run(self, max_steps: int) -> list[StepReport]:
        reports = []
        for _ in range(max_steps):
            reports.append(self.step())
            if reports[-1].pause or reports[-1].status is RunStatus.STOPPED:
                break
        return reports

    # -- control (safe to call from another thread) -----------------------

    def hold(self, reason: str = "") -> None:
        with self._control:
            if self.status not in (RunStatus.STOPPED, RunStatus.PAUSED):
                self.status, self._held_reason = RunStatus.HELD, reason

    def resume(self) -> None:
        """Continue after a hold or an incident pause; the screen is identified again."""
        with self._control:
            if self.status in (RunStatus.HELD, RunStatus.PAUSED, RunStatus.YIELDED):
                if self.pause is not None and self.pause.kind is IncidentKind.VIEWPORT_MISMATCH:
                    self._needs_fit = True       # continuing locks the view again
                self.status, self.pause, self._expect = RunStatus.RUNNING, None, None
                self._unknown_since, self._recoveries = None, 0
                self._refitted = False
                self._last_new_ms = self.clock.now_ms()
                # continuing is the user's own word: their touches before it do not hold the
                # run back for the idle wait; a touch after it does
                self._resumed_ms = self.clock.now_ms()

    def stop(self, reason: str = "") -> None:
        with self._control:
            self.status, self.stop_reason = RunStatus.STOPPED, reason
            self.processor.timers.stop()

    def request_swap(self, loaded) -> None:
        """Run `loaded` from the next safe point: the start of a step with no
        transition expected. A stopped, paused or held runner switches at once.
        A later request replaces one that has not been applied yet."""
        with self._control:
            self._swap = loaded
            if (self.status in (RunStatus.PAUSED, RunStatus.HELD, RunStatus.STOPPED)
                    and not self._stepping):
                self._apply_swap(trace=False)  # Trace is written by the stepping thread only

    @property
    def pending_swap(self) -> bool:
        with self._control:
            return self._swap is not None

    def subscribe(self, fn: Callable[[StepReport], None]) -> Callable[[], None]:
        """Call `fn` with every step's report; returns a function that unsubscribes."""
        with self._control:
            self._listeners.append(fn)

        def unsubscribe() -> None:
            with self._control:
                if fn in self._listeners:
                    self._listeners.remove(fn)
        return unsubscribe

    def halted(self) -> bool:
        """Stopped or held from outside: no new input may start."""
        with self._control:
            return self.status in (RunStatus.STOPPED, RunStatus.HELD)

    @property
    def latest(self) -> Frame | None:
        """The last frame a step looked at, from memory: what following the run shows. Most steps save
        none. Safe to read from another thread."""
        return self._latest

    def _set_status(self, status: RunStatus) -> None:
        """Every status change from inside a step goes here: a stop or hold made
        from outside is never overwritten."""
        with self._control:
            if self.status in (RunStatus.STOPPED, RunStatus.HELD):
                return
            self.status = status

    def _run_setting(self, name: str) -> int:
        """This computer's value when it set one, else that of the version the run is on (ms)."""
        return self.given.get(name, own(self.scenario)[name])

    def yield_reason(self, lang: str = "en") -> str:
        return t(getattr(self.activity, "reason_key", "pause.user_active"), lang).format(
            seconds=f"{self._run_setting('resume_after_idle_ms') / 1000:g}")

    def _beside_user(self) -> bool:
        """It observes a game the user is playing. A replay has nobody beside it: it stops where the
        scenario loses its way, for that is what a replay is for."""
        return self.mode is Mode.OBSERVE and not getattr(self.backend, "recording", False)

    def _user_active(self) -> bool:
        idle = self.activity.idle_ms()
        if idle is None:
            if not self._warned_no_activity:
                self._warned_no_activity = True
                self.trace.add(self.clock.now_ms(), self._last_seq or -1, self.state, "no_activity_signal")
            return False
        if self._resumed_ms is not None and idle >= self.clock.now_ms() - self._resumed_ms:
            return False                          # no touch since the user pressed continue
        return idle < self._run_setting("resume_after_idle_ms")

    # -- stepping -----------------------------------------------------------

    def step(self) -> StepReport:
        self._this_frame = None
        with self._control:
            halted = self.status in (RunStatus.PAUSED, RunStatus.HELD, RunStatus.STOPPED)
            if self._swap_note is not None:
                self.trace.add(self.clock.now_ms(), self._seq(), self.state, "swapped",
                               scenario=self._swap_note)
                self._swap_note = None
            if self._swap is not None and (self._expect is None or halted):
                self._apply_swap()
            self._stepping = True
        try:
            report = self._step_core()
        finally:
            with self._control:
                self._stepping = False
        if self._this_frame is not None:
            self._latest = self._this_frame
        with self._control:
            # Cleared only once a report carries it: a step that crashed keeps it.
            report_swapped, self._swapped = self._swapped, False
            listeners = list(self._listeners)
        report.swapped, report.version = report_swapped, self.loaded.version
        if report.status is RunStatus.STOPPED and not report.stop_reason:
            report.stop_reason = self.stop_reason      # stopped from outside while this step ran
        rec = _Record(report, self.clock.now_ms(), self._this_frame,
                      self.processor.previous_frame if self._this_frame is not None else None,
                      self.loaded, self.state, self.values.snapshot(),
                      self.trace.warnings, listeners)
        if self.writer is None:
            self._keep(rec)
            return report
        size = self._shed(rec)
        with self._behind_lock:
            self._behind[0] += 1
            self._behind[1] += size

        def keep() -> None:
            try:
                self._keep(rec)
            finally:
                with self._behind_lock:
                    self._behind[0] -= 1
                    self._behind[1] -= size
        self.writer.submit(keep)
        return report

    def _shed(self, rec: _Record) -> int:
        """The bytes of frame `rec` has the writer hold. When the writer is too far behind, the
        quiet step goes without its decisions and frame:
        never an input, a refusal, a pause, a stop, a change of state or an unknown screen."""
        r, was = rec.report, self._last_state
        self._last_state = r.state
        size = rec.frame.image.nbytes if rec.frame is not None else 0
        steps, held = self._behind
        if steps < QUEUE_STEPS and held + size <= QUEUE_BYTES:
            return size
        if (r.state is None or r.state != was or r.status is not RunStatus.RUNNING or r.fired or r.refused
                or r.pause or r.acts or r.swapped or r.incident):
            return size
        r.decisions, r.shed = [], True
        rec.frame = rec.previous = None
        return 0

    def _keep(self, rec: _Record) -> None:
        """Everything that is kept of a step or told about it. With a writer this runs on its
        thread, after the step, and touches nothing the loop decides on."""
        report = rec.report
        self._step_fid, self._write_failed = None, False
        if self.frame_store is not None and hasattr(self.frame_store, "mark"):
            self._step_mark = self.frame_store.mark()
        if rec.frame is not None:
            report.changed = _differs(rec.previous, rec.frame)
        if self.run_log is not None:
            self._log(rec)
        if report.state is not None:
            self._prev_state = report.state
        elif rec.frame is not None:
            self._prev_state = _UNKNOWN
        for fn in rec.listeners:
            try:
                fn(report)
            except Exception as e:  # a listener must never stop a run
                self._failed(rec, "listener_failed", e)
        self._flag_anomaly(report, rec.frame is not None, rec.now, rec.warnings)

    def _failed(self, rec: _Record, kind: str, e: Exception, text: str | None = None) -> None:
        self._write_failed = True
        self.trace.add(rec.now, rec.report.seq, rec.state, kind, counted=False,
                       error=text or f"{type(e).__name__}: {e}")

    def _streak(self, name: str, on: bool, now: int) -> int | None:
        """Track a run of steps for which `on` holds. None until it has lasted longer
        than STREAK_MS; then the store mark from before its first step."""
        if not on:
            self._streaks.pop(name, None)
            return None
        start, mark = self._streaks.setdefault(name, (now, self._step_mark))
        return mark if now - start > STREAK_MS else None

    def _flag_anomaly(self, report: StepReport, seen: bool | None = None, now: int | None = None,
                      warnings: int | None = None) -> None:
        """Pin the frames around a step that went wrong, by class.

        Blocking (held up the run): a pause (which also writes an incident), an
        incident, or an unidentified screen (not in Observe) or a "did not settle" refusal
        that has outlasted STREAK_MS. Pins the step's frame plus `settings.frames.around_blocking`
        before and after. For a streak the frames pinned run from before the streak's
        first step through the step that flags (every later step of the streak flags
        again, so the pins extend to the count after the streak's end).

        Warning (did not hold up the run): a refusal for any reason but not settling,
        the first step on an unidentified screen (the log warns on it), or
        a warning in the trace. Pins the step's frame plus `settings.frames.around_warning`
        before and after (default 0: only that frame). A near-miss sample is none: a screen
        that resembles another's misses narrowly on every step of a normal run, and its
        crop is kept on its own.

        A step that is both is blocking. A step merely yielded to the user is none."""
        warnings = self.trace.warnings if warnings is None else warnings
        now = self.clock.now_ms() if now is None else now
        warned = warnings != self._warnings_seen or self._write_failed
        self._warnings_seen = warnings
        if self.frame_store is None:
            return
        if seen is None:
            seen = self._this_frame is not None   # steps that captured nothing leave streaks as they are
        marks = []
        new_unknown = False
        if seen:
            # with no states yet an unknown screen is expected, no anomaly
            unknown = report.state is None and bool(self.scenario.states)
            # the first step on an unidentified screen is the one the log warns on (未知畫面);
            # a step waiting for the screen its event expects is not unidentified
            new_unknown = unknown and report.status is RunStatus.RUNNING and "unknown" not in self._streaks
            settle = bool(report.refused) and all(why == "did not settle" for _, why in report.refused)
            marks = [self._streak("unknown", unknown, now), self._streak("settle", settle, now)]
            if self._beside_user():
                marks = []     # nothing is held up, and the user may walk there for hours: only its first step
        marks = [m for m in marks if m is not None]
        if report.pause is not None and "unknown" in self._streaks:
            # a pause on an unknown screen pins the whole unknown spell (the span its incident's
            # story tells), however short it was
            marks.append(self._streaks["unknown"][1])
        other = any(why != "did not settle" for _, why in report.refused)
        blocking = report.pause is not None or report.incident is not None or bool(marks)
        if not (blocking or other or new_unknown or warned):
            return
        keep = self.scenario.settings.frames
        around = keep.around_blocking if blocking else keep.around_warning
        try:
            self.frame_store.flag(self._step_fid, since=min(marks) if marks else None,
                                  around=around)
        except Exception as e:  # keeping frames must never stop a run
            self.trace.add(now, report.seq, report.state, "frame_store_failed",
                           error=f"{type(e).__name__}: {e}")

    def _seq(self) -> int:
        return self._last_seq if self._last_seq is not None else -1

    def _swap_at_arrival(self, state: str) -> None:
        """The safe point inside a step: the screen is identified and nothing is
        expected, and no state event or perception of this step has run yet (global
        trigger events may already have, on the old version). Only for a version with
        the same view: this step's frame was captured for the current one, so a
        version with another view waits for the next step start, which fits the
        view before it captures."""
        with self._control:
            new = self._swap.scenario if self._swap is not None else None
            if (new is not None and self._expect is None and state in new.states
                    and self._view(new) == self._view()):
                self._apply_swap()

    def _apply_swap(self, trace: bool = True) -> None:
        """Replace the scenario at a safe point (the caller holds the control lock).
        Counters, collections and flags declared in both versions keep their
        values; cooldowns of events in both versions carry over. Timers and
        node memory are keyed by node and start afresh."""
        loaded, self._swap = self._swap, None
        scenario = loaded.scenario
        old_values, old = self.values, self.processor
        values = Values(scenario.counters, [c.name for c in scenario.collections], scenario.flags)
        for c in scenario.counters:
            try:
                values.set(c.name, old_values.get(c.name))
            except KeyError:
                pass
        for c in scenario.collections:
            try:
                values.collection(c.name).extend(old_values.collection(c.name))
            except KeyError:
                pass
        for f in scenario.flags:
            try:
                values.set_flag(f.name, old_values.flag(f.name))
            except KeyError:
                pass
        processor = EventProcessor(loaded, values, self.clock, old.rng, self.trace)
        processor.viewport = old.viewport
        processor.previous_frame, processor.input_frame = old.previous_frame, old.input_frame
        processor.state = old.state
        # This step's records so far (interrupts, identification) stay with its report.
        processor.evidence, processor.decisions = old.evidence, old.decisions
        ids = {e.id for e in scenario.global_events} | {e.id for e in scenario.on_unknown}
        for st in scenario.states.values():
            ids |= {e.id for e in st.events}
        processor.keep_cooldowns({k: v for k, v in old.last_fired().items() if k in ids})
        old.timers.stop()
        if self.status is RunStatus.STOPPED:
            processor.timers.stop()
        if self._view(scenario) != self._view():
            self._needs_fit = True
        self.loaded, self.scenario, self.values, self.processor = loaded, scenario, values, processor
        if self.state not in scenario.states:
            self.state = None
        self._swapped = True
        if trace:
            self.trace.add(self.clock.now_ms(), self._seq(), self.state, "swapped",
                           scenario=scenario.id)
        else:
            self._swap_note = scenario.id

    def _log(self, rec: _Record) -> None:
        """Arrival-step reports (swapped) may carry decisions of global events
        evaluated on the old version. Screen events skipped during a hold, pause
        or yield are absent from decisions, not marked not_reached. A held, paused
        or yielded run is polled while it waits: only the first line of each waiting
        span is written (the next line, running or stopped, ends it), so a long
        wait is two lines, not one per poll."""
        report = rec.report
        if report.status in (RunStatus.HELD, RunStatus.PAUSED, RunStatus.YIELDED) and not report.swapped:
            why = report.pause or report.waiting
            span = (report.status, None if why is None else (str(why.kind), why.key),
                    report.stop_reason)
            if span == self._logged_wait:
                return
            self._logged_wait = span
        else:
            self._logged_wait = None
        frame_id = None
        turning_unknown = (report.state is None and rec.frame is not None
                           and self._prev_state not in (None, _UNKNOWN))
        if (turning_unknown and self.frame_store is not None and self._prev_frame is not None
                and self._prev_kept is None):
            # the last recognised step stored no frame of its own: keep it now, as the head of
            # the span an incident's story starts from
            try:
                report.before_frame = self.frame_store.put(self._prev_frame, self._prev_state)
            except Exception as e:
                self._failed(rec, "frame_store_failed", e)
        elif turning_unknown:
            report.before_frame = self._prev_kept
        if (self.frame_store is not None and rec.frame is not None
                and (report.fired or report.refused or report.pause
                     or (report.state or _UNKNOWN) != self._prev_state
                     or (report.state is None and report.changed))):
            try:
                frame_id = self.frame_store.put(rec.frame, report.state)
            except Exception as e:  # cv2.error and the like: the step already acted
                self._failed(rec, "frame_store_failed", e)
        if frame_id is None and report.status in (RunStatus.HELD, RunStatus.STOPPED):
            report.kept_frame = self._keep_seen(rec)
        self._step_fid = frame_id
        if rec.frame is not None:
            self._prev_frame, self._prev_kept = rec.frame, frame_id
        self._prev_kept = self._prev_kept or report.kept_frame
        report.t_ms, report.frame = rec.now, frame_id   # what listeners publish
        try:
            self.run_log.append(report, report.t_ms, frame_id,
                                      rec.values, report.version, str(self.mode))
        except Exception as e:  # logging must never stop a run
            self._failed(rec, "run_log_failed", e)

    def _keep_seen(self, rec: _Record) -> str | None:
        """The author held or stopped the run: what it saw last is saved if no step saved it, for them
        to look at. It is no step's own frame. Its id, or None when nothing was saved."""
        frame = rec.frame or self._prev_frame
        if (self.frame_store is None or frame is None or frame.seq != rec.report.seq
                or rec.frame is None and self._prev_kept is not None):
            return None    # (another seq: the last step's frame was let go, and this one is older)
        state = rec.report.state if rec.frame is not None else None if self._prev_state == _UNKNOWN else self._prev_state
        try:
            return self.frame_store.put(frame, state)
        except Exception as e:
            self._failed(rec, "frame_store_failed", e)
            return None

    def _step_core(self) -> StepReport:
        seq = self._last_seq if self._last_seq is not None else -1
        if self.status is RunStatus.PAUSED:
            return StepReport(seq, None, status=RunStatus.PAUSED, pause=self.pause)
        if self.status in (RunStatus.HELD, RunStatus.STOPPED):
            return StepReport(seq, None, status=self.status, stop_reason=self.stop_reason)
        if self.status is RunStatus.YIELDED and self._beside_user():
            self._set_status(RunStatus.RUNNING)      # it looks again at every step, whatever the user does
        elif self.status is RunStatus.YIELDED:
            if self._user_active():
                return StepReport(seq, None, status=RunStatus.YIELDED)
            self.status, self._expect, self._unknown_since = RunStatus.RUNNING, None, None
            self._recoveries = 0
            self._last_new_ms = self.clock.now_ms()
            self.trace.add(self.clock.now_ms(), seq, self.state, "resumed_after_idle")
        report = StepReport(seq, None)
        self.processor.evidence = []
        self.processor.decisions = []
        try:
            return self._step(report)
        except NodeError as e:
            return self._pause(report, IncidentKind.NODE_ERROR, "pause.node_error",
                               node=e.node_id, error=e.said)
        finally:
            report.decisions = list(self.processor.decisions)

    # -- one step -----------------------------------------------------------

    def _step(self, report: StepReport) -> StepReport:
        if self._needs_fit and hasattr(self.backend, "fix_view"):
            self._needs_fit = False
            self.view = at_density(self.view, getattr(self.backend, "dpr", None))
            self.processor.viewport = self.view and self.view[0]
            (vw, vh), scale = self._view()
            try:
                fitted = self.backend.fix_view(vw, vh, scale)
            except BackendError:
                fitted = False
            self.trace.add(self.clock.now_ms(), report.seq, self.state, "fix_view",
                           size=f"{vw}x{vh}", scale=scale, ok=fitted)
            if not fitted and not self._refitted:
                # Without a declared scale the lock used today's density, which may
                # not be the one the scenario was made at, or draw its size at all.
                key = "pause.viewport_unfit" if scale else "pause.viewport_unfit_no_scale"
                return self._pause(report, IncidentKind.VIEWPORT_MISMATCH, key, w=vw, h=vh)
        try:
            frame = self.backend.capture()
        except BackendError as e:
            look = self._pause if e.gone else self._cannot_look      # a closed tab never comes back by itself
            return look(report, IncidentKind.CAPTURE_STALLED, "pause.capture_failed", error=str(e))
        report.seq = frame.seq
        now = self.clock.now_ms()
        if frame.seq == self._last_seq:
            # No new frame: nothing to decide on. Only the stall clock runs.
            report.state, report.status = self.state, self.status
            if now - self._last_new_ms >= self._run_setting("frame_stall_ms"):
                return self._cannot_look(report, IncidentKind.CAPTURE_STALLED, "pause.capture_stalled",
                                         seconds=f"{(now - self._last_new_ms) / 1000:.1f}")
            return report
        self._last_seq, self._last_new_ms = frame.seq, now
        self.frames.append(frame)
        # Nodes compare against the previous step's frame (not re-verification frames).
        self.processor.previous_frame, self._step_frame = self._step_frame, frame
        self._this_frame = frame
        if not self._viewport_ok(frame):
            w, h = frame.size
            vw, vh = self._view()[0]
            return self._cannot_look(report, IncidentKind.VIEWPORT_MISMATCH, "pause.viewport_mismatch",
                                     w=w, h=h, vw=vw, vh=vh)
        self._refitted = False
        if self._waits_for is not None:
            self._waits_for = None
            self.trace.add(now, frame.seq, self.state, "sees_again")

        # Interrupts first: a global screen event that runs ends this step.
        self.processor.state = self.state
        if self._run_events(self.scenario.global_events, frame, report, interrupt=True):
            report.status = self.status
            return report

        state, key, args = self._identify(frame, closest=True)
        report.state, report.closest = state, self._closest
        if state is not None:
            self.state = state
            self._unknown_since = None
            self._recoveries = 0

        if self.status is RunStatus.EXPECTING:
            target, since, timeout, event_id, on_timeout = self._expect
            if state == target:
                self.status, self._expect = RunStatus.RUNNING, None
                self.trace.add(now, frame.seq, state, "arrived")
            elif now - since > timeout and on_timeout == "continue":
                self.status, self._expect = RunStatus.RUNNING, None
                self.trace.add(now, frame.seq, state, "timeout_continue", event=event_id, expected=target)
            elif now - since > timeout:
                return self._pause(report, IncidentKind.TRANSITION_TIMEOUT,
                                   "pause.transition_timeout", event=event_id,
                                   seconds=f"{timeout / 1000:g}", state=target)
            else:
                report.status = self.status
                return report

        if state is not None:
            self._swap_at_arrival(state)

        if state is None and now < self._hold_until:
            # Input is held (delay_after_ms): nothing could have dismissed this
            # screen yet, so the unknown-screen clock does not run.
            self._unknown_since = None
            self.trace.add(now, frame.seq, None, "unknown_while_holding", why=key)
            return report
        if state is None:
            if self._unknown_since is None:
                self._unknown_since = now
            self.trace.add(now, frame.seq, None, "unknown", why=key)
            # Beside the user it only watches: they walk where the scenario does not know its way, and
            # seeing that is what they run it for (with no states yet, every screen is unknown)
            if (self.scenario.states and not self._beside_user()
                    and now - self._unknown_since >= self._run_setting("unknown_grace_ms")):
                if self._recoveries:
                    key, args = "pause.unknown_after_recovery", {"count": self._recoveries}
                return self._pause(report, IncidentKind.UNKNOWN_STATE, key, **args)
            attempts_left = self._recoveries < self.scenario.settings.max_recovery_attempts
            if self.scenario.on_unknown and attempts_left:
                if self._run_events(self.scenario.on_unknown, frame, report, interrupt=True):
                    self._recoveries += 1
                report.status = self.status
            return report

        self.processor.state = state
        seed = self.processor.perceive(self.scenario.states[state].perceive, frame)
        self._run_events(self.scenario.states[state].events, frame, report, interrupt=False, seed=seed)
        report.status = self.status
        return report

    # -- internals ----------------------------------------------------------

    def _cannot_look(self, report: StepReport, kind: IncidentKind, key: str, **args) -> StepReport:
        """The step has no picture to go by (`key` says why). A run that acts pauses. One that observes
        beside the user sends no input, and they switch windows, minimise and zoom all the time: it
        waits, with no incident, looks again at every step and goes on by itself."""
        zoomed = kind is IncidentKind.VIEWPORT_MISMATCH
        if not self._beside_user() or zoomed and not hasattr(self.backend, "fix_view"):
            return self._pause(report, kind, key, **args)
        if zoomed:      # set back once, not again and again under the user's hands
            self._needs_fit, self._refitted = not self._refitted, True
        self._set_status(RunStatus.YIELDED)
        self._unknown_since = None
        report.status, report.waiting = self.status, Pause(kind, "wait.look")
        if self._waits_for != key:
            self._waits_for = key
            self.trace.add(self.clock.now_ms(), report.seq, self.state, "waits", why=key, **args)
        return report

    def _viewport_ok(self, frame: Frame) -> bool:
        return frame.size == self._view()[0]

    def _view(self, scenario=None) -> tuple[tuple[int, int], float | None]:
        """The size and density the tab is locked to: the run's own, else those of `scenario` (the one
        running)."""
        s = scenario or self.scenario
        return self.view or (tuple(s.viewport), s.scale)

    def _identify(self, frame: Frame, closest: bool = False) -> tuple[str | None, str, dict]:
        """With `closest`, also keeps in `_closest` the state the frame came closest to, by the
        score of each state's deciding identify condition against its bar."""
        matched, best = [], None
        for name, st in self.scenario.states.items():
            rec: list[ConditionRecord] | None = [] if closest else None
            if self.processor.evaluate_refs(st.identify, frame, record=rec)[0] is Verdict.TRUE:
                matched.append(name)
            c = _deciding(rec) if rec else None
            if c is not None and (best is None or c.score - c.bar > best[1].score - best[1].bar):
                best = (name, c)
        if closest:
            self._closest = None if best is None else {
                "state": best[0], "score": round(best[1].score, 4), "bar": round(best[1].bar, 4)}
        if len(matched) == 1:
            return matched[0], "", {}
        if not matched:
            return None, "pause.unknown_state", {}
        return None, "pause.ambiguous_state", {"states": ", ".join(matched)}

    def _run_events(self, events: list[Event], frame: Frame, report: StepReport,
                    interrupt: bool, seed: dict | None = None) -> bool:
        """Triggers, then screen events. True if a screen event ran (or would run)."""
        if self.clock.now_ms() < self._hold_until:
            return False  # holding input after an event's delay_after_ms
        ran_screen = False
        for kind in ("trigger", "screen"):
            for firing in self.processor.select(events, frame, type=kind, seed=seed):
                if self._apply(firing, frame, report) and kind == "screen":
                    ran_screen = True
                if self.status is not RunStatus.RUNNING:
                    return True
            if interrupt and ran_screen:
                return True
        return ran_screen

    def _apply(self, firing: Firing, frame: Frame, report: StepReport) -> bool:
        now = self.clock.now_ms()
        if self.halted():
            return False
        if self.mode is Mode.OBSERVE:
            self.trace.add(now, frame.seq, self.state, "would_fire", event=firing.event_id)
            report.would.extend(self.processor.suggest(firing, frame))
            return True
        if self._user_active():
            return self._yield(frame, report)
        if firing.irreversible:
            if self.mode is Mode.SAFE:
                self._refuse(firing, frame, report, "safe mode")
                same = self._safe_refused and self._safe_refused[0] == firing.event_id
                count = self._safe_refused[1] + 1 if same else 1
                self._safe_refused = (firing.event_id, count)
                if count >= self.scenario.limits.stuck_repeats:
                    self._pause(report, IncidentKind.SAFE_MODE_REFUSED, "pause.safe_mode_refused",
                                event=firing.event_id)
                return False
            checked = self._reverify(firing, frame, report)
            if checked is None or self.halted():
                return False
            firing, frame = checked
        checkpoint, before = self.values.checkpoint(), len(report.acts)
        try:
            results = self.processor.execute(
                firing, frame, self.backend,
                may_act=lambda: not self.halted() and not self._user_active(), sent=report.acts)
        except Interrupted:
            self.values.restore(checkpoint)       # an interrupted event leaves no trace
            if self.halted():
                return False
            return self._yield(frame, report)
        finally:
            if len(report.acts) > before:       # also an event that then failed or was interrupted
                self.processor.input_frame = frame
        if any(r.verdict is not Verdict.TRUE for r in results):
            return self._refuse(firing, frame, report, "action failed")
        stop = next((r.value for r in results if isinstance(r.value, StopRequest)), None)
        at = next(([int(r.position.x), int(r.position.y)] for r in results if r.position is not None), None)
        if stop is not None:
            reason = t(stop.reason, "en") if stop.reason.startswith("stop.") else stop.reason
            report.fired.append(firing.event_id)
            report.clicks.append(at)
            self.trace.add(now, frame.seq, self.state, "stop", event=firing.event_id, reason=reason)
            self.stop(reason)
            report.status, report.stop_reason = RunStatus.STOPPED, reason
            return True
        report.fired.append(firing.event_id)
        report.clicks.append(at)
        self._safe_refused = None
        hold = delay(firing.event.delay_after_ms, self.scenario.settings.humanize, self.processor.rng)
        if hold:
            self._hold_until = self.clock.now_ms() + hold
        self.trace.add(now, frame.seq, self.state, "fire", event=firing.event_id)
        if firing.event.expect:
            e = firing.event.expect
            self._set_status(RunStatus.EXPECTING)
            self._expect = (e.state, now, e.timeout_ms, firing.event_id, e.on_timeout)
        self._check_stuck(firing.event_id, frame, report)
        return True

    def _reverify(self, firing: Firing, frame: Frame, report: StepReport
                  ) -> tuple[Firing, Frame] | None:
        """Re-check an irreversible event on a newer frame of the same screen.
        With settle_ms, keep taking fresh frames until the event holds or the
        time runs out (a value that is drawn late); without it, one fresh frame."""
        settle = firing.event.settle_ms
        start, last, why = self.clock.now_ms(), frame, ""
        tries = 0
        while True:
            tries += 1
            try:
                fresh = self.backend.capture()
            except BackendError:
                fresh = None
            if fresh is None or fresh.seq <= last.seq:
                why = "no fresh frame"
            else:
                self.frames.append(fresh)
                self._last_seq, self._last_new_ms = fresh.seq, self.clock.now_ms()
                last = fresh
                if not self._viewport_ok(fresh) or self._identify(fresh)[0] != self.state:
                    why = "screen changed"
                else:
                    state_def = self.scenario.states.get(self.state)
                    in_state = state_def is not None and firing.event in state_def.events
                    seed = self.processor.perceive(state_def.perceive, fresh) if in_state else None
                    verdict, results = self.processor.evaluate(firing.event, fresh, seed)
                    if verdict is Verdict.TRUE:
                        return Firing(firing.event_id, firing.event, results, True), fresh
                    why = "precondition changed"
            # Bounded by the clock, and by a count in case the clock does not move.
            if settle <= 0 or self.clock.now_ms() - start >= settle or tries > settle // 20 + 1:
                break
        self._refuse(firing, last, report, "did not settle" if settle > 0 else why,
                     **({"last_cause": why} if settle > 0 else {}))
        return None

    def _yield(self, frame: Frame, report: StepReport) -> bool:
        self._set_status(RunStatus.YIELDED)
        report.status = self.status
        self.trace.add(self.clock.now_ms(), frame.seq, self.state, "yielded")
        return False

    def _refuse(self, firing: Firing, frame: Frame, report: StepReport, why: str, **detail) -> bool:
        report.refused.append((firing.event_id, why))
        self.trace.add(self.clock.now_ms(), frame.seq, self.state, "refuse",
                       event=firing.event_id, why=why, **detail)
        return False

    def _check_stuck(self, event_id: str, frame: Frame, report: StepReport) -> None:
        img = frame.image.astype(np.int16)
        if (self._repeat and self._repeat[0] == event_id
                and float(np.abs(img - self._repeat[1]).mean()) < _UNCHANGED):
            count = self._repeat[2] + 1
        else:
            count = 1
        self._repeat = (event_id, img, count)
        if count >= self.scenario.limits.stuck_repeats:
            self._pause(report, IncidentKind.STUCK, "pause.stuck", event=event_id, count=count)

    def _run_id(self) -> str | None:
        """The run by its log's folder name; a run without a log has none."""
        path = getattr(self.run_log, "path", None)
        return Path(path).parent.name if path is not None else None

    def _incident_taken(self, name: str) -> bool:
        """Whether another run of the scenario keeps an incident folder `name`: a run's incidents are
        in its folder (`runs/NNNN/incidents/`), and their names are unique among the scenario's runs."""
        path = getattr(self.run_log, "path", None)
        if path is None:
            return False
        runs = Path(path).parent.parent
        try:
            return any((r / "incidents" / name).exists() for r in runs.iterdir())
        except OSError:
            return False

    def _pause(self, report: StepReport, kind: IncidentKind, key: str, **args) -> StepReport:
        with self._control:
            if self.status is RunStatus.STOPPED:
                report.status = self.status
                return report
            self.status = RunStatus.PAUSED
        self.pause = Pause(kind, key, args)
        self.trace.add(self.clock.now_ms(), report.seq, self.state, "pause",
                       incident=str(kind), reason=self.pause.reason)
        report.status, report.pause = self.status, self.pause
        if self.incidents_dir is not None:
            try:
                report.incident = write_incident(
                    self.incidents_dir, scenario=self.loaded, pause=self.pause, mode=self.mode,
                    state=self.state, expected=self._expect[0] if self._expect else None,
                    frames=list(self.frames), trace=self.trace.entries(),
                    evidence=self.processor.evidence, values=self.values.snapshot(),
                    run=self._run_id(), taken=self._incident_taken)
            except OSError as e:
                # The pause stands even when its bundle cannot be written.
                self.trace.add(self.clock.now_ms(), report.seq, self.state, "incident_failed",
                               error=str(e))
        return report
