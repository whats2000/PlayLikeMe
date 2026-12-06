# PlayLikeMe - tests for the node protocol and registry
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import numpy as np
import pytest
from pydantic import BaseModel

from playlikeme.backends.replay import ReplayBackend
from playlikeme.clock import FakeClock
from playlikeme.i18n import LANGS, t
from playlikeme.imageio import write_image
from playlikeme.nodes.protocol import (Effect, EffectNotDeclared, Kind, Node, NodeSpec,
                                       Result, Verdict)
from playlikeme.nodes.registry import UnknownNode, all_nodes, register, resolve
from playlikeme.nodes.templates import TemplateStore


class P(BaseModel):
    size: int = 1


def make_node_class(node_id, version="1.0.0", kind=Kind.CONDITION):
    class N(Node):
        spec = NodeSpec(id=node_id, version=version, kind=kind, effects=frozenset(), params=P)

        def run(self, ctx, params):
            return Result(Verdict.TRUE)
    return N


def test_condition_node_has_no_input(dummy_ctx):
    ctx = dummy_ctx(effects={Effect.READ_SCREEN}, kind=Kind.CONDITION)
    with pytest.raises(EffectNotDeclared):
        ctx.input


def test_frame_needs_read_screen(dummy_ctx):
    with pytest.raises(EffectNotDeclared):
        dummy_ctx(effects=set(), kind=Kind.CONDITION).frame


def test_input_handle_only_exposes_gestures(dummy_ctx):
    backend = ReplayBackend([np.zeros((4, 4, 3), np.uint8)], FakeClock())
    ctx = dummy_ctx(effects={Effect.SEND_INPUT}, kind=Kind.ACTION, backend=backend)
    assert not hasattr(ctx.input, "capture")
    assert hasattr(ctx.input, "click")


def test_values_read_only_outside_actions(dummy_ctx):
    from conftest import DictValues
    ctx = dummy_ctx(kind=Kind.CONDITION, values=DictValues(n=1))
    assert ctx.values.get("n") == 1
    with pytest.raises(EffectNotDeclared):
        ctx.values.set("n", 2)


def test_register_rejects_missing_locale():
    with pytest.raises(ValueError, match="node.core.nolabels.title"):
        register(make_node_class("core.nolabels"))


def test_register_rejects_bad_id_and_version():
    with pytest.raises(ValueError, match="id"):
        register(make_node_class("Bad Id"))
    with pytest.raises(ValueError, match="version"):
        register(make_node_class("local.badversion", version="1.0"))


def test_register_rejects_duplicate_major():
    register(make_node_class("local.dup"))
    with pytest.raises(ValueError, match="already registered"):
        register(make_node_class("local.dup", version="1.2.0"))


@pytest.mark.xfail(strict=True, reason="core.match arrives in Task 4")
def test_resolve_by_major():
    assert resolve("core.match", 1).spec.version.startswith("1.")
    with pytest.raises(UnknownNode, match=r"unknown node core.match \(major 9\)"):
        resolve("core.match", 9)


@pytest.mark.xfail(strict=True, reason="core nodes arrive in Task 4")
def test_every_core_node_labelled_in_all_languages():
    nodes = [c for c in all_nodes() if c.spec.id.startswith("core.")]
    assert nodes
    for cls in nodes:
        for lang in LANGS:
            key = f"node.{cls.spec.id}.title"
            assert t(key, lang) != key, (cls.spec.id, lang)


def test_t_falls_back_to_english_then_key():
    assert t("no.such.key", "ja") == "no.such.key"


def test_template_variants(tmp_path):
    write_image(tmp_path / "btn.png", np.zeros((4, 4, 3), np.uint8))
    write_image(tmp_path / "btn.v2.png", np.ones((4, 4, 3), np.uint8))
    assert len(TemplateStore(tmp_path).get("btn")) == 2
    with pytest.raises(FileNotFoundError):
        TemplateStore(tmp_path).get("missing")


def test_glyphs_by_first_character(tmp_path):
    write_image(tmp_path / "digits" / "7.png", np.zeros((4, 4, 3), np.uint8))
    write_image(tmp_path / "digits" / "7_b.png", np.zeros((4, 4, 3), np.uint8))
    write_image(tmp_path / "digits" / "1.png", np.zeros((4, 4, 3), np.uint8))
    g = TemplateStore(tmp_path).glyphs("digits")
    assert sorted(g) == ["1", "7"] and len(g["7"]) == 2
