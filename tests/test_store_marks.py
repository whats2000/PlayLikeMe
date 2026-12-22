# PlayLikeMe - store tests
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import numpy as np

from playlikeme.engine.frames import Keep
import pytest

from fixtures.toy import BUTTONS, render
from fixtures.workspace import incident_folder, toy_workspace
from playlikeme.authoring import Authoring
from playlikeme.authoring.drafts import Author
from playlikeme.clock import FakeClock
from playlikeme.frame import Frame
from playlikeme.imageio import read_image, write_image
from playlikeme.store.marks import FrameGone, Mark, MarkSet

from test_authoring_drafts import yaml_with

GO0 = BUTTONS["list"]["go0"]
BOX = (GO0.x, GO0.y, GO0.w, GO0.h)


def _setup(tmp_path, **run_kw):
    a = Authoring(toy_workspace(tmp_path), FakeClock())
    run = a.ws.new_run("toy", **run_kw)
    return a, run


def _put(run, img, seq=0):
    return run.frames.put(Frame(img, 0, seq))


def test_mark_from_run_frame(tmp_path):
    a, run = _setup(tmp_path)
    img = render("list")
    fid = _put(run, img)
    s = a.mark("toy", Mark(f"run/{run.id}/{fid}", BOX, "should_match", "go"))
    listed = MarkSet(a.ws.marks_dir("toy") / "go").list()
    assert len(listed) == 1 and listed[0] == s
    x, y, w, h = BOX
    assert np.array_equal(read_image(s.crop_file), img[y:y + h, x:x + w])
    assert s.source == "author" and s.label == "should_match" and s.box == BOX
    assert s.id == f"{fid}-0" and s.origin == f"run/{run.id}/{fid}"
    assert s.added == a.clock.local_now().isoformat(timespec="seconds")
    assert read_image(s.frame_file).shape == img.shape


def test_mark_from_incident_frame(tmp_path):
    a = Authoring(toy_workspace(tmp_path), FakeClock())
    write_image(incident_folder(a.ws, "toy-000001-stuck") / "frames" / "000003.png", render("list"))
    s = a.mark("toy", Mark("incident/toy-000001-stuck/3", BOX, "look_alike", "go"))
    assert s.origin == "incident/toy-000001-stuck/3" and s.label == "look_alike"
    assert s.crop_file.is_file() and s.frame_file.is_file()


def test_same_mark_twice_is_one_sample(tmp_path):
    a, run = _setup(tmp_path)
    fid = _put(run, render("list"))
    m = Mark(f"run/{run.id}/{fid}", BOX, "should_match", "go")
    s1, s2 = a.mark("toy", m), a.mark("toy", m)
    assert s1 == s2
    assert len(MarkSet(a.ws.marks_dir("toy") / "go").list()) == 1
    other = a.mark("toy", Mark(m.frame, m.box, "look_alike", "go"))
    assert other.id != s1.id


def test_mark_on_pruned_frame_writes_nothing(tmp_path):
    a, run = _setup(tmp_path, max_bytes=1, keep=Keep(by="count", count=1, per_screen=10))
    first = _put(run, render("list"), 0)
    _put(run, render("menu"), 1)
    assert run.frames.get(first) is None
    with pytest.raises(FrameGone):
        a.mark("toy", Mark(f"run/{run.id}/{first}", BOX, "should_match", "go"))
    assert not (a.ws.marks_dir("toy") / "go").exists()
    assert not a.ws.marks_dir("toy").exists()
    assert not a.ws.queue_file.exists()
    assert not a.ws.drafts_dir("toy").exists()


def test_box_outside_frame_refused(tmp_path):
    a, run = _setup(tmp_path)
    fid = _put(run, render("list"))
    ref = f"run/{run.id}/{fid}"
    for box in [(600, 300, 80, 40), (-1, 0, 10, 10), (0, 0, 0, 10), (0, 0, 10, -2)]:
        with pytest.raises(ValueError):
            a.mark("toy", Mark(ref, box, "should_match", "go"))
    with pytest.raises(ValueError):
        a.mark("toy", Mark(ref, BOX, "maybe", "go"))
    with pytest.raises(ValueError):
        a.mark("toy", Mark(ref, BOX, "should_match", "../go"))
    assert not a.ws.marks_dir("toy").exists()


def test_malformed_ref_refused(tmp_path):
    a = Authoring(toy_workspace(tmp_path), FakeClock())
    for ref in ["abc123", "run/toy-0001", "run/../x/abc", "incident/b/x", "incident/../b/3", ""]:
        with pytest.raises(ValueError):
            a.mark("toy", Mark(ref, BOX, "should_match", "go"))
        with pytest.raises(ValueError):
            a.ws.frame(ref)
    assert a.ws.frame("run/toy-0001/abcdef0123456789") is None
    assert a.ws.frame("incident/toy-000001-stuck/3") is None


def test_reject_marks_become_samples(tmp_path):
    a, run = _setup(tmp_path)
    fid = _put(run, render("list"))
    ref = a.propose("toy", {"toy.yaml": yaml_with(go_threshold=0.8)}, "r", Author("agent", "Claude"))
    m = Mark(f"run/{run.id}/{fid}", BOX, "look_alike", "go")
    a.reject("toy", ref, "too loose", marks=[m])
    listed = MarkSet(a.ws.marks_dir("toy") / "go").list()
    assert [(s.source, s.label) for s in listed] == [("author", "look_alike")]
    assert a.draft("toy", ref).state == "rejected"


def test_reject_with_bad_mark_rejects_nothing(tmp_path):
    a, run = _setup(tmp_path)
    ref = a.propose("toy", {"toy.yaml": yaml_with(go_threshold=0.8)}, "r", Author("agent", "Claude"))
    with pytest.raises(FrameGone):
        a.reject("toy", ref, "n", marks=[Mark(f"run/{run.id}/deadbeefdeadbeef", BOX, "look_alike", "go")])
    assert a.draft("toy", ref).state == "pending"


def test_marks_are_kept_in_the_scenario_never_in_the_workspace(tmp_path):
    a, run = _setup(tmp_path)
    fid = _put(run, render("list"))
    s = a.mark("toy", Mark(f"run/{run.id}/{fid}", BOX, "should_match", "go"))
    folder = a.ws.scenario_dir("toy") / ".plm" / "marks" / "go"
    assert a.ws.marks_dir("toy") / "go" == folder
    assert s.crop_file.parent.parent == folder and (folder / "labels.json").is_file()
    assert not (a.ws.root / "samples").exists()
