# PlayLikeMe - what a draft changes
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""The structured difference between two loaded scenarios, one `Change` per changed
object: a node, an event header, a state, one scenario-wide setting, a file of the
scenario's own nodes, a template file. The list is in reading order (states, global
events, unknown-screen events, scenario settings, code, template files), each change names where it is with the same paths verify
and the test route use, and carries the before and after values, a raw snippet, and a
sentence in the author's language."""
import difflib
import json
import re
from dataclasses import dataclass, field

import yaml
from pydantic import BaseModel

from playlikeme.authoring.trusting import read_code
from playlikeme.i18n import LANGS, t
from playlikeme.nodes.local import code_files
from playlikeme.scenario.load import LoadedScenario
from playlikeme.scenario.schema import Scenario

RAW_MAX_LINES = 40
CODE_MAX_LINES = 400      # of a changed file of code: this is what the author reads before it goes live
_JOIN = ", "

# Keys this module emits itself (node and param labels come from the node locale keys).
_FIELD_NAMES = ("as", "irreversible", "major", "priority", "node", "type", "operator", "keep_detecting", "cooldown_ms",
                "enabled", "expect", "expect.state", "expect.timeout_ms", "expect.on_timeout",
                "expect.retry_after_irreversible", "delay_after_ms", "settle_ms", "default")
_SKIPPED_SETTINGS = ("states", "global_events", "on_unknown")


def setting_paths() -> list[str]:
    """Dotted path of every scenario-wide setting, from the schema itself."""
    def walk(model, prefix):
        for name, f in model.model_fields.items():
            if not prefix and name in _SKIPPED_SETTINGS:
                continue
            ann = f.annotation
            if isinstance(ann, type) and issubclass(ann, BaseModel):
                yield from walk(ann, f"{prefix}{name}.")
            else:
                yield f"{prefix}{name}"
    return list(walk(Scenario, ""))


CHANGE_KEYS = tuple(sorted({
    "change.scenario.changed", "change.scenario.new", "change.scenario.removed",
    "change.state.new", "change.state.removed",
    "change.event.new", "change.event.removed", "change.event.changed", "change.event.reordered",
    "change.node.new", "change.node.removed", "change.node.changed",
    "change.template.new", "change.template.changed", "change.template.removed",
    "change.code.new", "change.code.changed", "change.code.removed",
    "change.consequence.stricter", "change.consequence.looser",
    "change.place.state", "change.place.global", "change.place.unknown", "change.place.event", "change.place.scenario",
    "change.place.code",
    "change.list.identify", "change.list.perceive", "change.list.conditions", "change.list.actions",
    "change.empty",
    *(f"change.field.{n}" for n in _FIELD_NAMES),
    *(f"setting.{p}" for p in setting_paths()),
}))


@dataclass
class Change:
    kind: str                                   # changed | new | removed
    scope: str                                  # scenario | state | event | node | code | template
    path: str
    lane: str | None = None                     # state | global | unknown
    state: str | None = None
    event: str | None = None
    node: dict | None = None                    # {"list", "index", "type", "as"}
    fields: list[dict] = field(default_factory=list)
    before: str | None = None
    after: str | None = None
    summary: dict = field(default_factory=dict)
    raw: dict = field(default_factory=dict)
    files: list[dict] = field(default_factory=list)
    hits: list[dict] | None = None              # None = never verified
    place: str = ""
    uses: list[dict] = field(default_factory=list)   # template: the nodes that read the file; code: those it makes
    glyph: bool = False
    n: int = 0
    _args: dict = field(default_factory=dict, repr=False)

    def to_json(self) -> dict:
        return {"n": self.n, "kind": self.kind, "scope": self.scope, "lane": self.lane, "state": self.state,
                "event": self.event, "node": self.node, "path": self.path, "place": self.place,
                "fields": self.fields, "before": self.before, "after": self.after, "summary": self.summary,
                "raw": self.raw, "files": self.files, "hits": self.hits, "uses": self.uses, "glyph": self.glyph}


# -- values and text ---------------------------------------------------------------

def _fmt(v) -> str | None:
    if v is None:
        return None
    if isinstance(v, bool):
        return "true" if v else "false"
    if isinstance(v, float):
        return format(v, ".6g")
    if isinstance(v, (dict, list, tuple)):
        return json.dumps(v, ensure_ascii=False, separators=(",", ":"), sort_keys=False)
    return str(v)


def _flat(d, prefix=""):
    """Leaf values of nested dicts under dotted names; lists are leaves."""
    if isinstance(d, dict) and d:
        for k, v in d.items():
            yield from _flat(v, f"{prefix}{k}.")
    else:
        yield prefix[:-1], d


def _leaf_diff(a: dict, b: dict) -> list[tuple[str, object, object]]:
    old, new = dict(_flat(a)), dict(_flat(b))
    out = []
    for k in list(old) + [k for k in new if k not in old]:
        # a whole sub-dict appearing or vanishing is one field named after the sub-dict
        x, y = old.get(k), new.get(k)
        if x != y:
            out.append((k, x, y))
    return out


class _Text:
    """Strings of one language."""
    def __init__(self, lang: str):
        if lang not in LANGS:
            raise ValueError(f"unsupported language {lang!r}")
        self.lang = lang

    def __call__(self, key: str, **args) -> str:
        text = t(key, self.lang)
        return text.format(**args) if args else text

    def val(self, v) -> str:
        return self("change.empty") if v is None else v

    def param(self, node_type: str, name: str) -> str:
        head, _, rest = name.partition(".")
        key = f"node.{node_type}.param.{head}"
        label = t(key, self.lang)
        label = head if label == key else label
        return f"{label}.{rest}" if rest else label

    def field(self, name: str) -> str:
        key = f"change.field.{name}"
        out = t(key, self.lang)
        return name if out == key else out

    def node(self, node_type: str) -> str:
        key = f"node.{node_type}.title"
        out = t(key, self.lang)
        return node_type if out == key else out

    def setting(self, path: str) -> str:
        key = f"setting.{path}"
        out = t(key, self.lang)
        return path if out == key else out


def _place(c: Change, tx: _Text) -> str:
    if c.scope == "scenario":
        return tx("change.place.scenario")
    if c.scope == "template":
        return tx("change.place.scenario")
    if c.scope == "code":
        return tx("change.place.code")
    if c.lane == "global":
        parts = [tx("change.place.global")]
    elif c.lane == "unknown":
        parts = [tx("change.place.unknown")]
    else:
        parts = [tx("change.place.state", state=c.state)] if c.state else []
    if c.event and c.scope != "state":
        parts.append(tx("change.place.event", event=c.event))
    if c.node:
        key = f"change.list.{c.node['list']}"
        parts.append(tx(key, i=(c.node["index"] or 0) + 1))
    return " · ".join(parts)


def _consequence(c: Change) -> str | None:
    if c.scope != "node" or not c.node or c.node["type"] != "core.match":
        return None
    verdicts = set()
    for f in c.fields:
        if f["name"] not in ("threshold", "min_margin") or f["before"] is None or f["after"] is None:
            continue
        try:
            a, b = float(f["before"]), float(f["after"])
        except ValueError:
            continue
        if a != b:
            verdicts.add("stricter" if b > a else "looser")
    return verdicts.pop() if len(verdicts) == 1 else None


def _describe(c: Change, tx: _Text) -> None:
    c.place = _place(c, tx)
    fields_text = _JOIN.join(
        f"{f['label']} {tx.val(f['before'])} → {tx.val(f['after'])}" for f in c.fields)
    key = f"change.{c.scope}.{c.kind}"
    args: dict = {"place": c.place, "event": c.event or "", "state": c.state or "", "fields": fields_text,
                  "file": c.path}
    if c.scope == "node" and c.node:
        args["node"] = tx.node(c.node["type"])
    if c.scope == "scenario":
        args["field"] = c._args.get("field", c.path)
        args["before"] = tx.val(c.before)
        args["after"] = tx.val(c.after)
    if c.scope == "event" and c.event is None and c.kind == "changed":
        key = "change.event.reordered"
    consequence = _consequence(c)
    text = tx(key, **args)
    if consequence:
        text += " " + tx(f"change.consequence.{consequence}")
    c.summary = {"key": key, "args": {k: v for k, v in args.items() if v != ""}, "text": text,
                 "consequence": consequence}


# -- raw snippets -----------------------------------------------------------------------

def _yaml_lines(obj) -> list[str]:
    if obj is None:
        return []
    return yaml.safe_dump(obj, sort_keys=False, allow_unicode=True, default_flow_style=False).splitlines()


def _raw(path: str, old, new) -> dict:
    return _raw_lines(path, _yaml_lines(old), _yaml_lines(new), RAW_MAX_LINES, 1)


def _raw_lines(path: str, a: list[str], b: list[str], most: int, around: int) -> dict:
    lines: list[list[str]] = []
    if not a or not b:
        lines = [["-", x] for x in a] + [["+", x] for x in b]
    else:
        for x in list(difflib.unified_diff(a, b, lineterm="", n=around))[2:]:     # (the first two name the files)
            if not x.startswith("@@"):
                lines.append([x[0], x[1:]])
    return {"path": path, "lines": lines[:most], "truncated": len(lines) > most}


# -- the walk -------------------------------------------------------------------------------

def _ref(r) -> dict:
    return r.model_dump(by_alias=True, mode="json")


def _slim(m) -> dict:
    return m.model_dump(by_alias=True, mode="json", exclude_defaults=True)


def _head(ev, slim=False) -> dict:
    return ev.model_dump(by_alias=True, mode="json", exclude={"conditions", "actions"}, exclude_defaults=slim)


def _node_info(lst: str, index: int, r) -> dict:
    return {"list": lst, "index": index, "type": r.node, "as": r.as_}


class _Diff:
    def __init__(self, tx: _Text):
        self.tx = tx
        self.out: list[Change] = []

    def add(self, c: Change, old, new) -> None:
        c.raw = _raw(c.path, old, new)
        self.out.append(c)

    # fields of a ref or event header
    def _fields(self, c: Change, pairs, node_type: str | None) -> None:
        for name, x, y in pairs:
            label = self.tx.param(node_type, name) if node_type and name not in (
                "as", "irreversible", "major") else self.tx.field(name)
            c.fields.append({"name": name, "label": label, "before": _fmt(x), "after": _fmt(y)})
        if len(c.fields) == 1:
            c.before, c.after = c.fields[0]["before"], c.fields[0]["after"]

    def refs(self, base: dict, where: str, lst: str, old, new) -> None:
        """Align two lists of node refs so an insert in the middle is one `new`."""
        a = [json.dumps(_ref(r), sort_keys=True) for r in old]
        b = [json.dumps(_ref(r), sort_keys=True) for r in new]
        for op, i1, i2, j1, j2 in difflib.SequenceMatcher(None, a, b, autojunk=False).get_opcodes():
            if op == "equal":
                continue
            olds, news = list(range(i1, i2)), list(range(j1, j2))
            while olds or news:
                if olds and news and old[olds[0]].node == new[news[0]].node:
                    i, j = olds.pop(0), news.pop(0)
                    self.node_changed(base, where, lst, i, j, old[i], new[j])
                elif news and (not olds or old[olds[0]].node != new[news[0]].node):
                    j = news.pop(0)
                    self.node_edge(base, where, lst, j, new[j], "new")
                else:
                    i = olds.pop(0)
                    self.node_edge(base, where, lst, i, old[i], "removed")

    def node_edge(self, base, where, lst, i, r, kind) -> None:
        c = Change(kind, "node", f"{where}[{i}]", node=_node_info(lst, i, r), **base)
        self.add(c, _slim(r) if kind == "removed" else None, _slim(r) if kind == "new" else None)

    def node_changed(self, base, where, lst, i, j, old, new) -> None:
        a, b = _ref(old), _ref(new)
        pairs = [(k, a[k], b[k]) for k in ("as", "irreversible", "major") if a[k] != b[k]]
        pairs += _leaf_diff(old.params, new.params)
        c = Change("changed", "node", f"{where}[{j}]", node=_node_info(lst, j, new), **base)
        self._fields(c, pairs, new.node)
        self.add(c, _slim(old), _slim(new))

    def events(self, base_lane: dict, where: str, old, new) -> None:
        oi, ni = {e.id: e for e in old}, {e.id: e for e in new}
        common_old = [e.id for e in old if e.id in ni]
        common_new = [e.id for e in new if e.id in oi]
        if common_old != common_new:
            c = Change("changed", "event", where, **base_lane)
            c.fields.append({"name": "priority", "label": self.tx.field("priority"),
                             "before": _JOIN.join(common_old), "after": _JOIN.join(common_new)})
            c.before, c.after = c.fields[0]["before"], c.fields[0]["after"]
            self.add(c, {"events": common_old}, {"events": common_new})
        for e in new:
            at = f"{where}.{e.id}"
            base = dict(base_lane, event=e.id)
            if e.id not in oi:
                self.add(Change("new", "event", at, **base), None, _slim(e))
                continue
            was = oi[e.id]
            pairs = _leaf_diff(_head(was), _head(e))
            if pairs:
                c = Change("changed", "event", at, **base)
                self._fields(c, self._group_expect(pairs, was, e), None)
                self.add(c, _head(was, True), _head(e, True))
            self.refs(base, f"{at}.conditions", "conditions", was.conditions, e.conditions)
            self.refs(base, f"{at}.actions", "actions", was.actions, e.actions)
        for e in old:
            if e.id not in ni:
                self.add(Change("removed", "event", f"{where}.{e.id}", **dict(base_lane, event=e.id)), _slim(e), None)

    @staticmethod
    def _group_expect(pairs, was, now):
        """`expect` appearing or vanishing is one field, not its four leaves."""
        if (was.expect is None) != (now.expect is None):
            keep = [p for p in pairs if not p[0].startswith("expect")]
            return keep + [("expect", None if was.expect is None else _slim(was.expect),
                            None if now.expect is None else _slim(now.expect))]
        return pairs

    def states(self, old: LoadedScenario, new: LoadedScenario) -> None:
        os_, ns = old.scenario.states, new.scenario.states
        for sid, st in ns.items():
            base = {"lane": "state", "state": sid}
            if sid not in os_:
                self.add(Change("new", "state", f"states.{sid}", **base), None, _slim(st))
                continue
            was = os_[sid]
            self.refs(dict(base), f"states.{sid}.identify", "identify", was.identify, st.identify)
            self.refs(dict(base), f"states.{sid}.perceive", "perceive", was.perceive, st.perceive)
            self.events(base, f"states.{sid}.events", was.events, st.events)
        for sid, st in os_.items():
            if sid not in ns:
                self.add(Change("removed", "state", f"states.{sid}", lane="state", state=sid), _slim(st), None)

    def scenario_wide(self, old: LoadedScenario, new: LoadedScenario) -> None:
        skip = set(_SKIPPED_SETTINGS)
        a = old.scenario.model_dump(by_alias=True, mode="json", exclude=skip)
        b = new.scenario.model_dump(by_alias=True, mode="json", exclude=skip)
        keyed = ("counters", "collections", "flags")
        for k in a:
            if k in keyed:
                self.keyed(k, a[k], b[k])
                continue
            for path, x, y in _leaf_diff({k: a[k]}, {k: b[k]}):
                kind = "changed"
                c = Change(kind, "scenario", path)
                c._args["field"] = self.tx.setting(path)
                c.before, c.after = _fmt(x), _fmt(y)
                c.fields = [{"name": path, "label": c._args["field"], "before": c.before, "after": c.after}]
                self.add(c, _nested(path, x), _nested(path, y))

    def keyed(self, group: str, old: list, new: list) -> None:
        oi, ni = {x["name"]: x for x in old}, {x["name"]: x for x in new}
        for name, item in ni.items():
            c = Change("new" if name not in oi else "changed", "scenario", f"{group}.{name}")
            c._args["field"] = f"{self.tx.setting(group)} {name}"
            if name not in oi:
                c.after = name
                self.add(c, None, item)
            elif oi[name] != item:
                pairs = [(k, x, y) for k, x, y in _leaf_diff(oi[name], item)]
                self._fields(c, pairs, None)
                self.add(c, oi[name], item)
        for name, item in oi.items():
            if name not in ni:
                c = Change("removed", "scenario", f"{group}.{name}")
                c._args["field"] = f"{self.tx.setting(group)} {name}"
                c.before = name
                self.add(c, item, None)


def _nested(path: str, value):
    out: object = value
    for part in reversed(path.split(".")):
        out = {part: out}
    return out if value is not None else None


# -- template files ---------------------------------------------------------------------------

def _template_files(loaded: LoadedScenario) -> dict[str, bytes]:
    root = loaded.templates.root
    if not root.is_dir():
        return {}
    return {p.relative_to(loaded.root).as_posix(): p.read_bytes()
            for p in sorted(root.rglob("*.png")) if p.is_file()}


def _refs_of(loaded: LoadedScenario):
    """(base, where, list, index, ref) for every node ref of a scenario, in reading order."""
    s = loaded.scenario
    for sid, st in s.states.items():
        base = {"lane": "state", "state": sid}
        for lst in ("identify", "perceive"):
            for i, r in enumerate(getattr(st, lst)):
                yield base, f"states.{sid}.{lst}[{i}]", lst, i, r
        for e in st.events:
            yield from _event_refs(base | {"event": e.id}, f"states.{sid}.events.{e.id}", e)
    for lane, name, events in (("global", "global_events", s.global_events), ("unknown", "on_unknown", s.on_unknown)):
        for e in events:
            yield from _event_refs({"lane": lane, "state": None, "event": e.id}, f"{name}.{e.id}", e)


def _event_refs(base, where, e):
    for lst in ("conditions", "actions"):
        for i, r in enumerate(getattr(e, lst)):
            yield base, f"{where}.{lst}[{i}]", lst, i, r


def _scan(params, found: set[tuple[str, str]]) -> None:
    """(kind, name) of every template and glyph folder a params dict names, nested refs included."""
    if isinstance(params, dict):
        for k, v in params.items():
            if k == "template" and isinstance(v, str):
                found.add(("t", v))
            elif k == "lookalikes" and isinstance(v, list):
                found.update(("t", x) for x in v if isinstance(x, str))
            elif k == "glyphs" and isinstance(v, str):
                found.add(("g", v.strip("/")))
            else:
                _scan(v, found)
    elif isinstance(params, list):
        for v in params:
            _scan(v, found)


def _names(r) -> set[tuple[str, str]]:
    found: set[tuple[str, str]] = set()
    _scan(r.params, found)
    return found


def _file_names(rel_in_templates: str) -> tuple[tuple[str, str], tuple[str, str] | None]:
    """The template name a file belongs to (`go.v2.png` -> go) and its glyph folder, if it sits in one."""
    stem = re.sub(r"\.png$", "", rel_in_templates)
    stem = re.sub(r"\.v\d+$", "", stem)
    folder = rel_in_templates.rsplit("/", 1)[0] if "/" in rel_in_templates else None
    return ("t", stem), (("g", folder) if folder else None)


def template_changes(before: LoadedScenario, after: LoadedScenario) -> list[Change]:
    old, new = _template_files(before), _template_files(after)
    prefix = after.templates.root.relative_to(after.root).as_posix().rstrip("/") + "/"
    out = []
    for path in sorted(set(old) | set(new)):
        if old.get(path) == new.get(path):
            continue
        kind = "new" if path not in old else "removed" if path not in new else "changed"
        loaded = before if kind == "removed" else after
        rel = path[len(prefix):] if path.startswith(prefix) else path
        tname, gname = _file_names(rel)
        uses = []
        for base, where, lst, i, r in _refs_of(loaded):
            names = _names(r)
            if tname in names or (gname and gname in names):
                uses.append({"path": where, "lane": base["lane"], "state": base.get("state"),
                             "event": base.get("event"), "node": _node_info(lst, i, r)})
        c = Change(kind, "template", path, files=[{"path": path, "kind": kind}], uses=uses)
        c.glyph = bool(gname) and not any(tname in _names(r) for _, _, _, _, r in _refs_of(loaded))
        c._args["names"] = (tname, gname)
        out.append(c)
    return out


# -- the scenario's own code ------------------------------------------------------------------

def code_changes(before: LoadedScenario, after: LoadedScenario) -> list[Change]:
    """The files of `nodes/` that differ, as text: nothing here imports them. One that is not text,
    or is too long to show, has no lines."""
    if before.version == after.version:
        return []
    old, new = ({p.relative_to(x.root).as_posix(): p.read_bytes() for p in code_files(x.root)} for x in (before, after))
    changed = [p for p in sorted(set(old) | set(new)) if old.get(p) != new.get(p)]
    if not changed:
        return []
    said_old, said_new = read_code(before.root), read_code(after.root)
    was, now = ({f["path"]: f["text"] for f in x["files"]} for x in (said_old, said_new))
    out = []
    for path in changed:
        kind = "new" if path not in old else "removed" if path not in new else "changed"
        loaded, said = (before, said_old) if kind == "removed" else (after, said_new)
        c = Change(kind, "code", path, files=[{"path": path, "kind": kind}])
        made = {n["node"] for n in said["nodes"] if n["file"] == path}
        c.uses = [{"path": where, "lane": base["lane"], "state": base.get("state"), "event": base.get("event"),
                   "node": _node_info(lst, i, r)} for base, where, lst, i, r in _refs_of(loaded) if r.node in made]
        c.raw = _raw_lines(path, (was.get(path) or "").splitlines(), (now.get(path) or "").splitlines(),
                           CODE_MAX_LINES, 3)
        out.append(c)
    return out


def diff_scenarios(before: LoadedScenario, after: LoadedScenario, lang: str = "en") -> list[Change]:
    """Every change from `before` to `after`, numbered in reading order."""
    tx = _Text(lang)
    d = _Diff(tx)
    d.states(before, after)
    d.events({"lane": "global", "state": None}, "global_events", before.scenario.global_events, after.scenario.global_events)
    d.events({"lane": "unknown", "state": None}, "on_unknown", before.scenario.on_unknown, after.scenario.on_unknown)
    d.scenario_wide(before, after)
    tpl = template_changes(before, after)
    # a changed node names the template files it reads that also changed
    by_name: dict[tuple[str, str], list[Change]] = {}
    for c in tpl:
        for name in c._args["names"]:
            if name:
                by_name.setdefault(name, []).append(c)
    refs = {w: r for _, w, _, _, r in _refs_of(after)}
    for c in d.out:
        if c.scope == "node" and c.kind != "removed" and c.path in refs:
            hit = {id(x): x for name in _names(refs[c.path]) for x in by_name.get(name, [])}
            c.files = [dict(x.files[0]) for x in hit.values()]
    out = d.out + code_changes(before, after) + tpl
    for n, c in enumerate(out, 1):
        c.n = n
        _describe(c, tx)
    return out



# -- which kept frames decide differently -------------------------------------------------------

def _resolve(auth, ref: str, seqs: dict[str, dict[str, int]]) -> dict:
    """A frame ref as {frame, run, seq} (a run's step) or {frame, incident, seq} (no step to jump to)."""
    kind, _, rest = ref.partition("/")
    if kind == "incident":
        bundle, _, seq = rest.rpartition("/")
        return {"frame": ref, "incident": bundle, "seq": int(seq)}
    run, _, fid = rest.rpartition("/")
    if run not in seqs:
        db = auth.ws.read_run(run)
        seqs[run] = {}
        if db is not None:
            with db:
                seqs[run] = {x["frame"]: x["seq"] for x in reversed(db.frames()) if x["seq"] is not None}
    hit = {"frame": ref, "run": run}
    if fid in seqs[run]:
        hit["seq"] = seqs[run][fid]
    return hit


def _claims(c: Change, live, draft) -> bool:
    fired = set(live[1]) ^ set(draft[1])
    if c.scope == "code":        # what its nodes are used in decides differently
        return any(u["event"] in fired if u["event"] else live[0] != draft[0] and u["state"] in (live[0], draft[0])
                   for u in c.uses)
    if c.event and c.event in fired:
        return True
    moved = live[0] != draft[0]
    return bool(moved and c.lane == "state" and c.state in (live[0], draft[0]) and
                (c.scope == "state" or (c.node and c.node["list"] in ("identify", "perceive"))))


def attribute(changes: list[Change], verify: dict | None, auth, scenario: str) -> list[dict]:
    """Give each change the kept frames whose decision differs because of it; returns the
    frames no change explains. A draft that was never verified leaves `hits` None. Only
    frames that still exist were replayed, and each frame is replayed alone, so a change
    whose effect needs earlier steps (a counter, a cooldown) is not credited with them."""
    if verify is None:
        for c in changes:
            c.hits = None
        return []
    seqs: dict[str, dict[str, int]] = {}
    for c in changes:
        c.hits = []
    unattributed = []
    for fc in verify.get("changed", []):
        live, draft = fc["live"], fc["draft"]
        hit = _resolve(auth, fc["frame"], seqs)
        owners = [c for c in changes if c.scope != "template" and _claims(c, live, draft)]
        for c in owners:
            c.hits.append(hit)
        if not owners:
            unattributed.append(hit)
    return unattributed


# -- the document ---------------------------------------------------------------------------------

def _places(changes: list[Change]) -> list[str]:
    out: list[str] = []
    for c in changes:
        p = c.state if c.lane == "state" and c.state else c.lane or ("code" if c.scope == "code" else "scenario")
        if p not in out:
            out.append(p)
    return out


def document(auth, scenario: str, ref: str, lang: str) -> dict:
    """What draft `ref` changes against the live version, for the panel and for agents."""
    _Text(lang)  # refuse an unknown language before any work
    d = auth.draft(scenario, ref)
    live = len(auth.versions(scenario))
    # A draft that does not go with the live version is compared with the version it was made
    # from: what it was meant to change, not what it lacks of the newer versions.
    clash = auth.conflict(scenario, ref)
    against = {"ref": "live", "version": live} if clash is None else \
        {"ref": f"v{d.base_version}", "version": d.base_version}
    title, _, why = d.reason.partition("\n")
    stamp = json.dumps(d.verify, sort_keys=True)
    key = (scenario, auth._shown(scenario, ref), auth._commit_of(scenario, "live"), lang, stamp)
    cache = auth.__dict__.setdefault("_changes_cache", {})
    if key not in cache:
        cs = diff_scenarios(auth.look(scenario, against["ref"]), auth.look(scenario, ref), lang)
        unattributed = attribute(cs, d.verify, auth, scenario)
        v = d.verify
        cache[key] = {
            "against": against, "stale": d.base_version < live,
            "conflict": None if clash is None else {"files": clash.paths, "text": str(clash)},
            "changes": [c.to_json() for c in cs], "places": _places(cs), "unattributed": unattributed,
            "verify": None if v is None else {
                "checked": v.get("frames_checked", 0), "identified": v.get("frames_identified", 0),
                "changed": len(v.get("changed", [])), "proven": bool(v.get("proven")),
                "why_not": v.get("why_not", ""), "at_run": None}}
        if len(cache) > 64:
            cache.pop(next(iter(cache)))
    got = json.loads(json.dumps(cache[key]))  # a copy: callers may edit it
    return {"draft": d.n, "ref": d.ref, "author": {"kind": d.author.kind, "name": d.author.name},
            "title": title.strip(), "why": why.strip() or None, "state": d.state,
            "base_version": d.base_version, **got}
