# PlayLikeMe - core.classify: which of several labelled templates a region shows
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""core.classify ranks a region against labelled templates (n-way). The
winner must clear the bar and beat the runner-up by a margin; otherwise the
region is UNKNOWN. Two states of one thing (an empty slot and a filled one)
are both recognised positively this way, never one inferred from the other."""
from pydantic import BaseModel, Field

from playlikeme.geometry import Point, Rect
from playlikeme.nodes.core.match import best_match
from playlikeme.nodes.preprocess import prepare, search_area
from playlikeme.nodes.protocol import Effect, Evidence, Kind, Node, NodeSpec, Result, Verdict
from playlikeme.nodes.regions import RegionSpec
from playlikeme.nodes.registry import register


class ClassifyParams(BaseModel):
    region: RegionSpec | None = None
    classes: dict[str, str] = Field(min_length=2)   # label -> template name
    threshold: float = Field(0.85, ge=0, le=1)
    min_margin: float = Field(0.05, ge=0, le=1)
    source: str | None = Field(None, pattern=r"^result\.")


@register
class Classify(Node):
    spec = NodeSpec(id="core.classify", version="1.0.0", kind=Kind.CONDITION,
                    effects=frozenset({Effect.READ_SCREEN}), params=ClassifyParams)
    template_fields = ("classes",)
    source_fields = ("source",)

    def run(self, ctx, params: ClassifyParams) -> Result:
        sa = search_area(ctx, self.spec.id, params.region, params.source)
        if isinstance(sa, Result):
            return sa
        scored = []
        for label, name in params.classes.items():
            found = best_match(sa.pixels, prepare(ctx.templates.get(name), sa.ops))
            if isinstance(found, str):
                return Result(Verdict.UNKNOWN, evidence=[
                    Evidence(self.spec.id, None, None, f"class {label}: {found}")])
            scored.append((found[0], label, found[1], found[2]))
        scored.sort(key=lambda s: -s[0])
        score, label, loc, tpl = scored[0]
        margin = score - scored[1][0]
        th, tw = tpl.shape[:2]
        a, b = sa.to_frame(loc), sa.to_frame(Point(loc.x + tw, loc.y + th))
        box = Rect(a.x, a.y, b.x - a.x, b.y - a.y)
        ok = score >= params.threshold and margin >= params.min_margin
        note = f"{label} {score:.3f}, margin {margin:.3f} over {scored[1][1]}"
        return Result(Verdict.TRUE if ok else Verdict.UNKNOWN, value=label if ok else None,
                      confidence=score, position=box.center(),
                      evidence=[Evidence(self.spec.id, box, score, note,
                                         sa.pixels[loc.y:loc.y + th, loc.x:loc.x + tw].copy(),
                                         bar=params.threshold)])
