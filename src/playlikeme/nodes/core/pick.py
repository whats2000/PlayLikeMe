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

from pydantic import BaseModel, ConfigDict, Field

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
    spec = NodeSpec(id="core.pick", version="1.0.0", kind=Kind.PERCEPTION,
                    effects=frozenset(), params=PickParams)

    def run(self, ctx, params: PickParams) -> Result:
        found = ctx.results.get(params.items[len("result."):])
        if found is None or found.verdict is not Verdict.TRUE or not isinstance(found.value, tuple):
            return self._unknown(f"{params.items} is not a confirmed list")
        items = found.value
        ranks = [(_number(it.fields.get(params.rank_by)) if params.rank_by else 0.0) for it in items]
        if params.monotonic and params.rank_by:
            ranks = self._enforce_order(ranks, params.monotonic)
        eligible, unknown = [], 0
        for i, it in enumerate(items):
            checks = [_clause(c, it.fields) for c in params.where]
            if any(ok is None for ok in checks) or ranks[i] is None:
                unknown += 1
                continue
            if all(checks):
                eligible.append(i)
        if not eligible:
            if unknown:
                return self._unknown(f"no item qualifies, {unknown} could not be read")
            return Result(Verdict.FALSE, value=None, confidence=1.0,
                          evidence=[Evidence(self.spec.id, None, None, "no item qualifies")])
        sign = -1 if params.order == "desc" else 1
        best = min(eligible, key=lambda i: (sign * ranks[i], i)) if params.rank_by else eligible[0]
        guard = params.refuse_when_unknown_below
        if guard is not None and params.rank_by and ranks[best] < guard and \
                any(r is None for r in ranks):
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
        return Result(Verdict.TRUE, value=item, confidence=item.score, position=position,
                      evidence=[Evidence(self.spec.id, box, item.score, f"item {best} chosen")])

    def _unknown(self, note: str) -> Result:
        return Result(Verdict.UNKNOWN, evidence=[Evidence(self.spec.id, None, None, note)])

    @staticmethod
    def _enforce_order(ranks: list, order: str) -> list:
        """An item whose rank breaks the expected order is treated as misread."""
        out, last = [], None
        for r in ranks:
            if r is not None and last is not None and (r > last if order == "desc" else r < last):
                out.append(None)
                continue
            out.append(r)
            if r is not None:
                last = r
        return out
