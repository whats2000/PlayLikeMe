# PlayLikeMe - core.color_fraction: how much of a region matches a colour rule
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""core.color_fraction: the share of a region's pixels that satisfy a colour
rule, as a value between 0 and 1 for core.compare to decide on."""
from pydantic import BaseModel, Field

from playlikeme.nodes.colour import ColourRule, rule_mask
from playlikeme.nodes.preprocess import search_area
from playlikeme.nodes.protocol import Effect, Evidence, Kind, Node, NodeSpec, Result, Verdict
from playlikeme.nodes.regions import RegionSpec
from playlikeme.nodes.registry import register


class FractionParams(BaseModel):
    region: RegionSpec
    rule: ColourRule = Field(min_length=1)


@register
class ColorFraction(Node):
    spec = NodeSpec(id="core.color_fraction", version="1.0.0", kind=Kind.PERCEPTION,
                    effects=frozenset({Effect.READ_SCREEN}), params=FractionParams)

    def run(self, ctx, params: FractionParams) -> Result:
        sa = search_area(ctx, self.spec.id, params.region, None)
        if isinstance(sa, Result):
            return sa
        fraction = float(rule_mask(sa.pixels, params.rule).mean())
        return Result(Verdict.TRUE, value=fraction, confidence=1.0,
                      evidence=[Evidence(self.spec.id, None, fraction, f"{fraction:.3f} of pixels",
                                         sa.pixels.copy())])
