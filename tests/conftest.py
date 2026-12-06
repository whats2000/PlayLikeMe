# PlayLikeMe - shared test helpers
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import random

import numpy as np
import pytest
from pydantic import BaseModel

from playlikeme.frame import Frame
from playlikeme.nodes.protocol import Kind, NodeContext, NodeSpec
from playlikeme.nodes.templates import TemplateStore


class DictValues:
    def __init__(self, **values):
        self.data = dict(values)

    def get(self, name):
        return self.data[name]

    def set(self, name, value):
        if name in self.data:
            self.data[name] = value


class NoParams(BaseModel):
    pass


@pytest.fixture
def dummy_ctx(tmp_path):
    def make(effects=(), kind=Kind.CONDITION, frame=None, backend=None, results=None, values=None):
        spec = NodeSpec(id="local.dummy", version="1.0.0", kind=kind,
                        effects=frozenset(effects), params=NoParams)
        if frame is None:
            frame = Frame(np.zeros((10, 10, 3), np.uint8), 0, 0)
        return NodeContext(spec=spec, frame=frame, templates=TemplateStore(tmp_path),
                           values=values or DictValues(), results=results or {},
                           backend=backend, rng=random.Random(0))
    return make
