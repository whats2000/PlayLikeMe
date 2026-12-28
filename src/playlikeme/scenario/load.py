# PlayLikeMe - load and check a scenario file
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""Load a scenario and check everything that can be checked before it runs.

A scenario is refused whole or loaded whole: never half-loaded. Its own code (`nodes/`) runs only when
the caller passes a `Code`, which says that the person trusted it."""
import hashlib
from dataclasses import dataclass
from pathlib import Path

import yaml
from pydantic import BaseModel, ValidationError

from playlikeme.nodes.local import BUILT_IN, Code, CodeError, Nodes, Unexamined, code_files, nodes_of
from playlikeme.nodes.preprocess import has_detail
from playlikeme.nodes.regions import contains_item_anchor
from playlikeme.nodes.protocol import Effect, Kind
from playlikeme.nodes.registry import UnknownNode
from playlikeme.nodes.templates import TemplateStore
from playlikeme.scenario.schema import SCHEMA_VERSION, Event, NodeRef, Scenario


class ScenarioError(Exception):
    """The scenario cannot be loaded; the message says where and why."""


class _UniqueKeyLoader(yaml.SafeLoader):
    """YAML would silently keep the last of two equal keys; a scenario refuses them."""

    def construct_mapping(self, node, deep=False):
        seen = set()
        for key_node, _ in node.value:
            key = self.construct_object(key_node, deep=deep)
            if key in seen:
                raise yaml.constructor.ConstructorError(
                    None, None, f"duplicate key {key}", key_node.start_mark)
            seen.add(key)
        return super().construct_mapping(node, deep)


@dataclass
class LoadedScenario:
    scenario: Scenario
    root: Path
    templates: TemplateStore
    version: str
    params: dict[int, BaseModel]
    file: Path | None = None    # the scenario file it was loaded from
    code: Code | None = None    # its own code was allowed to run
    nodes: Nodes = BUILT_IN     # what its refs resolve to

    def params_for(self, ref: NodeRef) -> BaseModel:
        return self.params[id(ref)]


_SLOT_KINDS = {"identify": (Kind.CONDITION, Kind.PERCEPTION),
               "conditions": (Kind.CONDITION, Kind.PERCEPTION),
               "actions": (Kind.ACTION,)}


def load_scenario(path: Path, id: str | None = None, code: Code | None = None) -> LoadedScenario:
    """`id` is what the scenario goes by where it is kept (its folder's name): it takes the place
    of the file's own, which two copies of one scenario share. `code`: the person trusted the
    scenario, so its own nodes are imported and checked; without it none of its code runs."""
    path = Path(path)
    raw_bytes = path.read_bytes()
    try:
        raw = yaml.load(raw_bytes.decode("utf-8-sig"), Loader=_UniqueKeyLoader)
    except yaml.YAMLError as e:
        raise ScenarioError(f"{path.name} is not valid YAML: {e}") from None
    if not isinstance(raw, dict):
        raise ScenarioError(f"{path.name} is not a scenario")
    version = raw.get("schema_version")
    if type(version) is int and version > SCHEMA_VERSION:
        needs = f"PlayLikeMe {raw['requires']} or later" if raw.get("requires") else "a newer PlayLikeMe"
        raise ScenarioError(f"this scenario needs {needs}")
    try:
        scenario = Scenario.model_validate(raw)
    except ValidationError as e:
        raise ScenarioError(_short(e)) from None
    if id is not None:
        scenario = scenario.model_copy(update={"id": id})
    root = path.parent
    if not (root / scenario.templates).resolve().is_relative_to(root.resolve()):
        raise ScenarioError(f"templates: {scenario.templates} leaves the scenario folder")
    templates = TemplateStore(root / scenario.templates)
    try:
        nodes = nodes_of(root, code)
    except CodeError as e:
        raise ScenarioError(str(e)) from None
    params = _Checker(scenario, templates, nodes).run()
    return LoadedScenario(scenario, root, templates, _version(raw_bytes, templates.root, root), params, path, code, nodes)


class _Checker:
    def __init__(self, scenario: Scenario, templates: TemplateStore, nodes: Nodes = BUILT_IN):
        self.s = scenario
        self.nodes = nodes
        self.templates = templates
        self.counters = {c.name for c in scenario.counters}
        self.collections = {c.name for c in scenario.collections}
        self.flags = {f.name for f in scenario.flags}
        self.item_fields: dict[str, set[str]] = {}   # result name -> fields its items carry
        self.params: dict[int, BaseModel] = {}

    def run(self) -> dict[int, BaseModel]:
        seen: set[str] = set()
        for name, state in self.s.states.items():
            self.refs(f"states.{name}.identify", "identify", state.identify, trigger=False)
            for i, ref in enumerate(state.perceive):
                if not ref.as_:
                    raise ScenarioError(f"states.{name}.perceive[{i}]: needs an 'as' name so events can read it")
            perceived = self.refs(f"states.{name}.perceive", "conditions", state.perceive, trigger=False)
            if not any(self.reads_screen(r) for r in state.identify):
                raise ScenarioError(f"states.{name}.identify: needs at least one condition "
                                    f"that reads the screen")
            for j, event in enumerate(state.events):
                self.event(f"states.{name}.events[{j}]", event, seen, perceived)
        for j, event in enumerate(self.s.global_events):
            self.event(f"global_events[{j}]", event, seen)
        for j, event in enumerate(self.s.on_unknown):
            where = f"on_unknown[{j}]"
            self.event(where, event, seen)
            for i, ref in enumerate(event.actions):
                if ref.irreversible or Effect.IRREVERSIBLE in self.nodes.resolve(ref.node, ref.major).spec.effects:
                    raise ScenarioError(f"{where}.actions[{i}]: recovery actions must be reversible")
        return self.params

    def event(self, where: str, event: Event, seen: set[str], base: dict[str, str] | None = None) -> None:
        if event.id in seen:
            raise ScenarioError(f"{where}: duplicate event id {event.id}")
        seen.add(event.id)
        defined = self.refs(f"{where}.conditions", "conditions", event.conditions,
                            trigger=event.type == "trigger", defined=base)
        self.refs(f"{where}.actions", "actions", event.actions, trigger=False, defined=defined)
        if event.expect and event.expect.state not in self.s.states:
            raise ScenarioError(f"{where}: expects unknown state {event.expect.state}")
        irreversible = any(ref.irreversible or Effect.IRREVERSIBLE in self.nodes.resolve(ref.node, ref.major).spec.effects
                           for ref in event.actions)
        if irreversible and event.expect and event.expect.on_timeout == "continue" \
                and not event.expect.retry_after_irreversible:
            raise ScenarioError(f"{where}: on_timeout: continue after an irreversible action can commit twice "
                                f"if the first one lands late; set retry_after_irreversible: true to accept that")

    def refs(self, where: str, slot: str, refs: list[NodeRef], trigger: bool,
             defined: dict[str, str] | None = None) -> dict[str, str]:
        defined = dict(defined or {})
        timers_ok = slot == "conditions" and not where.endswith(".perceive")
        for i, ref in enumerate(refs):
            here = f"{where}[{i}]"
            try:
                cls = self.nodes.resolve(ref.node, ref.major)
            except UnknownNode as e:
                raise ScenarioError(f"{here}: {e}") from None
            if ref.node == "core.timer" and not timers_ok:
                raise ScenarioError(f"{here}: core.timer belongs in event conditions")
            if cls is Unexamined:      # what it takes and gives is not known: only its name is
                self.params[id(ref)] = cls.spec.params.model_validate(ref.params)
                if ref.as_ in defined:
                    raise ScenarioError(f"{here}: {ref.as_} is already defined in this list")
                if ref.as_:
                    self.item_fields.pop(ref.as_, None)
                    defined[ref.as_] = ref.node
                continue
            spec = cls.spec
            if spec.kind not in _SLOT_KINDS[slot]:
                wanted = "an action" if slot == "actions" else "a condition or perception"
                raise ScenarioError(f"{here}: {spec.id} is a {spec.kind}, not {wanted}")
            if trigger and Effect.READ_SCREEN in spec.effects:
                raise ScenarioError(f"{here}: trigger events cannot read the screen ({spec.id})")
            try:
                model = spec.params.model_validate(ref.params)
            except ValidationError as e:
                raise ScenarioError(f"{here}: invalid params: {_short(e)}") from None
            self.check_values(here, cls, model, defined)
            self.params[id(ref)] = model
            self.children(here, cls, model, defined)
            if ref.as_:
                self.note_item_fields(ref.as_, spec.id, model)
            if ref.as_ in defined:
                raise ScenarioError(f"{here}: {ref.as_} is already defined in this list")
            if ref.as_:
                defined[ref.as_] = spec.id
        return defined

    def reads_screen(self, ref: NodeRef) -> bool:
        cls = self.nodes.resolve(ref.node, ref.major)
        return cls is Unexamined or (cls.spec.kind is Kind.CONDITION and Effect.READ_SCREEN in cls.spec.effects)

    def note_item_fields(self, name: str, node_id: str, model: BaseModel) -> None:
        """Remember which fields the items of a list result carry, so rules that
        name a field (pick, collect) can be checked."""
        if node_id == "core.each":
            inherited = self.item_fields.get(model.items[len("result."):], set())
            self.item_fields[name] = inherited | set(model.fields)
        elif node_id == "core.grid":
            self.item_fields[name] = {"label"} if model.labels else set()
        elif node_id == "core.find_all":
            self.item_fields[name] = set()
        else:
            self.item_fields.pop(name, None)

    def children(self, here: str, parent, model: BaseModel, defined: dict[str, str],
                 in_item: bool = False) -> None:
        """Validate child refs (core.each fields, core.count_true checks) like
        top-level refs; they may anchor to the current item, never send input,
        and never declare an effect their parent lacks."""
        for field in parent.child_fields:
            value = getattr(model, field)
            pairs = value.items() if isinstance(value, dict) else enumerate(value)
            scope = dict(defined)              # named fields can use earlier fields of the item
            child_in_item = in_item or parent.item_scope
            for key, ref in pairs:
                path = f"{here}.{field}.{key}"
                if isinstance(key, str) and key in defined:
                    raise ScenarioError(f"{path}: field {key} shadows an earlier result")
                try:
                    cls = self.nodes.resolve(ref.node, ref.major)
                except UnknownNode as e:
                    raise ScenarioError(f"{path}: {e}") from None
                if cls is Unexamined:
                    self.params[id(ref)] = cls.spec.params.model_validate(ref.params)
                    if isinstance(key, str):
                        scope[key] = ref.node
                    continue
                spec = cls.spec
                if spec.kind is Kind.ACTION:
                    raise ScenarioError(f"{path}: {spec.id} is an action; it cannot run inside {parent.spec.id}")
                if spec.id == "core.timer":
                    raise ScenarioError(f"{path}: core.timer belongs in event conditions")
                if Effect.SEND_INPUT in spec.effects or not spec.effects <= parent.spec.effects:
                    raise ScenarioError(f"{path}: {spec.id} cannot run inside {parent.spec.id} "
                                        f"(its effects exceed its parent's)")
                try:
                    child = spec.params.model_validate(ref.params)
                except ValidationError as e:
                    raise ScenarioError(f"{path}: invalid params: {_short(e)}") from None
                self.check_values(path, cls, child, scope, in_item=child_in_item)
                if child_in_item and getattr(child, "near_last", None):
                    raise ScenarioError(f"{path}: near_last is not allowed inside core.each fields "
                                        f"(every item would share one remembered position)")
                self.params[id(ref)] = child
                self.children(path, cls, child, scope, child_in_item)
                if isinstance(key, str):
                    scope[key] = spec.id

    def check_values(self, here: str, cls, model: BaseModel, defined: dict[str, str],
                     in_item: bool = False) -> None:
        own = model.model_dump(exclude=set(cls.child_fields))
        if not in_item and contains_item_anchor(own):
            raise ScenarioError(f"{here}: anchor item is only allowed inside core.each fields")
        if hasattr(model, "fields_used") and isinstance(getattr(model, "items", None), str):
            known = self.item_fields.get(model.items[len("result."):])
            if known is not None:
                for name in model.fields_used():
                    if name not in known:
                        raise ScenarioError(f"{here}: {name} is not a field of {model.items} "
                                            f"(its fields: {', '.join(sorted(known)) or 'none'})")
        for field in cls.source_fields:
            source = getattr(model, field)
            if source is not None and defined.get(source[len("result."):]) != "core.preprocess":
                raise ScenarioError(f"{here}: {field} {source} must name a core.preprocess "
                                    f"defined earlier in this list")
        for field in cls.flag_fields:
            if getattr(model, field) not in self.flags:
                raise ScenarioError(f"{here}: flag {getattr(model, field)} is not declared")
        for field in cls.collection_fields:
            name = getattr(model, field)
            if name is not None and name not in self.collections:
                raise ScenarioError(f"{here}: collection {name} is not declared")
        for field in cls.counter_fields:
            name = getattr(model, field)
            if name not in self.counters:
                raise ScenarioError(f"{here}: counter {name} is not declared")
        for field in cls.template_fields:
            value = getattr(model, field)
            names = value.values() if isinstance(value, dict) else value if isinstance(value, list) else [value]
            for name in names:
                try:
                    found = self.templates.files(name)
                except ValueError:
                    raise ScenarioError(f"{here}: template {name} leaves the templates folder") from None
                if not found:
                    raise ScenarioError(f"{here}: template {name} not found in {self.templates.root}")
                try:
                    images = self.templates.get(name)
                except ValueError:
                    raise ScenarioError(f"{here}: template {name} cannot be read as an image") from None
                if not any(has_detail(img) for img in images):
                    raise ScenarioError(f"{here}: template {name} has no detail (a flat image "
                                        f"matches anything)")
        for field in cls.glyph_fields:
            folder = getattr(model, field)
            try:
                self.templates.inside(folder)
            except ValueError:
                raise ScenarioError(f"{here}: glyph folder {folder} leaves the templates folder") from None
            if not (self.templates.root / folder).is_dir():
                raise ScenarioError(f"{here}: glyph folder {folder} not found")
            try:
                glyphs = self.templates.glyphs(folder)
            except ValueError as e:
                raise ScenarioError(f"{here}: glyph folder {folder}: {e}") from None
            flat = sorted(ch for ch, imgs in glyphs.items() if not any(has_detail(i) for i in imgs))
            if flat:
                raise ScenarioError(f"{here}: glyphs {', '.join(flat)} in {folder} have no detail")
        for text in _strings(own):
            if text.startswith("collection.") and text.endswith(".count") \
                    and text[len("collection."):-len(".count")] not in self.collections:
                raise ScenarioError(f"{here}: collection {text[len('collection.'):-len('.count')]} "
                                    f"is not declared")
            if text.startswith("counter.") and text[8:] not in self.counters:
                raise ScenarioError(f"{here}: counter {text[8:]} is not declared")
            if text.startswith("result.") and text[7:] not in defined:
                raise ScenarioError(f"{here}: {text} is not defined earlier in this list")


def _strings(value):
    if isinstance(value, str):
        yield value
    elif isinstance(value, dict):
        for v in value.values():
            yield from _strings(v)
    elif isinstance(value, (list, tuple)):
        for v in value:
            yield from _strings(v)


def _version(raw: bytes, template_root: Path, root: Path) -> str:
    """Of all that decides what a run does: the file, the templates, and the scenario's own code."""
    h = hashlib.sha256(raw)
    if template_root.is_dir():
        for p in sorted(template_root.rglob("*")):
            if p.is_file():
                h.update(p.relative_to(template_root).as_posix().encode())
                h.update(p.read_bytes())
    for p in code_files(root):
        h.update(p.relative_to(root).as_posix().encode())
        h.update(p.read_bytes())
    return h.hexdigest()[:12]


def _short(e: ValidationError) -> str:
    parts = []
    for err in e.errors()[:3]:
        loc = ".".join(str(x) for x in err["loc"])
        parts.append(f"{loc}: {err['msg']}" if loc else err["msg"])
    return "; ".join(parts)
