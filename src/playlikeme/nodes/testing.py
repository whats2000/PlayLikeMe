# PlayLikeMe - testing one node by itself
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""For the tests of a node: run it once on made-up results or a picture, with no game, no engine and
no scenario. What it gets is what a run gives it (nodes/protocol.py), limited to its effects alike."""
from pathlib import Path

import numpy as np

from playlikeme.engine.values import Values
from playlikeme.frame import Frame
from playlikeme.geometry import Rect
from playlikeme.nodes.items import Item
from playlikeme.nodes.protocol import Node, NodeContext, Result, Verdict
from playlikeme.nodes.templates import TemplateStore

UNREAD = Result(Verdict.UNKNOWN)   # what a node gives that could not tell


def read(value) -> Result:
    """What a node before it gives that read `value`; None: it could not read it."""
    return UNREAD if value is None else value if isinstance(value, Result) else Result(Verdict.TRUE, value, 1.0)


def items(**fields: list) -> tuple[Item, ...]:
    """A list as core.each gives it, one item for each value of the fields, below one another:
    `items(price=[12, None])` is two rows, the second with a price that could not be read."""
    count = {len(v) for v in fields.values()}
    if len(count) != 1:
        raise ValueError("give every field one value for each item")
    return tuple(Item(Rect(0, 40 * i, 200, 40), 1.0, {name: read(v[i]) for name, v in fields.items()})
                 for i in range(count.pop()))


def run(node: type[Node], params: dict | None = None, results: dict | None = None, image: np.ndarray | None = None,
        templates: Path | None = None, backend=None) -> Result:
    """One call of `node`. `results`: what the nodes before it gave, by name (a plain value counts as
    read, None as not read). `image`: the screen, for a node that reads it. `backend`: gets the input
    of a node that sends some, by the methods click, drag, wheel and key."""
    spec = node.spec
    frame = None if image is None else Frame(image, 0, 0)
    view = None if image is None else (image.shape[1], image.shape[0])
    ctx = NodeContext(spec, frame, None if templates is None else TemplateStore(Path(templates)), Values([]),
                      {name: read(v) for name, v in (results or {}).items()}, backend=backend, viewport=view)
    return node().run(ctx, spec.params.model_validate(params or {}))
