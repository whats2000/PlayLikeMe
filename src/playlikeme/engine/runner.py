# PlayLikeMe - run a scenario as a state machine
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""The runner: identify the state on each frame, run its events, and pause
with a reason whenever it cannot go on with confidence."""
import random
from collections import deque
from dataclasses import dataclass, field
from enum import StrEnum
from pathlib import Path

import numpy as np

from playlikeme.backends.base import BackendError
from playlikeme.engine.incident import IncidentKind, Pause, write_incident
from playlikeme.engine.processor import EventProcessor, Firing
from playlikeme.engine.trace import Trace
from playlikeme.engine.values import Values
from playlikeme.frame import Frame
from playlikeme.nodes.protocol import Verdict
from playlikeme.scenario.schema import Event


class Mode(StrEnum):
    OBSERVE = "observe"  # perception only, no input
    SAFE = "safe"        # input allowed, irreversible events refused
    LIVE = "live"        # everything


class RunStatus(StrEnum):
    RUNNING = "running"
    EXPECTING = "expecting"
    PAUSED = "paused"


@dataclass
class StepReport:
    seq: int
    state: str | None
    fired: list[str] = field(default_factory=list)
    refused: list[tuple[str, str]] = field(default_factory=list)
    status: RunStatus = RunStatus.RUNNING
    pause: Pause | None = None
    incident: Path | None = None


_FRAMES_KEPT = 5
_UNCHANGED = 1.0  # mean absolute pixel difference below which two frames are the same


class Runner:
    def __init__(self, loaded, backend, clock, mode: Mode = Mode.LIVE,
                 incidents_dir: Path | None = None, seed: int = 0):
        self.loaded = loaded
        self.scenario = loaded.scenario
        self.backend = backend
        self.clock = clock
        self.mode = mode
        self.incidents_dir = incidents_dir
        self.trace = Trace()
        self.values = Values(self.scenario.counters)
        self.processor = EventProcessor(loaded, self.values, clock, random.Random(seed), self.trace)
        self.status = RunStatus.RUNNING
        self.state: str | None = None
        self.pause: Pause | None = None
        self.frames: deque[Frame] = deque(maxlen=_FRAMES_KEPT)
        self._expect: tuple[str, int, int, str] | None = None  # state, since, timeout, event
        self._unknown_since: int | None = None
        self._last_seq: int | None = None
        self._last_new_ms: int | None = None
        self._repeat: tuple[str, np.ndarray, int] | None = None  # event, frame, count

    # -- public -------------------------------------------------------------

    def run(self, max_steps: int) -> list[StepReport]:
        reports = []
        for _ in range(max_steps):
            reports.append(self.step())
            if reports[-1].pause:
                break
        return reports

    def step(self) -> StepReport:
        if self.status is RunStatus.PAUSED:
            return StepReport(self._last_seq or -1, None, status=RunStatus.PAUSED, pause=self.pause)
        try:
            frame = self.backend.capture()
        except BackendError as e:
            return self._pause(StepReport(self._last_seq or -1, None), IncidentKind.CAPTURE_STALLED,
                               f"The game view could not be captured: {e}.")
        report = StepReport(frame.seq, None)
        self.processor.evidence = []
        now = self.clock.now_ms()
        self.frames.append(frame)
        if frame.seq != self._last_seq:
            self._last_seq, self._last_new_ms = frame.seq, now
        elif now - self._last_new_ms >= self.scenario.limits.frame_stall_ms:
            secs = (now - self._last_new_ms) / 1000
            return self._pause(report, IncidentKind.CAPTURE_STALLED,
                               f"No new frame has arrived for {secs:.1f} s; the game may be frozen or hidden.")
        w, h = frame.size
        vw, vh = self.scenario.viewport
        if (w, h) != (vw, vh):
            return self._pause(report, IncidentKind.VIEWPORT_MISMATCH,
                               f"The game view is {w}x{h} but the scenario was built at {vw}x{vh}.")

        # Interrupts first: a global screen event that runs ends this step.
        self.processor.state = self.state
        if self._run_events(self.scenario.global_events, frame, report, interrupt=True):
            report.status = self.status
            return report

        state, why = self._identify(frame)
        report.state = state
        if state is not None:
            self.state = state
            self._unknown_since = None

        if self.status is RunStatus.EXPECTING:
            target, since, timeout, event_id = self._expect
            if state == target:
                self.status, self._expect = RunStatus.RUNNING, None
                self.trace.add(now, frame.seq, state, "arrived")
            elif now - since > timeout:
                return self._pause(report, IncidentKind.TRANSITION_TIMEOUT,
                                   f"After {event_id}, waited {timeout / 1000:g} s for {target}, "
                                   f"but it did not appear.")
            else:
                report.status = self.status
                return report

        if state is None:
            if self._unknown_since is None:
                self._unknown_since = now
            self.trace.add(now, frame.seq, None, "unknown", why=why)
            if now - self._unknown_since >= self.scenario.limits.unknown_grace_ms:
                return self._pause(report, IncidentKind.UNKNOWN_STATE, why)
            return report

        self.processor.state = state
        self._run_events(self.scenario.states[state].events, frame, report, interrupt=False)
        report.status = self.status
        return report

    # -- internals ----------------------------------------------------------

    def _identify(self, frame: Frame) -> tuple[str | None, str]:
        matched = [name for name, st in self.scenario.states.items()
                   if self.processor.evaluate_refs(st.identify, frame)[0] is Verdict.TRUE]
        if len(matched) == 1:
            return matched[0], ""
        if not matched:
            return None, "The game showed a screen this scenario does not know."
        return None, (f"The screen matched {' and '.join(matched)}, "
                      f"so the scenario cannot tell where it is.")

    def _run_events(self, events: list[Event], frame: Frame, report: StepReport,
                    interrupt: bool) -> bool:
        """Triggers, then screen events. True if a screen event ran (or would run)."""
        ran_screen = False
        for kind in ("trigger", "screen"):
            for firing in self.processor.select(events, frame, type=kind):
                if self._apply(firing, frame, report) and kind == "screen":
                    ran_screen = True
                if self.status is not RunStatus.RUNNING:
                    return True
            if interrupt and ran_screen:
                return True
        return ran_screen

    def _apply(self, firing: Firing, frame: Frame, report: StepReport) -> bool:
        now = self.clock.now_ms()
        if self.mode is Mode.OBSERVE:
            self.trace.add(now, frame.seq, self.state, "would_fire", event=firing.event_id)
            return True
        if firing.irreversible:
            if self.mode is Mode.SAFE:
                return self._refuse(firing, frame, report, "safe mode")
            try:
                fresh = self.backend.capture()
            except BackendError:
                return self._refuse(firing, frame, report, "precondition changed")
            self.frames.append(fresh)
            verdict, results = self.processor.evaluate(firing.event, fresh)
            if verdict is not Verdict.TRUE:
                return self._refuse(firing, fresh, report, "precondition changed")
            firing = Firing(firing.event_id, firing.event, results, True)
            frame = fresh
        self.processor.execute(firing, frame, self.backend)
        report.fired.append(firing.event_id)
        self.trace.add(now, frame.seq, self.state, "fire", event=firing.event_id)
        if firing.event.expect:
            e = firing.event.expect
            self.status = RunStatus.EXPECTING
            self._expect = (e.state, now, e.timeout_ms, firing.event_id)
        self._check_stuck(firing.event_id, frame, report)
        return True

    def _refuse(self, firing: Firing, frame: Frame, report: StepReport, why: str) -> bool:
        report.refused.append((firing.event_id, why))
        self.trace.add(self.clock.now_ms(), frame.seq, self.state, "refuse",
                       event=firing.event_id, why=why)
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
            self._pause(report, IncidentKind.STUCK,
                        f"{event_id} ran {count} times in a row but the screen did not change.")

    def _pause(self, report: StepReport, kind: IncidentKind, reason: str) -> StepReport:
        self.status = RunStatus.PAUSED
        self.pause = Pause(kind, reason)
        self.trace.add(self.clock.now_ms(), report.seq, self.state, "pause",
                       incident=str(kind), reason=reason)
        report.status, report.pause = self.status, self.pause
        if self.incidents_dir is not None:
            report.incident = write_incident(
                self.incidents_dir, scenario=self.loaded, pause=self.pause, mode=self.mode,
                state=self.state, expected=self._expect[0] if self._expect else None,
                frames=list(self.frames), trace=self.trace.entries(),
                evidence=self.processor.evidence, values=self.values.snapshot())
        return report
