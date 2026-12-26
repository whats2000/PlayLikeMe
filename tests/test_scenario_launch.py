# PlayLikeMe - tests for the scenario's `launch` declaration
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""A scenario may say which page its debug Chrome opens and how large the page area is. It can
never say how: no command, no arguments, no profile path, so a shared scenario cannot run a
program on the machine that imports it."""
import json

import pytest

from playlikeme.scenario.launch import resolve
from playlikeme.scenario.load import ScenarioError, load_scenario

from test_scenario import MINIMAL, write


def load(tmp_path, launch: str, extra: str = ""):
    return load_scenario(write(tmp_path, MINIMAL + extra + launch))


def fails(tmp_path, launch: str, match: str):
    with pytest.raises(ScenarioError, match=match):
        load(tmp_path, launch)


def test_a_scenario_without_launch_loads_as_before(tmp_path):
    assert load_scenario(write(tmp_path)).scenario.launch is None


def test_url_and_window_are_read(tmp_path):
    s = load(tmp_path, "launch: {kind: chrome, url: 'https://example.test/play', window: [540, 830]}\n").scenario
    assert (s.launch.kind, s.launch.url, s.launch.window) == ("chrome", "https://example.test/play", (540, 830))


def test_url_and_window_are_both_optional(tmp_path):
    s = load(tmp_path, "launch: {kind: chrome}\n").scenario
    assert s.launch.url is None and s.launch.window is None


@pytest.mark.parametrize("url", ["http://example.test/", "https://example.test:8443/a?b=1#c"])
def test_http_and_https_pages_are_accepted(tmp_path, url):
    assert load(tmp_path, f"launch: {{kind: chrome, url: '{url}'}}\n").scenario.launch.url == url


@pytest.mark.parametrize("url", [
    "file:///etc/passwd", "javascript:alert(1)", "chrome://settings", "about:blank", "data:text/html,x",
    "ftp://example.test/", "example.test/play", "//example.test/play", "https://", "https:///x",
    "https://example.test/a b", "https://example.test/\n--flag", "--user-data-dir=x", ""])
def test_any_other_url_is_refused(tmp_path, url):
    fails(tmp_path, f"launch: {{kind: chrome, url: {json.dumps(url)}}}\n", r"launch")


@pytest.mark.parametrize("key", ["command", "cmd", "args", "arguments", "profile", "user_data_dir", "exe", "flags"])
def test_nothing_that_could_run_a_program_is_accepted(tmp_path, key):
    fails(tmp_path, f"launch: {{kind: chrome, {key}: x}}\n", r"launch")


def test_the_kind_must_be_one_that_exists(tmp_path):
    fails(tmp_path, "launch: {kind: shell}\n", r"launch")
    fails(tmp_path, "launch: {url: 'https://example.test/'}\n", r"launch")


@pytest.mark.parametrize("window", ["[0, 600]", "[800, -1]", "[800]", "[800, 600, 3]", "[800.5, 600]", "[100000, 600]", "'800x600'"])
def test_a_window_is_two_sane_sizes(tmp_path, window):
    fails(tmp_path, f"launch: {{kind: chrome, window: {window}}}\n", r"launch")


# -- the plan: the declaration with its defaults filled in ------------------------------------

def plan(tmp_path, launch: str, extra: str = ""):
    return resolve(load(tmp_path, launch, extra).scenario)


def test_the_window_defaults_to_the_recorded_view(tmp_path):
    p = plan(tmp_path, "")
    assert (p.kind, p.url, p.window) == ("chrome", None, (640, 360))


def test_the_default_window_is_css_pixels_at_the_recorded_density(tmp_path):
    assert plan(tmp_path, "scale: 1.25\n").window == (512, 288)
    assert plan(tmp_path, "scale: 2\n").window == (320, 180)


def test_a_declared_window_is_the_page_area_as_written(tmp_path):
    assert plan(tmp_path, "scale: 2\nlaunch: {kind: chrome, window: [540, 830]}\n").window == (540, 830)


def test_the_declared_page_is_kept(tmp_path):
    assert plan(tmp_path, "launch: {kind: chrome, url: 'https://example.test/'}\n").url == "https://example.test/"
