# PlayLikeMe - core.each and core.count_true: read fields on every item
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""core.each runs child nodes on every item of a list, with the item as the
anchor for their regions; core.count_true counts how many checks hold.

A field that comes back UNKNOWN is data for core.pick, not a failure here."""
from pydantic import BaseModel, Field

from playlikeme.nodes.items import Item
from playlikeme.nodes.protocol import Effect, Evidence, Kind, Node, NodeSpec, Result, Verdict
from playlikeme.nodes.registry import register
from playlikeme.scenario.schema import NodeRef


class EachParams(BaseModel):
    items: str = Field(pattern=r"^result\.[a-z][a-z0-9_]*$")
    fields: dict[str, NodeRef] = Field(min_length=1)


@register
class Each(Node):
    spec = NodeSpec(id="core.each", version="1.0.0", kind=Kind.PERCEPTION,
                    effects=frozenset({Effect.READ_SCREEN}), params=EachParams)
    child_fields = ("fields",)
    item_scope = True

    def run(self, ctx, params: EachParams) -> Result:
        found = ctx.results.get(params.items[len("result."):])
        if found is None or found.verdict is not Verdict.TRUE or not isinstance(found.value, tuple):
            return Result(Verdict.UNKNOWN, evidence=[
                Evidence(self.spec.id, None, None, f"{params.items} is not a confirmed list")])
        out = []
        for item in found.value:
            fields = dict(item.fields)
            scope = dict(ctx.results)          # later fields may use earlier ones: result.<field>
            for name, ref in params.fields.items():
                fields[name] = scope[name] = ctx.run_child(ref, item, scope)
            out.append(Item(item.box, item.score, fields))
        return Result(Verdict.TRUE, value=tuple(out), confidence=found.confidence,
                      evidence=[Evidence(self.spec.id, None, None, f"{len(out)} items read")])


class CountParams(BaseModel):
    checks: list[NodeRef] = Field(min_length=1)
    equals: str | None = None   # count checks whose value equals this label, else TRUE checks


@register
class CountTrue(Node):
    spec = NodeSpec(id="core.count_true", version="1.0.0", kind=Kind.PERCEPTION,
                    effects=frozenset({Effect.READ_SCREEN}), params=CountParams)
    child_fields = ("checks",)

    def run(self, ctx, params: CountParams) -> Result:
        results = [ctx.run_child(ref, ctx.item) for ref in params.checks]
        if any(r.verdict is Verdict.UNKNOWN for r in results):
            return Result(Verdict.UNKNOWN, evidence=[
                Evidence(self.spec.id, None, None, "a check is unknown")])
        if params.equals is None:
            n = sum(r.verdict is Verdict.TRUE for r in results)
        else:
            n = sum(r.verdict is Verdict.TRUE and r.value == params.equals for r in results)
        return Result(Verdict.TRUE, value=n, confidence=1.0,
                      evidence=[Evidence(self.spec.id, None, None, f"{n} of {len(results)} counted")])
