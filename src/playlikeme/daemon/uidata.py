# PlayLikeMe - daemon
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""One run in the shape the panel needs, built from the authoring views and the
run log. The shape is docs/ui-data-contract.md; a value the engine does not
record is null there, never guessed."""
import json
import re

from playlikeme.authoring.core import Authoring
from playlikeme.daemon.wire import to_json
from playlikeme.engine.frames import RANGES_FILE, RANGES_VERSION
from playlikeme.engine.ranges import build_ranges
from playlikeme.engine.runlog import read_end
from playlikeme.i18n import LANGS, t
from playlikeme.scenario.schema import Event, NodeRef, Scenario

_RUN_ID = re.compile(r"[A-Za-z0-9][\w.-]*")
_AFTER_PAUSE_MS = 10_000   # as Authoring._frames_after: the log line follows the bundle's pause
_RAN = ("running", "expecting")
_WAITED = ("held", "paused", "yielded")
NOT_HERE = "not running in this daemon"


def _eventful(ln: dict, prev: dict | None) -> bool:
    """A step whose full decision record is served inline; the others' records come
    from GET /api/runs/{run}/steps/{seq} when the panel opens them."""
    return (prev is None or bool(ln.get("fired") or ln.get("refused") or ln.get("pause") or ln.get("swapped"))
            or ln.get("state") != prev.get("state"))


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


def _bundle(path) -> dict | None:
    """A bundle's incident.json, read directly: no view, no store call."""
    try:
        info = json.loads((path / "incident.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    return info if isinstance(info, dict) else None


def _incidents(auth: Authoring, sid: str, rid: str, lines: list[dict]) -> list[dict]:
    """The kept bundles this run wrote. A bundle records its run id; an older one does
    not, and is matched on its pause line: same seq and kind, logged 0 to 10 s after
    the bundle's pause (which another replay paused on the same step also matches)."""
    d = auth.ws.incidents_dir
    if not d.is_dir():
        return []
    name = re.compile(re.escape(sid) + r"-(\d{6})-[a-z_]+(-\d+)?")
    out = []
    for path in sorted((p for p in d.iterdir() if p.is_dir()), key=lambda p: p.name):
        m = name.fullmatch(path.name)
        info = _bundle(path) if m else None
        if info is None or ("run" in info and info["run"] != rid):
            continue
        seq, kind = int(m.group(1)), info.get("kind", "")
        if "run" in info:   # this run's own bundle: its pause line needs no time window
            in_window = None
        else:
            trace = info.get("trace") if isinstance(info.get("trace"), list) else []
            at = next((e.get("t_ms") for e in reversed(trace)
                       if isinstance(e, dict) and e.get("kind") == "pause"), None)
            if at is None:
                continue
            in_window = lambda ln, at=at: 0 <= ln.get("t_ms", -10**9) - at <= _AFTER_PAUSE_MS  # noqa: E731
        hit = next((i for i, ln in enumerate(lines)
                    if ln.get("seq") == seq and (ln.get("pause") or {}).get("kind") == kind
                    and (in_window is None or in_window(ln))), None)
        if hit is None:
            continue
        out.append({"id": path.name, "seq": seq, "kind": kind, "reason": info.get("reason", ""),
                    "mode": info.get("mode"),
                    "recovered": any(ln.get("status") in _RAN for ln in lines[hit + 1:])})
    return out


def _frame_ranges(auth: Authoring, rid: str, lines: list[dict]) -> list[list]:
    """`[first step, last step, state]` over every step, state true (kept), false (cleared) or
    null (never had a frame): the stored index (written by the frame store as it deletes),
    extended over steps logged since it was written, which keep the state of the last range
    unless they carry a frame of their own. Missing, written under an older rule (no `v`, when
    steps before the first frame read cleared), or longer than the log (not this log's):
    rebuilt from the log and the files, and stored."""
    d = auth.ws.runs_dir / rid / "frames"
    stored = None
    try:
        doc = json.loads((d / RANGES_FILE).read_text(encoding="utf-8"))
        n, rs = doc["n"], doc["ranges"]
        if (doc.get("v") == RANGES_VERSION and isinstance(n, int) and 0 <= n <= len(lines) and isinstance(rs, list)
                and all(isinstance(r, list) and len(r) == 3 for r in rs)
                and (n == 0 or (rs and rs[0][0] == 0 and rs[-1][1] == n - 1))):
            stored = (n, [list(r) for r in rs])
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        pass
    if stored is None:
        if not d.is_dir():
            return build_ranges(lines, ()).ranges()
        out = build_ranges(lines, {p.stem for p in d.glob("*.png")}).ranges()
        try:
            tmp = d / f"{RANGES_FILE}.tmp"
            tmp.write_text(json.dumps({"v": RANGES_VERSION, "n": len(lines), "ranges": out}), encoding="utf-8")
            tmp.replace(d / RANGES_FILE)
        except OSError:
            pass
        return out
    n, out = stored
    for i in range(n, len(lines)):
        fid = lines[i].get("frame")
        kept = (d / f"{fid}.png").is_file() if fid else (out[-1][2] if out else None)
        if out and out[-1][2] is kept and out[-1][1] == i - 1:
            out[-1][1] = i
        else:
            out.append([i, i, kept])
    return out


def _pause(logged) -> dict | None:
    """A step's logged pause, with its sentence in every panel language when the log kept
    the locale key (a line from an older daemon did not). As the host words a waiting run:
    a template that does not fit its arguments keeps the key. The key and arguments
    stay in the log; the panel gets the sentences."""
    if not isinstance(logged, dict) or not isinstance(logged.get("key"), str):
        return logged
    key, args = logged["key"], logged.get("args")
    reasons = {}
    for lang in LANGS:
        try:
            text = t(key, lang).format(**(args if isinstance(args, dict) else {}))
        except (KeyError, IndexError, ValueError):
            text = key
        reasons[lang] = (str(text).strip().splitlines() or [key])[0]
    return {**{k: v for k, v in logged.items() if k not in ("key", "args")}, "reasons": reasons}


def _run(auth: Authoring, sid: str, rid: str, lines: list[dict], hosted: dict | None,
         numbers: dict[str, int], scenario: dict) -> dict:
    steps = [{
        "seq": ln.get("seq"), "t_ms": ln.get("t_ms"), "state": ln.get("state"),
        "fired": list(ln.get("fired") or []), "refused": [list(r) for r in ln.get("refused") or []],
        "status": ln.get("status"), "pause": _pause(ln.get("pause")),
        "frame": f"run/{rid}/{ln['frame']}" if ln.get("frame") else None,
        # null: a run from before the inputs were recorded
        "acts": ln["acts"] if isinstance(ln.get("acts"), list) else None,
        "would": ln["would"] if isinstance(ln.get("would"), list) else None,
        "version": numbers.get(ln.get("version")),
        "swapped": bool(ln.get("swapped")),
        "rules": list(ln.get("decisions") or []) if _eventful(ln, prev) else None,
        "memory": ln.get("values"), "reads": None, "identify": None, "lookalikes": None,
    } for prev, ln in zip([None] + lines, lines)]
    dwell = {s["id"]: 0 for s in scenario["states"]}
    unknown = waiting = 0
    for a, b in zip(lines, lines[1:]):
        gap = max(0, b["t_ms"] - a["t_ms"])
        if a.get("status") in _WAITED:   # the run waited for the author or the user
            waiting += gap
        elif a.get("state"):
            dwell[a["state"]] = dwell.get(a["state"], 0) + gap
        else:
            unknown += gap
    start = lines[0]["t_ms"] if lines else None
    end = lines[-1]["t_ms"] if lines else None
    kind = hosted["kind"] if hosted else None
    # Not hosted here: how it ended as recorded, or (an older run) its logged stop; anything else
    # is not running now.
    status, reason = read_end(auth.ws.runs_dir / rid) or (
        ("stopped", lines[-1].get("stop")) if lines and lines[-1].get("status") == "stopped" else (None, NOT_HERE))
    return {
        "id": rid, "scenario": sid, "kind": kind, "mode": hosted["mode"] if hosted else lines[-1].get("mode") if lines else None,
        "clock": {"replay": "synthetic", "live": "engine"}.get(kind),
        "wall_start": None, "start_ms": start, "end_ms": end,
        "duration_ms": (end - start) if lines else 0,
        "status": hosted["status"] if hosted else status,
        "reason": (hosted["reason"] if hosted else reason) or None,
        "reasons": (hosted.get("reasons") or None) if hosted else None,   # `reason` per locale
        "steps": steps, "frame_ranges": _frame_ranges(auth, rid, lines),
        "dwell_ms": dwell, "unknown_ms": unknown, "waiting_ms": waiting,
        "incidents": _incidents(auth, sid, rid, lines),
    }


def state_frames(auth: Authoring, sid: str, max_runs: int = 20) -> dict[str, dict]:
    """Each state's latest frame still kept, across the newest `max_runs` runs: what the
    panel shows on a state the current run has not reached yet."""
    found: dict[str, dict] = {}
    for rid in reversed(_run_ids(auth, sid)[-max_runs:]):
        db = auth.ws.read_run(rid)
        if db is None:
            continue
        with db:
            frames = db.frames()
        for ln in frames:
            state, fid = ln["state"], ln["frame"]
            if (state and state not in found
                    and (auth.ws.runs_dir / rid / "frames" / f"{fid}.png").is_file()):
                found[state] = {"frame": f"run/{rid}/{fid}", "run": rid, "seq": ln.get("seq")}
    return found


def _lines(auth: Authoring, rid: str) -> list[dict]:
    """The run's steps; only an eventful one with its decisions."""
    db = auth.ws.read_run(rid)
    if db is None:
        return []
    out: list[dict] = []
    with db:
        for ln in db.lines(full=True):
            if not _eventful(ln, out[-1] if out else None):
                ln["decisions"] = []
            out.append(ln)
    return out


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
    lines = _lines(auth, rid) if rid is not None else []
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
