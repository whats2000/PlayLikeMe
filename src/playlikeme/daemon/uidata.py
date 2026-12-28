# PlayLikeMe - daemon
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""One run in the shape the panel needs, built from the authoring views and the
run log. The shape is docs/ui-data-contract.md; a value the engine does not
record is null there, never guessed."""
import json
import os
import re
from contextlib import closing

from playlikeme.authoring.core import Authoring
from playlikeme.daemon.wire import to_json
from playlikeme.engine.ranges import frame_ranges
from playlikeme.store.frame_budget import CUT_FILE
from playlikeme.engine.rundb import DB_FILE, RunReader, nothing
from playlikeme.engine.runlog import read_end
from playlikeme.i18n import LANGS, t
from playlikeme.imageio import png_size
from playlikeme.scenario.schema import Event, NodeRef, Scenario
from playlikeme.store.workspace import RUN_ID

_AFTER_PAUSE_MS = 10_000   # as Authoring._frames_after: the log line follows the bundle's pause
MAX_STEPS = 10_000    # in one answer
MAX_EVENTS = 5_000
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
        "id": sid, "name": s.name, "ref": ref, "version": version, "viewport": list(s.viewport),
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


def _incidents(auth: Authoring, sid: str, rid: str, db: RunReader) -> list[dict]:
    """The kept bundles this run wrote: those in its folder. A bundle records that a run wrote it;
    an older one does not, and is matched on its pause line: same seq and kind, logged 0 to 10 s
    after the bundle's pause."""
    name = re.compile(r"(\d{6,})-[a-z_]+(-\d+)?")
    out = []
    folder = auth.ws.run_incidents_dir(rid)
    try:
        paths = sorted(p for p in folder.iterdir() if p.is_dir()) if folder.is_dir() else []
    except OSError:
        paths = []
    for path in paths:
        m = name.fullmatch(path.name)
        info = _bundle(path) if m else None
        if info is None:
            continue
        seq, kind = int(m.group(1)), info.get("kind", "")
        found = db.pauses(seq, kind)
        if "run" not in info:   # (this run's own bundle needs no time window)
            trace = info.get("trace") if isinstance(info.get("trace"), list) else []
            at = next((e.get("t_ms") for e in reversed(trace)
                       if isinstance(e, dict) and e.get("kind") == "pause"), None)
            found = [] if at is None else [p for p in found if 0 <= p["t_ms"] - at <= _AFTER_PAUSE_MS]
        if not found:
            continue
        hit = found[0]
        out.append({"id": f"{sid}-{path.name}", "seq": seq, "kind": kind, "reason": info.get("reason", ""),
                    "mode": info.get("mode"), "recovered": hit["back"] is not None,
                    "at": hit["wall_ms"], "near": hit["near"], "back": hit["back"]})
    return out


def _on_disk(auth: Authoring, rid: str) -> set[str]:
    try:
        return {f[:-4] for f in os.listdir(auth.ws.run_dir(rid) / "frames") if f.endswith(".png")}
    except OSError:
        return set()


def _shown(auth: Authoring, rid: str, lines: list[dict], numbers: dict[str, int]) -> dict:
    """These steps as the panel takes them, and `frame_ranges`: `[first step, last step, state]` over
    them, state true (kept), false (cleared) or null (never had a frame), from the frames on disk."""
    on_disk = _on_disk(auth, rid)
    return {"steps": _steps(rid, lines, numbers, on_disk), "frame_ranges": frame_ranges(lines, on_disk)}


def pause_in(logged) -> dict | None:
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


def _steps(rid: str, lines: list[dict], numbers: dict[str, int], on_disk: set[str]) -> list[dict]:
    """Steps as the panel takes them. Only an eventful one read in full has its decisions."""
    return [{
        "seq": ln.get("seq"), "t_ms": ln.get("t_ms"), "at": ln["wall_ms"], "state": ln.get("state"),
        "fired": list(ln.get("fired") or []), "refused": [list(r) for r in ln.get("refused") or []],
        "status": ln.get("status"), "pause": pause_in(ln.get("pause")),
        "frame": f"run/{rid}/{ln['frame']}" if ln.get("frame") else None,
        # the run was held or stopped here: what it saw last, while it is on disk. No step's own frame
        "held": f"run/{rid}/{ln['held']}" if ln.get("held") in on_disk else None,
        # null: a run from before the inputs were recorded
        "acts": ln["acts"] if isinstance(ln.get("acts"), list) else None,
        "would": ln["would"] if isinstance(ln.get("would"), list) else None,
        "matched": list(ln.get("matched") or []),
        "version": numbers.get(ln.get("version")),
        "swapped": bool(ln.get("swapped")),
        "rules": ln["decisions"] if "decisions" in ln and _eventful(ln, prev) else None,
        "memory": ln.get("values"), "reads": None, "identify": None, "lookalikes": None,
    } for prev, ln in zip([None] + lines, lines)]


def _stretch(auth: Authoring, rid: str, db: RunReader, numbers: dict[str, int], first: int, last: int,
             lead: bool = True) -> dict:
    """The steps from number `first` to `last`: at most the newest `MAX_STEPS` of them. With
    `lead`, the step whose frame the first one shows comes before them when it is an earlier one:
    a change of state always keeps a frame, so it also says what state the run was in. A step the
    run stood still from, up to `first`, comes too: that time is its own, not a state's.
    Only a whole run has its rules: they are nine tenths of a stretch, and one is read at every
    move over the run, where a step's own are read when it is looked at."""
    first = max(first, db.back_from(last, MAX_STEPS))
    if lead:
        first = db.waiting_into(first)
    shown = first
    if lead and (kept := db.frames(last=first, limit=1)):
        first = kept[0]["idx"]
    n = db.totals()
    whole = first == 0 and last >= n["steps"] - 1
    lines = list(db.lines(first, first, full=whole)) if first < shown else []
    lines += db.lines(shown, last, full=whole)
    at = next((ln["wall_ms"] for ln in lines if ln["idx"] >= shown), n["wall_start"])
    return {
        "stretch": {"from": at, "to": lines[-1]["wall_ms"] if lines else at, "whole": whole},
        "before": _ran(db.before(first)),
        **_shown(auth, rid, lines, numbers),
    }


def _ran(n: dict) -> dict:
    return {k: n[k] for k in ("dwell_ms", "unknown_ms", "waiting_ms", "fired")}


def _newest(db: RunReader, range_ms: int | None) -> tuple[int, int]:
    """The numbers of the first and last step of the newest `range_ms`; of the whole run when it
    is hardly longer, or no range is asked for."""
    n = db.totals()
    last = n["steps"] - 1
    if range_ms is None or (n["wall_end"] - n["wall_start"] <= range_ms * 1.5 and n["steps"] <= MAX_STEPS):
        return 0, last
    return db.at_wall(n["wall_end"] - range_ms), last


def _run(auth: Authoring, sid: str, rid: str, db: RunReader | None, hosted: dict | None,
         numbers: dict[str, int], scenario: dict, range_ms: int | None) -> dict:
    n = db.totals() if db is not None else {}
    last = db.newest(1)[0] if n.get("steps") else {}
    if last:
        first, to = _newest(db, range_ms)
        part = _stretch(auth, rid, db, numbers, first, to) if range_ms is not None else _all(auth, rid, db, numbers)
    else:
        n = {"steps": 0, **dict.fromkeys(("start_ms", "end_ms", "wall_start", "wall_end")), "wall_estimated": False,
             **nothing()}
        part = {"stretch": {"from": None, "to": None, "whole": True}, "before": _ran(n), "steps": [], "frame_ranges": []}
    kind = hosted["kind"] if hosted else None
    # Not hosted here: how it ended as recorded, or (an older run) its logged stop; anything else
    # is not running now.
    status, reason = read_end(auth.ws.run_dir(rid)) or (
        ("stopped", last.get("stop")) if last.get("status") == "stopped" else (None, NOT_HERE))
    return {
        "id": rid, "scenario": sid, "kind": kind, "mode": hosted["mode"] if hosted else last.get("mode"),
        "viewport": _viewport(auth, rid, db, hosted, scenario),
        "clock": {"replay": "synthetic", "live": "engine"}.get(kind),
        "wall_start": n["wall_start"], "wall_end": n["wall_end"], "wall_estimated": n["wall_estimated"],
        "start_ms": n["start_ms"], "end_ms": n["end_ms"],
        "duration_ms": (n["end_ms"] - n["start_ms"]) if last else 0,
        "status": hosted["status"] if hosted else status,
        "reason": (hosted["reason"] if hosted else reason) or None,
        "reasons": (hosted.get("reasons") or None) if hosted else None,   # `reason` per locale
        "steps_total": n["steps"], **part,
        "dwell_ms": {**{s["id"]: 0 for s in scenario["states"]}, **n["dwell_ms"]},
        "unknown_ms": n["unknown_ms"], "waiting_ms": n["waiting_ms"], "moves": n["moves"], "landed": n["landed"],
        "incidents": _incidents(auth, sid, rid, db) if db is not None else [],
        "limit_cut": _limit_cut(auth, rid),
    }


def _viewport(auth: Authoring, rid: str, db: RunReader | None, hosted: dict | None, scenario: dict) -> list[int]:
    """The size of the run's frames: a launch may have opened another than the scenario's. An ended
    run's is read from its newest frame still kept."""
    if hosted and hosted.get("viewport"):
        return hosted["viewport"]
    folder = auth.ws.run_dir(rid) / "frames"
    sizes = (png_size(folder / f"{f['frame']}.png") for f in (db.frames(limit=50) if db is not None else []))
    return list(next(filter(None, sizes), scenario["viewport"]))


def _limit_cut(auth: Authoring, rid: str) -> bool:
    """The storage limit deleted some of this run's frames: its cleared steps say so."""
    return (auth.ws.run_dir(rid) / "frames" / CUT_FILE).is_file()


def _all(auth: Authoring, rid: str, db: RunReader, numbers: dict[str, int]) -> dict:
    """Every step of the run, however many: for a reader that asks for no range."""
    lines: list[dict] = []
    for ln in db.lines(full=True):
        if not _eventful(ln, lines[-1] if lines else None):
            ln["decisions"] = []
        lines.append(ln)
    return {"stretch": {"from": lines[0]["wall_ms"], "to": lines[-1]["wall_ms"], "whole": True},
            "before": _ran(nothing()), **_shown(auth, rid, lines, numbers)}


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
                    and (auth.ws.run_dir(rid) / "frames" / f"{fid}.png").is_file()):
                found[state] = {"frame": f"run/{rid}/{fid}", "run": rid, "seq": ln.get("seq")}
    return found


def _numbers(auth: Authoring, sid: str) -> dict[str, int]:
    return {v.load_version: v.n for v in auth.versions(sid) if v.load_version}


def _open(auth: Authoring, sid: str, run: str) -> RunReader:
    """The run named, to read; one that took no step has nothing to ask for."""
    db = auth.ws.read_run(run) if RUN_ID.fullmatch(run) and run in auth.ws.runs(sid) else None
    if db is None:
        raise NoSuchRun(f"{sid} has no run {run}")
    if not db.count():
        db.close()
        raise NoSuchRun(f"{run} has no steps yet")
    return db


def ui_steps(auth: Authoring, sid: str, run: str, *, span: tuple[int, int] | None = None,
             seq: int | None = None, after: int | None = None, range_ms: int = 0) -> dict:
    """A stretch of a run: between two times (`span`), `range_ms` around step `seq`, or what came
    after step `after` (the newest `range_ms` instead, `more` true, when that is further back)."""
    numbers = _numbers(auth, sid)
    with _open(auth, sid, run) as db:
        n, more, lead = db.totals(), False, True
        if after is not None:
            first, last = db.after_seq(after), n["steps"] - 1
            newest, _ = _newest(db, range_ms)
            more = first < newest
            first, lead = (newest, True) if more else (first, False)
        else:
            if span is None:
                at = next(db.lines(i, i))["wall_ms"] if (i := db.at_seq(seq)) is not None else n["wall_start"]
                span = (at - range_ms // 2, at + range_ms // 2)
                # at an end of the run the stretch is still `range_ms` long
                over = max(0, span[1] - n["wall_end"]) - max(0, n["wall_start"] - span[0])
                span = (span[0] - over, span[1] - over)
            first, last = db.at_wall(span[0]), db.last_at(span[1])
            first = min(first, last)
        if first > last:      # nothing since
            return {"stretch": None, "before": None, "steps": [], "frame_ranges": [], "more": False,
                    "steps_total": n["steps"], "wall_end": n["wall_end"], "limit_cut": _limit_cut(auth, run)}
        return {**_stretch(auth, run, db, numbers, first, last, lead), "more": more,
                "steps_total": n["steps"], "wall_end": n["wall_end"], "limit_cut": _limit_cut(auth, run)}


def ui_overview(auth: Authoring, sid: str, run: str, bucket_ms: int, midnight: int = 0) -> dict:
    """The whole run at a glance: counts per bucket of wall-clock time (one begins at `midnight`),
    and what went wrong."""
    with _open(auth, sid, run) as db:
        return {"buckets": db.overview(bucket_ms, midnight=midnight),
                "events": [{"seq": e["seq"], "at": e["wall_ms"], "level": e["level"], "kind": e["kind"], "back": e["back"]}
                           for e in db.events(limit=MAX_EVENTS)]}


def ui_notable(auth: Authoring, sid: str, run: str, before: int | None, limit: int, odd: bool = False) -> dict:
    """The steps that write a line in the panel's log, newest page first (`next`: ask with it as
    `before` for the page before; null: this is the run's first). Without rules. With `odd`, only
    those with a warning or an error."""
    numbers = _numbers(auth, sid)
    with _open(auth, sid, run) as db:
        limit = min(limit, MAX_STEPS)
        lines = db.loud(limit, before, odd)
        # (fewer than asked: there are no more)
        return {"steps": _steps(run, lines, numbers, _on_disk(auth, run)),
                "next": lines[0]["idx"] if len(lines) == limit and lines[0]["idx"] > 0 else None}


_ended: dict[str, str | None] = {}   # an ended run's folder and when its log was last written -> what it ran


def _what_ran(auth: Authoring, rid: str, newest: bool) -> tuple[str | None, str | None]:
    """The load version run `rid` ran last (None: not known) and how it ended, if it has. Only the
    newest is read when it is of an older engine: its log is converted first, which takes a while."""
    folder = auth.ws.run_dir(rid)
    end = read_end(folder)
    try:
        written = (folder / DB_FILE).stat().st_mtime_ns
    except OSError:
        if not newest:
            return None, end and end[0]
        written = None
    key = f"{folder}|{written}" if end and written else None
    if key in _ended:
        return _ended[key], end[0]
    if (db := auth.ws.read_run(rid)) is None:
        return None, end and end[0]
    with closing(db):
        lines = db.newest(50)
    ran = next((ln["version"] for ln in reversed(lines) if ln.get("version")), None)
    if key is not None:
        _ended[key] = ran      # read once: it takes milliseconds a run, and every document names them all
    return ran, end[0] if end else lines[-1].get("status") if lines else None


def _newest_of_live(runs: list[str], ran: dict[str, tuple], hosted_runs: list[dict], known, live: str | None) -> tuple[str | None, bool]:
    """The run "latest" means, and whether there is none because the live version has not run. A run
    still going is the newest one whatever it runs. Once it is over, what counts is what is live now:
    the newest run of that version (`live`), if there is one."""
    if not runs:
        return None, False
    version, status = ran[runs[-1]]
    status = next((h["status"] for h in hosted_runs if h["run"] == runs[-1]), status)
    # (of a version this scenario does not know, nothing says that it is another one)
    if status not in ("stopped", "error") or version not in known:
        return runs[-1], False
    rid = next((r for r in reversed(runs) if ran[r][0] == live), None)
    return rid, rid is None


def ui_run(auth: Authoring, sid: str, run: str, hosted_runs: list[dict], range_ms: int | None = None) -> dict:
    """The document for `run` (an id or "latest") of scenario `sid`, with every step, or, with
    `range_ms`, the newest stretch of a run much longer than that. "latest": see `_newest_of_live`."""
    runs = _run_ids(auth, sid)
    versions = auth.versions(sid)
    numbers = {v.load_version: v.n for v in versions if v.load_version}
    live = auth.live_state(sid)
    # (a version taken back is live under a new number, and is still the one that ran)
    now = next((v.load_version for v in versions if v.n == live.live), None)
    ran = {r: _what_ran(auth, r, r == runs[-1]) for r in runs}
    latest, unrun = _newest_of_live(runs, ran, hosted_runs, numbers, now)
    if run == "latest":
        rid = latest
    elif RUN_ID.fullmatch(run) and run in runs:
        rid = run
    else:
        raise NoSuchRun(f"{sid} has no run {run}")
    hosted = next((h for h in hosted_runs if h["run"] == rid), None)
    db = auth.ws.read_run(rid) if rid is not None else None
    try:
        # Describe the version the run last ran; live when that is not a known version.
        last = next((ln["version"] for ln in reversed(db.newest(50)) if ln.get("version")), None) if db is not None else None
        scenario = _scenario(auth, sid, numbers.get(last))
        shown = _run(auth, sid, rid, db, hosted, numbers, scenario, range_ms) if rid is not None else None
    finally:
        if db is not None:
            db.close()
    return {
        "scenario": scenario,
        "run": shown,
        "runs": runs,
        # as the panel names a version: one taken back by the number it had
        "run_versions": {r: next((v.same_as or v.n for v in versions if v.load_version == ran[r][0]), None) if ran[r][0] else None
                         for r in runs},
        "versions": {"live": live.live, "going_live": live.going_live, "pinned": live.pinned,
                     "pending": len(auth.pending(sid)), "unrun": unrun,
                     "history": to_json(versions)},
        "memory_names": _memory_names(scenario),
    }
