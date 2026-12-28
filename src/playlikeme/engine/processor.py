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
# Changes (2026-12-28): nodes resolve through the loaded scenario, which may
#   bring its own; the error of a failed one names its line of code.
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""Per-frame event evaluation, following Klick'r's processor: trigger events
before screen events, each list in order, AND/OR short-circuit, a cooldown
per event, and a fired screen event ends the screen list unless it keeps
detecting."""
import random
from dataclasses import dataclass, field
from time import perf_counter

from playlikeme.engine.decisions import Check, EventRecord, condition_record, not_reached
from playlikeme.engine.timers import Timers, TimerSlot
from playlikeme.engine.trace import Trace
from playlikeme.frame import Frame
from playlikeme.nodes.local import line_of
from playlikeme.nodes.protocol import Effect, EffectNotDeclared, Kind, NodeContext, Result, Verdict
from playlikeme.scenario.schema import Event, NodeRef


class Interrupted(Exception):
    """An event's actions stopped before the next one (the user took over)."""


class NodeError(Exception):
    """A node raised instead of returning a result."""

    def __init__(self, node_id: str, error: Exception):
        at = line_of(error)      # in a scenario's own node: what its author has to look at
        self.said = f"{error} ({type(error).__name__}, {at})" if at else str(error)
        super().__init__(f"{node_id}: {self.said}")
        self.node_id, self.error = node_id, error


@dataclass
class Firing:
    event_id: str
    event: Event
    results: dict[str, Result] = field(default_factory=dict)
    irreversible: bool = False


class _Nowhere:
    """A backend that does nothing with the input it is given."""

    def click(self, p, button="left", plan=None) -> None: ...
    def drag(self, a, b, plan=None) -> None: ...
    def wheel(self, p, dy, plan=None) -> None: ...
    def key(self, k, plan=None) -> None: ...


class _Middle(random.Random):
    """Draws the middle of every range, and no jitter."""

    def random(self) -> float:
        return 0.0

    def uniform(self, a, b):
        return (a + b) / 2

    def randrange(self, start, stop=None, step=1):
        options = range(start) if stop is None else range(start, stop, step)
        return options[len(options) // 2]

    def choice(self, seq):
        return seq[len(seq) // 2]

    def gauss(self, mu=0.0, sigma=1.0):
        return mu

    normalvariate = gauss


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
        self.viewport: tuple[int, int] | None = None   # the run's own view, when not the scenario's
        self.previous_frame: Frame | None = None   # set by the runner each step
        self.input_frame: Frame | None = None   # the screen the last input was decided on; as above
        self.timers = Timers()
        self.timers.start(self._timer_refs(), clock.now_ms())   # as Klick'r: when processing starts
        self.evidence: list = []  # every node's evidence since the runner last cleared it
        self.decisions: list[EventRecord] = []  # every select's events, cleared like evidence

    def last_fired(self) -> dict[str, int]:
        """When each event last fired (engine ms), for cooldowns."""
        return dict(self._last_fired)

    def keep_cooldowns(self, last_fired: dict[str, int]) -> None:
        """Carry another processor's firing times over, e.g. across a scenario swap."""
        self._last_fired.update(last_fired)

    # -- conditions ---------------------------------------------------------

    def _local_now(self):
        local = getattr(self.clock, "local_now", None)
        return local() if local is not None else None

    def run_node(self, ref: NodeRef, frame: Frame | None, results: dict[str, Result],
                 backend=None, item=None, sent: list[dict] | None = None) -> Result:
        cls = self.loaded.nodes.resolve(ref.node, ref.major)

        def run_child(child_ref: NodeRef, child_item, scope=None) -> Result:
            child = self.loaded.nodes.resolve(child_ref.node, child_ref.major)
            if Effect.SEND_INPUT in child.spec.effects or not child.spec.effects <= cls.spec.effects:
                raise EffectNotDeclared(f"{child.spec.id} may not run under {cls.spec.id}")
            return self.run_node(child_ref, frame, results if scope is None else scope, item=child_item)

        ctx = NodeContext(cls.spec, frame, self.loaded.templates, self.values, results,
                          backend=backend, rng=self.rng,
                          viewport=self.viewport or tuple(self.loaded.scenario.viewport),
                          memory=self._memory.setdefault(id(ref), {}),
                          item=item, run_child=run_child, previous_frame=self.previous_frame,
                          input_frame=self.input_frame,
                          humanize=self.loaded.scenario.settings.humanize,
                          timer=TimerSlot(self.timers, id(ref), self.clock.now_ms()),
                          local_now=self._local_now(), sent=sent)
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

    def evaluate(self, event: Event, frame: Frame, seed: dict[str, Result] | None = None,
                 record: list | None = None) -> tuple[Verdict, dict[str, Result]]:
        """Conditions only. AND: all TRUE, except a perception FALSE that a later
        condition reads (see evaluate_refs). OR: any TRUE. UNKNOWN is never TRUE."""
        return self.evaluate_refs(event.conditions, frame, event.operator, seed, record)

    def evaluate_refs(self, refs: list[NodeRef], frame: Frame, operator: str = "and",
                      seed: dict[str, Result] | None = None, record: list | None = None
                      ) -> tuple[Verdict, dict[str, Result]]:
        """A perception node's FALSE ("no item qualifies") ends an AND chain like
        any FALSE, unless a later condition in the same list reads that result
        (result.<as>): then the chain goes on and that condition decides.
        UNKNOWN always ends the chain.

        With record, one ConditionRecord per ref is appended: those that ran with
        their verdict, the rest as NOT_REACHED."""
        results: dict[str, Result] = dict(seed or {})
        unknown = False
        verdict: Verdict | None = None
        for i, ref in enumerate(refs):
            r = self.run_node(ref, frame, results)
            results[ref.as_ or f"_{i}"] = r
            if record is not None:
                record.append(condition_record(i, ref.node, ref.as_, r))
            if operator == "and" and r.verdict is not Verdict.TRUE:
                perception = self.loaded.nodes.resolve(ref.node, ref.major).spec.kind is Kind.PERCEPTION
                if perception and r.verdict is Verdict.FALSE and self._read_later(refs, i):
                    continue
                verdict = r.verdict
                break
            if operator == "or":
                if r.verdict is Verdict.TRUE:
                    verdict = Verdict.TRUE
                    break
                unknown = unknown or r.verdict is Verdict.UNKNOWN
        if verdict is None:
            if operator == "and":
                verdict = Verdict.TRUE
            else:
                verdict = Verdict.UNKNOWN if unknown else Verdict.FALSE
        if record is not None:
            for i in range(len(record), len(refs)):
                record.append(not_reached(i, refs[i].node, refs[i].as_))
        return verdict, results

    def _read_later(self, refs: list[NodeRef], i: int) -> bool:
        """Whether a condition after refs[i] reads its result."""
        name = refs[i].as_
        if not name:
            return False
        want = f"result.{name}"
        for ref in refs[i + 1:]:
            if self.loaded.nodes.resolve(ref.node, ref.major).spec.kind is not Kind.CONDITION:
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
            done = False   # a screen event fired and ended the list
            for event in events:
                if event.type != kind:
                    continue
                if done:
                    self.decisions.append(EventRecord(event.id, kind, "not_reached"))
                    continue
                if not event.enabled:
                    self.decisions.append(EventRecord(event.id, kind, "disabled"))
                    continue
                if self.cooling(event):
                    self.decisions.append(EventRecord(event.id, kind, "cooling"))
                    continue
                record: list = []
                try:
                    verdict, results = self.evaluate(event, frame, seed, record)
                except BaseException:
                    # The event that failed stays in the step's decisions.
                    for i in range(len(record), len(event.conditions)):
                        ref = event.conditions[i]
                        record.append(not_reached(i, ref.node, ref.as_))
                    self.decisions.append(EventRecord(event.id, kind, "error", None, tuple(record)))
                    raise
                self.decisions.append(self._event_record(event, kind, verdict, record))
                if verdict is not Verdict.TRUE:
                    continue
                firings.append(Firing(event.id, event, results, self.is_irreversible(event)))
                if kind == "screen" and not event.keep_detecting:
                    done = True
        return firings

    @staticmethod
    def _event_record(event: Event, kind: str, verdict: Verdict, record: list) -> EventRecord:
        """An AND chain is blocked by the last condition that ran; an OR has no
        single blocker (none of its conditions held)."""
        if verdict is Verdict.TRUE:
            return EventRecord(event.id, kind, "fired", None, tuple(record))
        blocker = None
        if event.operator == "and":
            reached = [c.index for c in record if c.check is not Check.NOT_REACHED]
            blocker = reached[-1] if reached else None
        return EventRecord(event.id, kind, "blocked", blocker, tuple(record))

    def cooling(self, event: Event) -> bool:
        last = self._last_fired.get(event.id)
        return last is not None and self.clock.now_ms() - last < event.cooldown_ms

    def is_irreversible(self, event: Event) -> bool:
        return any(ref.irreversible or
                   Effect.IRREVERSIBLE in self.loaded.nodes.resolve(ref.node, ref.major).spec.effects
                   for ref in event.actions)

    # -- suggestion ---------------------------------------------------------

    def suggest(self, firing: Firing, frame: Frame) -> list[dict]:
        """The inputs the event would send now, as `execute` records them, with nothing sent and
        nothing changed: no value, node memory, evidence or random draw. Each aims at the middle
        of where it may land, so the same screen gives the same suggestion."""
        sent: list[dict] = []
        rng, memory, values, seen = self.rng, self._memory, self.values.checkpoint(), len(self.evidence)
        self.rng, self._memory = _Middle(), {k: dict(v) for k, v in memory.items()}
        try:
            self.execute(firing, frame, _Nowhere(), sent=sent)
        except NodeError as e:      # what it would send before the node failed still stands
            self.trace.add(self.clock.now_ms(), frame.seq, self.state, "suggest_failed",
                           event=firing.event_id, error=str(e))
        finally:
            self.rng, self._memory = rng, memory
            self.values.restore(values)
            del self.evidence[seen:]
        return sent

    # -- execution ----------------------------------------------------------

    def execute(self, firing: Firing, frame: Frame, backend, may_act=None,
                sent: list[dict] | None = None) -> list[Result]:
        """Run the event's actions in order; stop at the first that is not TRUE.
        may_act is asked before every action; when it says no, Interrupted is raised
        and the remaining actions do not run. Every input sent is added to `sent` with its
        event and action index, also when a later action fails or is interrupted."""
        results = dict(firing.results)
        out: list[Result] = []
        for i, ref in enumerate(firing.event.actions):
            if may_act is not None and not may_act():
                raise Interrupted(firing.event_id)
            mine: list[dict] = []
            try:
                r = self.run_node(ref, frame, results, backend=backend, sent=mine)
            finally:
                if sent is not None:
                    sent.extend({"event": firing.event_id, "index": i, **a} for a in mine)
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
