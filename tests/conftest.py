# PlayLikeMe - shared test helpers
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import json
import random
import shutil
import socket
import tempfile
import time
import urllib.request
import uuid
from dataclasses import asdict
from pathlib import Path

import numpy as np
import pytest
from pydantic import BaseModel

from fixtures.page_server import serve
from fixtures.toy import BUTTONS, render, write_toy_scenario
from playlikeme.backends.cdp.backend import CdpBackend
from playlikeme.clock import SystemClock
from playlikeme.frame import Frame
from playlikeme.imageio import write_image
from playlikeme.nodes.protocol import Kind, NodeContext, NodeSpec
from playlikeme.nodes.templates import TemplateStore
from playlikeme.scenario.load import load_scenario


class DictValues:
    def __init__(self, collections=(), **values):
        self.data = dict(values)
        self.collections = {name: [] for name in collections}

    def collection(self, name):
        return self.collections[name]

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


@pytest.fixture(scope="session")
def chrome():
    """A headless debug Chrome on a free port with a throwaway profile; yields the port."""
    from playlikeme.backends.cdp.chrome import launch_chrome
    from playlikeme.backends.cdp.transport import CdpError
    try:
        from playlikeme.backends.cdp.chrome import find_chrome
        find_chrome()
    except CdpError as e:
        pytest.skip(str(e))
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    profile = tempfile.mkdtemp(prefix="plm-test-chrome-")
    proc = launch_chrome(None, port=port, profile=profile, headless=True)
    yield port
    proc.terminate()
    try:
        proc.wait(10)
    except Exception:  # noqa: BLE001
        proc.kill()
    # Chrome's child processes keep profile files open for a moment after the
    # parent exits; on Windows a single rmtree then leaves the folder behind.
    for _ in range(50):
        shutil.rmtree(profile, ignore_errors=True)
        if not Path(profile).exists():
            break
        time.sleep(0.2)


PAGES = Path(__file__).parent / "pages"


def page_value(backend, expr):
    return backend.call("Runtime.evaluate", expression=expr, returnByValue=True)["result"].get("value")


@pytest.fixture
def toy_page(chrome, tmp_path):
    """A fresh tab on the toy page, and a backend attached to it at 640x360."""
    site = tmp_path / "site"
    for name in ("menu", "list", "result"):
        write_image(site / "screens" / f"{name}.png", render(name))
    shutil.copy(PAGES / "toy.html", site / "toy.html")
    (site / "config.json").write_text(json.dumps(
        {"buttons": {s: {k: asdict(r) for k, r in b.items()} for s, b in BUTTONS.items()}}),
        encoding="utf-8")
    base, stop = serve(site)
    token = uuid.uuid4().hex[:8]
    req = urllib.request.Request(f"http://127.0.0.1:{chrome}/json/new?{base}/toy.html?t={token}",
                                 method="PUT")
    with urllib.request.urlopen(req, timeout=5) as r:
        tab = json.load(r)
    backend = CdpBackend(SystemClock(), port=chrome, timeout_s=5)
    backend.attach(token)
    backend.call("Emulation.setDeviceMetricsOverride", width=640, height=360,
                 deviceScaleFactor=1, mobile=False)
    deadline = time.monotonic() + 10
    while not page_value(backend, "window.toy && window.toy.ready"):
        assert time.monotonic() < deadline, "toy page did not load"
        time.sleep(0.1)
    loaded = load_scenario(write_toy_scenario(tmp_path / "scenario"))
    # A real browser on a real clock: under a loaded test machine a 2 s
    # transition limit is a flaky test, not a finding. Give it room.
    for state in loaded.scenario.states.values():
        for event in state.events:
            if event.expect:
                event.expect.timeout_ms = 10000
    loaded.scenario.limits.unknown_grace_ms = 10000
    backend.toy_token = token
    yield backend, loaded, tab, chrome
    backend.detach()
    try:
        urllib.request.urlopen(f"http://127.0.0.1:{chrome}/json/close/{tab['id']}", timeout=5)
    except OSError:
        pass
    stop()




class NodeRunner:
    """Runs core nodes on one frame, the way the processor would, for tests."""

    def __init__(self, templates_dir, image):
        self.templates = TemplateStore(templates_dir)
        self.image = image
        self.previous = None
        self.before_input = None
        self.values = DictValues(collections=("rows",))

    def run(self, node_id, results=None, item=None, **params):
        from playlikeme.nodes.registry import resolve as _resolve
        cls = _resolve(node_id, 1)
        return self._run(cls, cls.spec.params(**params), results if results is not None else {}, item)

    def _run(self, cls, params, results, item):
        from playlikeme.nodes.protocol import Effect, EffectNotDeclared
        from playlikeme.nodes.registry import resolve as _resolve

        def run_child(ref, child_item, scope=None):
            child = _resolve(ref.node, ref.major)
            if Effect.SEND_INPUT in child.spec.effects or not child.spec.effects <= cls.spec.effects:
                raise EffectNotDeclared(f"{child.spec.id} may not run under {cls.spec.id}")
            return self._run(child, child.spec.params.model_validate(ref.params),
                             results if scope is None else scope, child_item)
        ctx = NodeContext(cls.spec, Frame(self.image, 0, 0), self.templates, self.values, results,
                          rng=random.Random(0), item=item, run_child=run_child,
                          previous_frame=Frame(self.previous, 0, -1) if self.previous is not None else None,
                          input_frame=Frame(self.before_input, 0, -2) if self.before_input is not None else None)
        return cls().run(ctx, params)


@pytest.fixture
def list_world(tmp_path):
    from fixtures.toy_list import ListWorld, sample_rows, write_list_templates
    write_list_templates(tmp_path)
    world = ListWorld(sample_rows())
    runner = NodeRunner(tmp_path, world.render())
    runner.world = world
    runner.dir = tmp_path
    return runner


@pytest.fixture
def card_world(tmp_path):
    from fixtures.toy_list import render_cards, sample_cards, write_card_templates
    write_card_templates(tmp_path)
    runner = NodeRunner(tmp_path, render_cards(sample_cards()))
    runner.dir = tmp_path
    return runner
