# PlayLikeMe - core.pick: choose an item by rules
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""core.pick chooses one item from a list whose fields have been read.

An item qualifies when every `where` clause holds. With `rank_by`, the best
qualifying item wins (the earlier one on a tie); without it, the first
qualifying item does. A clause or rank on an UNKNOWN field never counts as
satisfied: such an item is "unknown", not "disqualified".

- FALSE ("no item qualifies") only when every item was read and none qualifies.
- UNKNOWN when nothing qualifies and some items were unknown, or when the
  guard refuses: the best is below `refuse_when_unknown_below` while an item
  that might be better could not be read.
- `monotonic` says the rank is expected to fall (or rise) along the list; an
  item that breaks the order is treated as misread (UNKNOWN)."""
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from playlikeme.nodes.core.collect import known, same_item
from playlikeme.nodes.protocol import Evidence, Kind, Node, NodeSpec, Result, Verdict
from playlikeme.nodes.registry import register

_OPS = {">": lambda a, b: a > b, ">=": lambda a, b: a >= b, "==": lambda a, b: abs(a - b) < 1e-9,
        "<=": lambda a, b: a <= b, "<": lambda a, b: a < b}


class _Clause(BaseModel):
    model_config = ConfigDict(extra="forbid")
    field: str


class IsTrue(_Clause):
    is_true: bool


class Equals(_Clause):
    equals: str


class Compare(_Clause):
    op: Literal[">", ">=", "==", "<=", "<"]
    value: float


Clause = IsTrue | Equals | Compare


class PickParams(BaseModel):
    items: str = Field(pattern=r"^result\.[a-z][a-z0-9_]*$")
    where: list[Clause] = []
    rank_by: str | None = None
    order: Literal["desc", "asc"] = "desc"
    refuse_when_unknown_below: float | None = None
    monotonic: Literal["desc", "asc"] | None = None
    target: str | None = None
    min_items: int = Field(1, ge=0)   # fewer items than this is UNKNOWN, not "none qualifies"
    exclude: str | None = None        # a collection of items already tried
    exclude_by: str | None = None     # the field that identifies an item
    exclude_same_by: Literal["appearance", "value"] = "appearance"
    exclude_same_above: float = Field(0.93, ge=0, le=1)
    guard_labels: list[str] | None = None   # only unread items whose guard_by field is one of these (or unread) count against the guard
    guard_by: str | None = None             # the field that holds an item's label

    @model_validator(mode="after")
    def guard_needs_rank(self):
        if self.refuse_when_unknown_below is not None and self.rank_by is None:
            raise ValueError("refuse_when_unknown_below needs rank_by")
        if self.monotonic is not None and self.rank_by is None:
            raise ValueError("monotonic needs rank_by")
        if (self.exclude is None) != (self.exclude_by is None):
            raise ValueError("exclude and exclude_by go together")
        if (self.guard_labels is None) != (self.guard_by is None):
            raise ValueError("guard_labels and guard_by go together")
        if self.guard_labels is not None and self.refuse_when_unknown_below is None:
            raise ValueError("guard_labels needs refuse_when_unknown_below")
        return self

    def fields_used(self) -> list[str]:
        names = [c.field for c in self.where] + [self.rank_by, self.target, self.exclude_by, self.guard_by]
        return [n for n in names if n]


def _label(item, field: str) -> str | None:
    r = item.fields.get(field)
    return r.value if r is not None and r.verdict is Verdict.TRUE else None


def _number(result) -> float | None:
    if result is None or result.verdict is not Verdict.TRUE or isinstance(result.value, bool):
        return None
    try:
        return float(result.value)
    except (TypeError, ValueError):
        return None


def _clause(c: Clause, fields: dict) -> bool | None:
    """True / False, or None when the field is unknown."""
    r = fields.get(c.field)
    if r is None or r.verdict is Verdict.UNKNOWN:
        return None
    if isinstance(c, IsTrue):
        return (r.verdict is Verdict.TRUE) == c.is_true
    if isinstance(c, Equals):
        return r.verdict is Verdict.TRUE and str(r.value) == c.equals
    n = _number(r)
    return None if n is None else _OPS[c.op](n, c.value)


@register
class Pick(Node):
    spec = NodeSpec(id="core.pick", version="1.2.0", kind=Kind.PERCEPTION,
                    effects=frozenset(), params=PickParams)
    collection_fields = ("exclude",)

    def run(self, ctx, params: PickParams) -> Result:
        found = ctx.results.get(params.items[len("result."):])
        if found is None or found.verdict is not Verdict.TRUE or not isinstance(found.value, tuple):
            return self._unknown(f"{params.items} is not a confirmed list")
        items = found.value
        if len(items) < params.min_items:
            return self._unknown(f"{len(items)} items to choose from (needs {params.min_items}); "
                                 f"an empty list says nothing about the screen")
        ranks = [(_number(it.fields.get(params.rank_by)) if params.rank_by else 0.0) for it in items]
        if params.monotonic and params.rank_by:
            ranks = self._enforce_order(ranks, params.monotonic)
        tried = ctx.values.collection(params.exclude) if params.exclude else ()
        eligible, unknown, excluded = [], [], 0
        for i, it in enumerate(items):
            if params.exclude:
                mine = it.fields.get(params.exclude_by)
                if not known(mine, params.exclude_same_by):
                    unknown.append(i)          # cannot tell whether it was tried
                    continue
                if any(same_item(mine, old.fields.get(params.exclude_by), params.exclude_same_above,
                                 params.exclude_same_by) for old in tried):
                    excluded += 1
                    continue
            checks = [_clause(c, it.fields) for c in params.where]
            if any(ok is False for ok in checks):
                continue                       # one failed rule settles it, whatever else is unread
            if any(ok is None for ok in checks) or ranks[i] is None:
                unknown.append(i)
                continue
            eligible.append(i)
        if not eligible:
            if unknown:
                return self._unknown(f"no item qualifies, {len(unknown)} could not be read")
            note = "no item qualifies" + (f" ({excluded} already tried)" if excluded else "")
            return Result(Verdict.FALSE, value=None, confidence=1.0,
                          evidence=[Evidence(self.spec.id, None, None, note)])
        sign = -1 if params.order == "desc" else 1
        best = min(eligible, key=lambda i: (sign * ranks[i], i)) if params.rank_by else eligible[0]
        guard = params.refuse_when_unknown_below
        if guard is not None and ranks[best] < guard:
            # An item counts against the choice if it was not fully read and its
            # rank is unread or better than the best: it might be the better one.
            better = (lambda r: r > ranks[best]) if params.order == "desc" else (lambda r: r < ranks[best])
            # With guard_labels, only items that may carry one count: an unread
            # label might be one of them.
            counted = unknown if params.guard_labels is None else [
                i for i in unknown if _label(items[i], params.guard_by) in (None, *params.guard_labels)]
            if any(ranks[i] is None or better(ranks[i]) for i in counted):
                return self._unknown(f"best is {ranks[best]:g}, below {guard:g}, and an unread item "
                                     f"might be better")
        item = items[best]
        position, box = item.center(), item.box
        if params.target:
            t = item.fields.get(params.target)
            if t is None or t.verdict is not Verdict.TRUE or t.position is None:
                return self._unknown(f"the chosen item's {params.target} is not confirmed")
            position = t.position
            box = next((e.region for e in t.evidence if e.region is not None), box)
        used = [item.fields.get(n) for n in params.fields_used()]
        confidence = min([item.score] + [r.confidence for r in used if r is not None])
        return Result(Verdict.TRUE, value=item, confidence=confidence, position=position,
                      evidence=[Evidence(self.spec.id, box, item.score, f"item {best} chosen")])

    def _unknown(self, note: str) -> Result:
        return Result(Verdict.UNKNOWN, evidence=[Evidence(self.spec.id, None, None, note)])

    @staticmethod
    def _enforce_order(ranks: list, order: str) -> list:
        """Keep the longest run of known ranks that follows the expected order
        (the earliest such run on a tie); every other rank is treated as misread.
        One early misread therefore cannot discredit the correct items after it."""
        known = [i for i, r in enumerate(ranks) if r is not None]
        fits = (lambda a, b: a >= b) if order == "desc" else (lambda a, b: a <= b)
        best_len, prev = {}, {}
        for k, i in enumerate(known):
            best_len[i], prev[i] = 1, None
            for j in known[:k]:
                if fits(ranks[j], ranks[i]) and best_len[j] + 1 > best_len[i]:
                    best_len[i], prev[i] = best_len[j] + 1, j
        if not known:
            return ranks
        end = max(known, key=lambda i: (best_len[i], -i))
        keep = set()
        while end is not None:
            keep.add(end)
            end = prev[end]
        return [r if i in keep else None for i, r in enumerate(ranks)]
