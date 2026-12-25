# PlayLikeMe - the cache of exported versions keeps only what is still used
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""Every version a run, a draft or the panel loads is exported once to cache/<scenario>/<commit>.
Only the live version, each draft's commit and the versions runs in progress use stay;
the rest is deleted when the daemon cleans up, and exported again from git if asked for."""
from test_authoring_drafts import AGENT, _a, _cache_entries, yaml_with


def test_tidy_keeps_live_drafts_and_versions_in_use_and_drops_the_rest(tmp_path):
    a = _a(tmp_path)
    v1 = a._repo("toy").head()
    a.load("toy", "v1")
    ref = a.propose("toy", {"toy.yaml": yaml_with(go_threshold=0.85)}, "r", AGENT)
    a.go_live("toy", ref)                       # v2 live; v1 no longer used by anything
    v2 = a._repo("toy").head()
    a.load("toy", "live")
    d2 = a.propose("toy", {"toy.yaml": yaml_with(go_threshold=0.7)}, "r", AGENT)
    draft2 = a._commit_of("toy", d2)
    assert v1 in _cache_entries(tmp_path)
    a.tidy_cache("toy")
    assert set(_cache_entries(tmp_path)) == {v2, draft2}


def test_a_version_a_run_in_progress_uses_is_kept(tmp_path):
    a = _a(tmp_path)
    v1 = a._repo("toy").head()
    root = a.load("toy", "v1").root
    ref = a.propose("toy", {"toy.yaml": yaml_with(go_threshold=0.85)}, "r", AGENT)
    a.go_live("toy", ref)
    a.tidy_cache("toy", in_use={root})
    assert v1 in _cache_entries(tmp_path)


def test_a_dropped_version_exports_again_when_asked_for(tmp_path):
    a = _a(tmp_path)
    ref = a.propose("toy", {"toy.yaml": yaml_with(go_threshold=0.85)}, "r", AGENT)
    a.go_live("toy", ref)
    a.tidy_cache("toy")
    assert a.load("toy", "v1").scenario.id == "toy"


def test_the_daemon_tidies_the_cache_when_it_cleans_up(tmp_path):
    from playlikeme.daemon.bus import Bus
    from playlikeme.daemon.host import RunnerHost
    from playlikeme.clock import FakeClock
    from test_daemon_host import endless_backend
    a = _a(tmp_path)
    v1 = a._repo("toy").head()
    a.load("toy", "v1")
    a.go_live("toy", a.propose("toy", {"toy.yaml": yaml_with(go_threshold=0.85)}, "r", AGENT))
    RunnerHost(a, Bus(), FakeClock, endless_backend).shutdown()   # its start cleans up
    assert v1 not in _cache_entries(tmp_path)
