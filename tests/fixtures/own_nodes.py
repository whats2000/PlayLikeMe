# PlayLikeMe - a scenario with nodes of its own, for tests
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""The toy scenario with a node of its own that chooses a row. Every file of its code writes its
name to the file `PLM_TEST_MARK` names when it runs, so a test sees whether any did."""
import io
import zipfile

import yaml

from fixtures.toy import MARKER, _pad, row_digits_rect, toy_doc

ROWS = [[r.x - MARKER.x, r.y - MARKER.y, r.x + r.w - MARKER.x, r.y + r.h - MARKER.y] for r in map(row_digits_rect, range(3))]


def ran(name: str) -> str:
    """A line of code that says `name` ran."""
    return f'import os; open(os.environ["PLM_TEST_MARK"], "a").write("{name}\\n")\n'


CHOOSE = '''
from pydantic import BaseModel

from playlikeme.nodes.protocol import Kind, Node, NodeSpec, Result, Verdict
from playlikeme.nodes.registry import register


class Params(BaseModel):
    items: str
    field: str = "price"
    target: float = 50


@register
class Choose(Node):
    """Always the row WHICH says."""
    spec = NodeSpec(id="local.choose", version="1.2.0", kind=Kind.PERCEPTION, effects=frozenset(), params=Params)

    def run(self, ctx, params):
        item = ctx.results[params.items.removeprefix("result.")].value[WHICH]
        return Result(Verdict.TRUE, item, 1.0, item.center())
'''


def chooses(which: int, extra: str = "") -> dict[str, str]:
    """`nodes/` with `local.choose`, which takes row `which`."""
    return {"nodes/__init__.py": ran("init") + "from . import choose\n",
            "nodes/choose.py": ran("choose") + extra + CHOOSE.replace("WHICH", str(which))}


def doc_using(node: str = "local.choose", **params) -> dict:
    """The toy scenario, whose list clicks the row `node` gives."""
    doc = toy_doc()
    doc["states"]["list"]["events"] = [{"id": "take", "conditions": [
        {"node": "core.match", "as": "t", "params": {"template": "list_marker", "region": _pad(MARKER, 10)}},
        {"node": "core.grid", "as": "rows", "params": {"anchor": "result.t", "cells": ROWS}},
        {"node": "core.each", "as": "read", "params": {"items": "result.rows", "fields": {"price": {
            "node": "core.read_glyphs",
            "params": {"glyphs": "digits", "region": {"anchor": "item", "box": [0, 0, 180, 60]}}}}}},
        {"node": node, "as": "best", "params": {"items": "result.read", "field": "price", "target": 50, **params}},
    ], "actions": [{"node": "core.click", "params": {"at": "result.best", "jitter_px": 0}}]}]
    return doc


def text_using(node: str = "local.choose", **params) -> str:
    return yaml.safe_dump(doc_using(node, **params), sort_keys=False)


def row(i: int) -> list[int]:
    """Where a click on row `i` lands."""
    c = row_digits_rect(i).center()
    return [c.x, c.y]


def wheel(name: str = "tinyplm", version: str = "1.0", code: str = "VALUE = 7\n") -> bytes:
    """A small package, ready to install without a network."""
    info = f"{name}-{version}.dist-info"
    files = {f"{name}.py": code,
             f"{info}/METADATA": f"Metadata-Version: 2.1\nName: {name}\nVersion: {version}\n",
             f"{info}/WHEEL": "Wheel-Version: 1.0\nGenerator: test\nRoot-Is-Purelib: true\nTag: py3-none-any\n"}
    record = "".join(f"{n},,\n" for n in [*files, f"{info}/RECORD"])
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as z:
        for n, text in {**files, f"{info}/RECORD": record}.items():
            z.writestr(n, text)
    return out.getvalue()


WHEEL = "nodes/tinyplm-1.0-py3-none-any.whl"
WANTS = {"nodes/requirements.txt": "# made for the test\n./tinyplm-1.0-py3-none-any.whl\n", WHEEL: wheel()}
