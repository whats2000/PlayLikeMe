# PlayLikeMe - a draft made before the newest version goes live on top of it
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""Two drafts made from one version: the second to go live keeps what the first changed. What a
draft shows, what is verified and what goes live are one thing: its changes on the live version."""
import pytest
import yaml

from fixtures.toy import ToyBackend, toy_doc
from fixtures.workspace import toy_workspace
from playlikeme.authoring import Authoring
from playlikeme.authoring.drafts import Author
from playlikeme.clock import FakeClock
from playlikeme.engine.runner import Mode, Runner
from playlikeme.store.git import DraftConflict, StoreError

AGENT = Author("agent", "bot")


def text(threshold=None, grace=None) -> str:
    """The toy scenario with one or both of two settings that sit far apart in the file."""
    doc = toy_doc()
    if threshold is not None:
        for ev in doc["states"]["list"]["events"]:
            ev["conditions"][2]["params"]["threshold"] = threshold
    if grace is not None:
        doc["limits"] = {"unknown_grace_ms": grace}
    return yaml.safe_dump(doc, sort_keys=False)


@pytest.fixture
def a(tmp_path):
    root = toy_workspace(tmp_path)
    # laid out as the drafts below are, so a draft changes only the lines it means to
    (root / "scenarios" / "toy" / "toy.yaml").write_text(text(grace=3000), encoding="utf-8", newline="\n")
    return Authoring(root, FakeClock())


def propose(a, reason="r", **kw) -> str:
    return a.propose("toy", {"toy.yaml": text(**{"grace": 3000, **kw})}, reason, AGENT)


def settings(loaded) -> tuple:
    s = loaded.scenario
    return s.states["list"].events[0].conditions[2].params["threshold"], s.limits.unknown_grace_ms


def test_the_second_draft_keeps_what_the_first_changed(a):
    one, two = propose(a, "one", threshold=0.8), propose(a, "two", grace=60000)
    a.go_live("toy", one)
    assert settings(a.load("toy", two)) == (0.8, 60000)      # shown as it will go live
    st = a.go_live("toy", two)
    assert st.live == 3 and settings(a.load("toy", "live")) == (0.8, 60000)
    assert [(v.reason, v.draft) for v in a.versions("toy")][1:] == [("one", 1), ("two", 2)]
    assert a.draft("toy", two).state == "live" and a._repo("toy").dirty() == []


def test_the_version_it_makes_is_found_by_what_it_loads_as(a):
    one, two = propose(a, threshold=0.8), propose(a, grace=60000)
    a.go_live("toy", one)
    a.go_live("toy", two)
    assert a.versions("toy")[-1].load_version == a.load("toy", "live").version


def test_files_added_by_both_are_both_there(a):
    one = a.propose("toy", {"a.txt": "a\n"}, "a", AGENT)
    two = a.propose("toy", {"b.txt": "b\n"}, "b", AGENT)
    a.go_live("toy", one)
    a.go_live("toy", two)
    assert {"a.txt", "b.txt"} <= {p.name for p in (a.ws.scenarios_dir / "toy").iterdir()}


def test_changes_to_the_same_place_are_refused_and_named(a):
    one, two = propose(a, threshold=0.8), propose(a, threshold=0.7)
    a.go_live("toy", one)
    head = a._repo("toy").head()
    with pytest.raises(DraftConflict, match="toy.yaml") as e:
        a.go_live("toy", two)
    assert e.value.paths == ["toy.yaml"]
    assert a._repo("toy").head() == head and a._repo("toy").dirty() == []
    assert a.draft("toy", two).state == "pending"


def test_a_picture_both_replaced_is_refused(a):
    png = (a.ws.scenarios_dir / "toy" / "templates" / "ok.png").read_bytes()
    one = a.propose("toy", {"templates/ok.png": png + b"1"}, "one", AGENT)
    two = a.propose("toy", {"templates/ok.png": png + b"2"}, "two", AGENT)
    a.go_live("toy", one)
    with pytest.raises(DraftConflict) as e:
        a.go_live("toy", two)
    assert e.value.paths == ["templates/ok.png"]


def test_a_result_that_does_not_load_is_refused(a):
    """Each is sound alone: one removes a template nothing uses, the other starts to use it."""
    png = (a.ws.scenarios_dir / "toy" / "templates" / "ok.png").read_bytes()
    a.go_live("toy", a.propose("toy", {"templates/spare.png": png}, "a spare", AGENT))
    drop = a.propose("toy", {"templates/spare.png": None}, "drop it", AGENT)
    doc = yaml.safe_load(text(grace=3000))
    doc["states"]["list"]["events"][0]["conditions"][2]["params"]["template"] = "spare"
    use = a.propose("toy", {"toy.yaml": yaml.safe_dump(doc, sort_keys=False)}, "use it", AGENT)
    a.go_live("toy", drop)
    head = a._repo("toy").head()
    with pytest.raises(DraftConflict, match="spare"):
        a.go_live("toy", use)
    assert a._repo("toy").head() == head


def test_a_draft_whose_change_is_already_live_changes_nothing(a):
    one, two = propose(a, threshold=0.8), propose(a, threshold=0.8)
    a.go_live("toy", one)
    with pytest.raises(StoreError, match="already has"):
        a.go_live("toy", two)
    assert len(a.versions("toy")) == 2


def test_a_withdrawn_draft_goes_live_again(a):
    """A go-live taken back is a new version repeating the old one; the draft still applies."""
    one = propose(a, threshold=0.8)
    a.go_live("toy", one)
    a.go_live("toy", "v1")
    a.restore("toy", one)
    a.go_live("toy", one)
    assert settings(a.load("toy", "live")) == (0.8, 3000) and len(a.versions("toy")) == 4


def test_the_change_list_shows_only_what_going_live_changes(a):
    one, two = propose(a, threshold=0.8), propose(a, grace=60000)
    a.go_live("toy", one)
    doc = a.draft_changes("toy", two)
    assert [(c["path"], c["before"], c["after"]) for c in doc["changes"]] == [
        ("limits.unknown_grace_ms", "3000", "60000")]
    assert doc["stale"] is True and doc["conflict"] is None and doc["against"] == {"ref": "live", "version": 2}


def test_the_change_list_of_a_conflicting_draft_says_so_and_shows_its_own_changes(a):
    one, two = propose(a, threshold=0.8, grace=60000), propose(a, threshold=0.7)
    assert a.draft_changes("toy", two)["conflict"] is None
    a.go_live("toy", one)
    doc = a.draft_changes("toy", two)
    assert doc["conflict"]["files"] == ["toy.yaml"] and doc["against"] == {"ref": "v1", "version": 1}
    assert {c["after"] for c in doc["changes"]} == {"0.7"} and doc["places"] == ["list"]
    assert a.scenario("toy", two).yaml == text(threshold=0.7, grace=3000)   # still readable


def test_a_check_made_before_the_live_version_moved_no_longer_counts(a):
    one, two = propose(a, threshold=0.8), propose(a, grace=60000)
    a.verify("toy", two)
    assert a.draft("toy", two).verify is not None
    a.go_live("toy", one)
    assert a.draft("toy", two).verify is None and a.draft_changes("toy", two)["verify"] is None
    a.verify("toy", two)
    assert a.draft("toy", two).verify is not None


def test_a_check_holds_again_once_the_go_live_is_taken_back(a):
    one, two = propose(a, threshold=0.8), propose(a, grace=60000)
    a.verify("toy", two)
    a.go_live("toy", one)
    a.go_live("toy", "v1")
    assert a.draft("toy", two).verify is not None


def test_the_cache_keeps_a_waiting_draft_as_it_will_go_live(a):
    one, two = propose(a, threshold=0.8), propose(a, grace=60000)
    a.go_live("toy", one)
    root = a.load("toy", two).root
    a.tidy_cache("toy")
    assert root.is_dir()


def test_a_second_go_live_waiting_for_its_safe_point_keeps_the_first(a):
    clock = FakeClock()
    runner = Runner(a.load_live("toy"), ToyBackend(clock), clock, mode=Mode.OBSERVE, seed=1)
    a.attach("toy", runner)
    one, two = propose(a, threshold=0.8), propose(a, grace=60000)
    runner.step()
    a.go_live("toy", one)
    assert a.go_live("toy", two).going_live == 3
    for _ in range(3):
        runner.step()
    assert settings(runner.loaded) == (0.8, 60000)
    assert a.draft("toy", two).state == "live" and a.draft("toy", one).state == "superseded"
