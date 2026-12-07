# PlayLikeMe - evaluate a state's events on one frame
# Copyright (C) 2026 whats2000
#
# Adapted from Klick'r (Smart AutoClicker)
#   https://github.com/Nain57/Smart-AutoClicker
#   core/smart/processing/src/main/java/com/buzbuz/smartautoclicker/core/processing/data/processor/ScenarioProcessor.kt, commit 699bff818519bc418addb7f0bdad5fbfb6c3f720
#   Copyright (C) 2024 Kevin Buzeau
#
# Adapted from Klick'r (Smart AutoClicker)
#   https://github.com/Nain57/Smart-AutoClicker
#   core/smart/processing/src/main/java/com/buzbuz/smartautoclicker/core/processing/data/processor/ConditionsVerifier.kt, commit 699bff818519bc418addb7f0bdad5fbfb6c3f720
#   Copyright (C) 2024 Kevin Buzeau
#
# Changes (2026-12-06): ported from Kotlin to Python; conditions are nodes
#   with tri-state verdicts and UNKNOWN never fires; evaluation and execution
#   split so the runner can apply modes and re-verify irreversible events;
#   held gestures, broadcasts, toggle-event actions and scaling dropped;
#   timers are ported separately (engine/timers.py).
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""Per-frame event evaluation, following Klick'r's processor: trigger events
before screen events, each list in order, AND/OR short-circuit, a cooldown
per event, and a fired screen event ends the screen list unless it keeps
detecting."""
import random
from dataclasses import dataclass, field
from time import perf_counter

from playlikeme.engine.timers import Timers, TimerSlot
from playlikeme.engine.trace import Trace
from playlikeme.frame import Frame
from playlikeme.nodes.protocol import Effect, EffectNotDeclared, Kind, NodeContext, Result, Verdict
from playlikeme.nodes.registry import resolve
from playlikeme.scenario.schema import Event, NodeRef


class Interrupted(Exception):
    """An event's actions stopped before the next one (the user took over)."""


class NodeError(Exception):
    """A node raised instead of returning a result."""

    def __init__(self, node_id: str, error: Exception):
        super().__init__(f"{node_id}: {error}")
        self.node_id, self.error = node_id, error


@dataclass
class Firing:
    event_id: str
    event: Event
    results: dict[str, Result] = field(default_factory=dict)
    irreversible: bool = False


class EventProcessor:
    def __init__(self, loaded, values, clock, rng: random.Random, trace: Trace | None = None):
        self.loaded = loaded
        self.values = values
        self.clock = clock
        self.rng = rng
        self.trace = trace or Trace()
        self.state: str | None = None   # for trace entries only
        self._last_fired: dict[str, int] = {}
        self._memory: dict[int, dict] = {}   # per node ref, e.g. a match's last position
        self.previous_frame: Frame | None = None   # set by the runner each step
        self.timers = Timers()
        self.timers.start(self._timer_refs(), clock.now_ms())   # as Klick'r: when processing starts
        self.evidence: list = []  # every node's evidence since the runner last cleared it

    # -- conditions ---------------------------------------------------------

    def _local_now(self):
        local = getattr(self.clock, "local_now", None)
        return local() if local is not None else None

    def run_node(self, ref: NodeRef, frame: Frame | None, results: dict[str, Result],
                 backend=None, item=None) -> Result:
        cls = resolve(ref.node, ref.major)

        def run_child(child_ref: NodeRef, child_item, scope=None) -> Result:
            child = resolve(child_ref.node, child_ref.major)
            if Effect.SEND_INPUT in child.spec.effects or not child.spec.effects <= cls.spec.effects:
                raise EffectNotDeclared(f"{child.spec.id} may not run under {cls.spec.id}")
            return self.run_node(child_ref, frame, results if scope is None else scope, item=child_item)

        ctx = NodeContext(cls.spec, frame, self.loaded.templates, self.values, results,
                          backend=backend, rng=self.rng,
                          viewport=tuple(self.loaded.scenario.viewport),
                          memory=self._memory.setdefault(id(ref), {}),
                          item=item, run_child=run_child, previous_frame=self.previous_frame,
                          humanize=self.loaded.scenario.settings.humanize,
                          timer=TimerSlot(self.timers, id(ref), self.clock.now_ms()),
                          local_now=self._local_now())
        start = perf_counter()
        try:
            result = cls().run(ctx, self.loaded.params_for(ref))
        except Exception as e:
            raise NodeError(cls.spec.id, e) from e
        elapsed_ms = (perf_counter() - start) * 1000
        self.evidence.extend(result.evidence)
        if elapsed_ms > cls.spec.budget_ms:
            self.trace.add(self.clock.now_ms(), frame.seq if frame else -1, self.state, "budget",
                           node=cls.spec.id, ms=round(elapsed_ms, 1), budget_ms=cls.spec.budget_ms)
        return result

    def _timer_refs(self) -> dict[int, int]:
        s = self.loaded.scenario
        events = [e for st in s.states.values() for e in st.events] + list(s.global_events) + \
            list(s.on_unknown)
        return {id(ref): self.loaded.params_for(ref).every_ms
                for e in events for ref in e.conditions if ref.node == "core.timer"}

    def perceive(self, refs: list[NodeRef], frame: Frame) -> dict[str, Result]:
        """Run a state's perception once. Nothing stops it: an UNKNOWN here is
        only a result, and the events that read it end on it."""
        results: dict[str, Result] = {}
        for ref in refs:
            results[ref.as_] = self.run_node(ref, frame, results)
        return results

    def evaluate(self, event: Event, frame: Frame, seed: dict[str, Result] | None = None
                 ) -> tuple[Verdict, dict[str, Result]]:
        """Conditions only. AND: all TRUE, except a perception FALSE that a later
        condition reads (see evaluate_refs). OR: any TRUE. UNKNOWN is never TRUE."""
        return self.evaluate_refs(event.conditions, frame, event.operator, seed)

    def evaluate_refs(self, refs: list[NodeRef], frame: Frame, operator: str = "and",
                      seed: dict[str, Result] | None = None) -> tuple[Verdict, dict[str, Result]]:
        """A perception node's FALSE ("no item qualifies") ends an AND chain like
        any FALSE, unless a later condition in the same list reads that result
        (result.<as>): then the chain goes on and that condition decides.
        UNKNOWN always ends the chain."""
        results: dict[str, Result] = dict(seed or {})
        unknown = False
        for i, ref in enumerate(refs):
            r = self.run_node(ref, frame, results)
            results[ref.as_ or f"_{i}"] = r
            if operator == "and" and r.verdict is not Verdict.TRUE:
                perception = resolve(ref.node, ref.major).spec.kind is Kind.PERCEPTION
                if perception and r.verdict is Verdict.FALSE and self._read_later(refs, i):
                    continue
                return r.verdict, results
            if operator == "or":
                if r.verdict is Verdict.TRUE:
                    return Verdict.TRUE, results
                unknown = unknown or r.verdict is Verdict.UNKNOWN
        if operator == "and":
            return Verdict.TRUE, results
        return (Verdict.UNKNOWN if unknown else Verdict.FALSE), results

    def _read_later(self, refs: list[NodeRef], i: int) -> bool:
        """Whether a condition after refs[i] reads its result."""
        name = refs[i].as_
        if not name:
            return False
        want = f"result.{name}"
        for ref in refs[i + 1:]:
            if resolve(ref.node, ref.major).spec.kind is not Kind.CONDITION:
                continue
            if want in _strings(self.loaded.params_for(ref).model_dump()):
                return True
        return False

    # -- selection ----------------------------------------------------------

    def select(self, events: list[Event], frame: Frame, type: str | None = None,
               seed: dict[str, Result] | None = None) -> list[Firing]:
        """Events that fire on this frame, triggers first. Nothing is executed."""
        firings: list[Firing] = []
        for kind in ("trigger", "screen"):
            if type not in (None, kind):
                continue
            for event in events:
                if event.type != kind or not event.enabled or self.cooling(event):
                    continue
                verdict, results = self.evaluate(event, frame, seed)
                if verdict is not Verdict.TRUE:
                    continue
                firings.append(Firing(event.id, event, results, self.is_irreversible(event)))
                if kind == "screen" and not event.keep_detecting:
                    break
        return firings

    def cooling(self, event: Event) -> bool:
        last = self._last_fired.get(event.id)
        return last is not None and self.clock.now_ms() - last < event.cooldown_ms

    def is_irreversible(self, event: Event) -> bool:
        return any(ref.irreversible or
                   Effect.IRREVERSIBLE in resolve(ref.node, ref.major).spec.effects
                   for ref in event.actions)

    # -- execution ----------------------------------------------------------

    def execute(self, firing: Firing, frame: Frame, backend, may_act=None) -> list[Result]:
        """Run the event's actions in order; stop at the first that is not TRUE.
        may_act is asked before every action; when it says no, Interrupted is raised
        and the remaining actions do not run."""
        results = dict(firing.results)
        out: list[Result] = []
        for i, ref in enumerate(firing.event.actions):
            if may_act is not None and not may_act():
                raise Interrupted(firing.event_id)
            r = self.run_node(ref, frame, results, backend=backend)
            results[ref.as_ or f"_a{i}"] = r
            out.append(r)
            if r.verdict is not Verdict.TRUE or getattr(r.value, "ends_run", False):
                break                      # a failed action, or core.stop: nothing after it runs
        self._last_fired[firing.event_id] = self.clock.now_ms()
        self._commit_timers(firing)
        return out

    def _commit_timers(self, firing: Firing) -> None:
        """A timer restarts (or disables itself) when its event fires, not when it is
        merely evaluated, so re-verification and refusals do not use it up."""
        for i, ref in enumerate(firing.event.conditions):
            if ref.node != "core.timer":
                continue
            r = firing.results.get(ref.as_ or f"_{i}")
            if r is None or r.verdict is not Verdict.TRUE:
                continue
            params = self.loaded.params_for(ref)
            if params.restart:
                self.timers.restart(id(ref), params.every_ms, self.clock.now_ms())
            else:
                self.timers.disable(id(ref))


def _strings(value):
    if isinstance(value, str):
        yield value
    elif isinstance(value, dict):
        for v in value.values():
            yield from _strings(v)
    elif isinstance(value, (list, tuple)):
        for v in value:
            yield from _strings(v)
