# PlayLikeMe - daemon
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""One run in the shape the panel needs, built from the authoring views and the
run log. The shape is docs/ui-data-contract.md; a value the engine does not
record is null there, never guessed."""
import re

from playlikeme.authoring.core import Authoring
from playlikeme.daemon.wire import to_json
from playlikeme.engine.runlog import RunLog
from playlikeme.scenario.schema import Event, NodeRef, Scenario
from playlikeme.store.handoffs import UnknownIncident

_RUN_ID = re.compile(r"[A-Za-z0-9][\w.-]*")
_AFTER_PAUSE_MS = 10_000   # as Authoring._frames_after: the log line follows the bundle's pause
_RAN = ("running", "expecting")


class NoSuchRun(LookupError):
    """A run the request names that this scenario does not have."""


def _node(n: NodeRef) -> dict:
    template = n.params.get("template")
    return {"node": n.node, "params": to_json(n.params),
            "template": template if isinstance(template, str) else None,
            "as": n.as_, "irreversible": n.irreversible}


def _event(e: Event) -> dict:
    return {"id": e.id, "title": None, "type": e.type, "operator": e.operator, "enabled": e.enabled,
            "cooldown_ms": e.cooldown_ms,
            "conditions": [_node(n) for n in e.conditions], "actions": [_node(n) for n in e.actions],
            "expect": None if e.expect is None else {
                "state": e.expect.state, "timeout_ms": e.expect.timeout_ms,
                "on_timeout": e.expect.on_timeout}}


def _scenario(auth: Authoring, sid: str, version: int | None) -> dict:
    ref = f"v{version}" if version is not None else "live"
    view = auth.scenario(sid, ref)
    s = Scenario.model_validate(view.graph)   # the view drops defaults; the schema restores them
    return {
        "id": s.id, "name": s.name, "ref": ref, "version": version, "viewport": list(s.viewport),
        "states": [{"id": name, "title": None, "sketch": None,
                    "identify": [_node(n) for n in st.identify],
                    "perceive": [_node(n) for n in st.perceive],
                    "events": [_event(e) for e in st.events]} for name, st in s.states.items()],
        "global_events": [_event(e) for e in s.global_events],
        "on_unknown": [_event(e) for e in s.on_unknown],
        "edges": [{"from": a, "event": e, "to": b} for a, e, b in view.edges],
        "counters": [{"name": c.name, "default": c.default} for c in s.counters],
        "flags": [{"name": f.name, "default": f.default} for f in s.flags],
        "collections": [{"name": c.name} for c in s.collections],
    }


def _memory_names(scenario: dict) -> list[dict]:
    """Keys as Values.snapshot writes them."""
    return ([{"key": c["name"], "name": c["name"], "kind": "counter", "default": c["default"],
              "display": None} for c in scenario["counters"]]
            + [{"key": f"flag.{f['name']}", "name": f["name"], "kind": "flag",
                "default": float(f["default"]), "display": None} for f in scenario["flags"]]
            + [{"key": f"collection.{c['name']}.count", "name": c["name"], "kind": "collection",
                "default": 0.0, "display": None} for c in scenario["collections"]])


def _run_ids(auth: Authoring, sid: str) -> list[str]:
    """Oldest first, by run number: names are padded to four digits, not to their length."""
    return sorted(auth.ws.runs(sid), key=lambda r: int(r.rsplit("-", 1)[1]))


def _incidents(auth: Authoring, sid: str, lines: list[dict]) -> list[dict]:
    """The kept bundles this run wrote. A bundle records no run id, so it is matched
    on its pause line: same seq and kind, logged 0 to 10 s after the bundle's pause."""
    d = auth.ws.incidents_dir
    if not d.is_dir():
        return []
    name = re.compile(re.escape(sid) + r"-\d{6}-[a-z_]+(-\d+)?")
    out = []
    for bundle in sorted(p.name for p in d.iterdir() if p.is_dir() and name.fullmatch(p.name)):
        try:
            view = auth.incident(bundle)
        except UnknownIncident:
            continue
        seq = int(view.frames[-1].rsplit("/", 1)[1]) if view.frames else None
        at = next((e.get("t_ms") for e in reversed(view.trace) if e.get("kind") == "pause"), None)
        if seq is None or at is None:
            continue
        hit = next((i for i, ln in enumerate(lines)
                    if ln.get("seq") == seq and (ln.get("pause") or {}).get("kind") == view.kind
                    and 0 <= ln.get("t_ms", -10**9) - at <= _AFTER_PAUSE_MS), None)
        if hit is None:
            continue
        out.append({"id": view.id, "seq": seq, "kind": view.kind, "reason": view.reason, "mode": view.mode,
                    "recovered": any(ln.get("status") in _RAN for ln in lines[hit + 1:])})
    return out


def _run(auth: Authoring, sid: str, rid: str, lines: list[dict], hosted: dict | None,
         numbers: dict[str, int], scenario: dict) -> dict:
    steps = [{
        "seq": ln.get("seq"), "t_ms": ln.get("t_ms"), "state": ln.get("state"),
        "fired": list(ln.get("fired") or []), "refused": [list(r) for r in ln.get("refused") or []],
        "status": ln.get("status"), "pause": ln.get("pause"),
        "frame": f"run/{rid}/{ln['frame']}" if ln.get("frame") else None,
        "version": numbers.get(ln.get("version")),
        "rules": list(ln.get("decisions") or []), "memory": ln.get("values"),
        "reads": None, "identify": None,
    } for ln in lines]
    dwell = {s["id"]: 0 for s in scenario["states"]}
    unknown = 0
    for a, b in zip(lines, lines[1:]):
        gap = max(0, b["t_ms"] - a["t_ms"])
        if a.get("state"):
            dwell[a["state"]] = dwell.get(a["state"], 0) + gap
        else:
            unknown += gap
    start = lines[0]["t_ms"] if lines else None
    end = lines[-1]["t_ms"] if lines else None
    kind = hosted["kind"] if hosted else None
    return {
        "id": rid, "scenario": sid, "kind": kind, "mode": hosted["mode"] if hosted else None,
        "clock": {"replay": "synthetic", "live": "engine"}.get(kind),
        "wall_start": None, "start_ms": start, "end_ms": end,
        "duration_ms": (end - start) if lines else 0,
        "status": hosted["status"] if hosted else (lines[-1].get("status") if lines else None),
        "reason": (hosted["reason"] or None) if hosted else None,
        "steps": steps, "dwell_ms": dwell, "unknown_ms": unknown,
        "incidents": _incidents(auth, sid, lines),
    }


def ui_run(auth: Authoring, sid: str, run: str, hosted_runs: list[dict]) -> dict:
    """The document for `run` (an id or "latest") of scenario `sid`."""
    runs = _run_ids(auth, sid)
    if run == "latest":
        rid = runs[-1] if runs else None
    elif _RUN_ID.fullmatch(run) and run in runs:
        rid = run
    else:
        raise NoSuchRun(f"{sid} has no run {run}")
    versions = auth.versions(sid)
    numbers = {v.load_version: v.n for v in versions if v.load_version}
    f = auth.ws.runs_dir / rid / "log.jsonl" if rid is not None else None
    lines = list(RunLog.read(f)) if f is not None and f.is_file() else []
    # Describe the version the run last ran; live when that is not a known version.
    last = next((ln["version"] for ln in reversed(lines) if ln.get("version")), None)
    version = numbers.get(last)
    scenario = _scenario(auth, sid, version)
    hosted = next((h for h in hosted_runs if h["run"] == rid), None)
    live = auth.live_state(sid)
    return {
        "scenario": scenario,
        "run": _run(auth, sid, rid, lines, hosted, numbers, scenario) if rid is not None else None,
        "runs": runs,
        "versions": {"live": live.live, "going_live": live.going_live, "pinned": live.pinned,
                     "pending": sum(1 for p in auth.pending() if p.scenario == sid),
                     "history": to_json(versions)},
        "memory_names": _memory_names(scenario),
    }
