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
from playlikeme.store.git import StoreError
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


# -- seeing and managing marks (plm2-marks) -----------------------------------

GO1 = BUTTONS["list"]["go1"]
BOX1 = (GO1.x, GO1.y, GO1.w, GO1.h)


def _two_on_one_frame(tmp_path):
    a, run = _setup(tmp_path)
    fid = _put(run, render("list"))
    ref = f"run/{run.id}/{fid}"
    s0 = a.mark("toy", Mark(ref, BOX, "should_match", "go"))
    s1 = a.mark("toy", Mark(ref, BOX1, "should_match", "go"))
    return a, MarkSet(a.ws.marks_dir("toy") / "go"), s0, s1


def test_old_rows_load_with_defaults(tmp_path):
    folder = tmp_path / "go"
    folder.mkdir()
    (folder / "labels.json").write_text(
        '[{"id": "abc-0", "frame": "abc.png", "crop": "crops/abc-0.png", "label": "should_match",'
        ' "box": [1, 2, 3, 4], "source": "author", "added": "2026-01-01T00:00:00", "origin": "run/r/abc"}]',
        encoding="utf-8")
    [m] = MarkSet(folder).list()
    assert m.via == {"kind": "author", "handoff": None, "draft": None}
    assert m.archived is False and m.archived_at is None and m.relabelled_at is None
    assert m.frame_id == "abc"


def test_a_new_mark_keeps_where_it_came_from(tmp_path):
    a, run = _setup(tmp_path)
    fid = _put(run, render("list"))
    ms = MarkSet(a.ws.marks_dir("toy") / "go")
    m = ms.add(render("list"), Mark(f"run/{run.id}/{fid}", BOX, "look_alike", "go"), "author", "t0",
               via={"kind": "sent_back", "draft": 4})
    assert m.via == {"kind": "sent_back", "handoff": None, "draft": 4}
    assert ms.get(m.id).via == m.via


def test_relabel_archive_and_take_back(tmp_path):
    a, ms, s0, _ = _two_on_one_frame(tmp_path)
    ms.relabel(s0.id, "look_alike", "t1")
    assert ms.get(s0.id).label == "look_alike" and ms.get(s0.id).relabelled_at == "t1"
    ms.set_archived(s0.id, True, "t2")
    got = ms.get(s0.id)
    assert got.archived and got.archived_at == "t2"
    ms.set_archived(s0.id, False, "t3")
    got = ms.get(s0.id)
    assert not got.archived and got.archived_at is None
    with pytest.raises(ValueError):
        ms.relabel(s0.id, "maybe", "t4")
    with pytest.raises(KeyError):
        ms.get("nope-0")


def test_delete_needs_the_archive_and_removes_crop_and_frame(tmp_path):
    a, run = _setup(tmp_path)
    fid = _put(run, render("list"))
    s = a.mark("toy", Mark(f"run/{run.id}/{fid}", BOX, "should_match", "go"))
    ms = MarkSet(a.ws.marks_dir("toy") / "go")
    with pytest.raises(StoreError):
        ms.delete(s.id)
    assert s.frame_file.is_file()
    ms.set_archived(s.id, True, "t")
    ms.delete(s.id)
    assert ms.list() == [] and not s.crop_file.exists() and not s.frame_file.exists()


def test_delete_keeps_a_frame_another_mark_uses(tmp_path):
    a, ms, s0, s1 = _two_on_one_frame(tmp_path)
    assert s0.frame_file == s1.frame_file
    ms.set_archived(s0.id, True, "t")
    ms.delete(s0.id)
    assert [m.id for m in ms.list()] == [s1.id]
    assert s1.frame_file.is_file() and s1.crop_file.is_file() and not s0.crop_file.exists()


def test_ids_are_not_reused_after_a_delete(tmp_path):
    a, ms, s0, s1 = _two_on_one_frame(tmp_path)
    ms.set_archived(s0.id, True, "t")
    ms.delete(s0.id)
    image = read_image(s1.frame_file)
    s2 = ms.add(image, Mark("run/x/0000000000000000", (0, 0, 10, 10), "look_alike", "go"), "author", "t")
    assert s2.id not in (s1.id,) and len({m.id for m in ms.list()}) == 2
    assert read_image(s1.crop_file).shape[:2] == (BOX1[3], BOX1[2])   # s1's crop not overwritten


def test_marking_an_archived_box_again_takes_it_back(tmp_path):
    a, ms, s0, _ = _two_on_one_frame(tmp_path)
    ms.set_archived(s0.id, True, "t")
    again = a.mark("toy", Mark(s0.origin, BOX, "should_match", "go"))
    assert again.id == s0.id and not again.archived


def test_an_archived_box_marked_again_comes_back_with_the_new_label_and_source(tmp_path):
    a, ms, s0, s1 = _two_on_one_frame(tmp_path)
    ms.set_archived(s0.id, True, "t")
    a.clock.advance(60_000)
    hid = a.handoff(None, "look", [Mark(s0.origin, BOX, "look_alike", "go")], scenario="toy")
    back = ms.get(s0.id)
    assert [m.id for m in ms.list()] == [s0.id, s1.id]   # no second mark on the same box
    assert not back.archived and back.archived_at is None and back.label == "look_alike"
    assert back.via == {"kind": "handoff", "handoff": hid, "draft": None} and back.source == "author"
    assert back.added == a.clock.local_now().isoformat(timespec="seconds") != s0.added
    assert back.crop_file == s0.crop_file and back.frame_file == s0.frame_file
    # marked again by the agent: its source, and no handoff left on it
    ms.set_archived(s0.id, True, "t")
    again = a.mark("toy", Mark(s0.origin, BOX, "should_match", "go"), source="agent")
    assert again.id == s0.id and again.label == "should_match" and not again.archived
    assert again.source == "agent" and again.via == {"kind": "agent", "handoff": None, "draft": None}


def test_a_box_not_archived_marked_again_keeps_its_mark(tmp_path):
    a, ms, s0, _ = _two_on_one_frame(tmp_path)
    a.clock.advance(60_000)
    same = a.mark("toy", Mark(s0.origin, BOX, "should_match", "go"), source="agent")
    assert same == s0   # the same mark, as it was
    other = a.mark("toy", Mark(s0.origin, BOX, "look_alike", "go"))
    assert other.id != s0.id and ms.get(s0.id).label == "should_match"


def test_a_handoffs_marks_say_which_handoff(tmp_path):
    a, run = _setup(tmp_path)
    fid = _put(run, render("list"))
    hid = a.handoff(None, "look", [Mark(f"run/{run.id}/{fid}", BOX, "should_match", "go")], scenario="toy")
    [m] = a.marks("toy", "go")
    assert m.sample.via == {"kind": "handoff", "handoff": hid, "draft": None}


def test_a_sent_back_drafts_marks_say_which_draft(tmp_path):
    a, run = _setup(tmp_path)
    fid = _put(run, render("list"))
    ref = a.propose("toy", {"toy.yaml": yaml_with(go_threshold=0.8)}, "r", Author("agent", "Claude"))
    a.reject("toy", ref, "no", marks=[Mark(f"run/{run.id}/{fid}", BOX, "look_alike", "go")])
    [m] = a.marks("toy", "go")
    assert m.sample.via == {"kind": "sent_back", "handoff": None, "draft": int(ref.split("/")[1])}


def test_authoring_relabels_archives_and_deletes(tmp_path):
    a, run = _setup(tmp_path)
    fid = _put(run, render("list"))
    s = a.mark("toy", Mark(f"run/{run.id}/{fid}", BOX, "should_match", "go"))
    a.relabel_mark("toy", "go", s.id, "look_alike")
    [v] = a.marks("toy", "go")
    assert v.sample.label == "look_alike" and v.sample.relabelled_at == a.clock.local_now().isoformat(timespec="seconds")
    assert v.bar == 0.9   # the live go nodes' bar
    with pytest.raises(StoreError):
        a.delete_mark("toy", "go", s.id)
    a.archive_mark("toy", "go", s.id, True)
    assert a.marks("toy", "go")[0].sample.archived
    a.archive_mark("toy", "go", s.id, False)
    assert not a.marks("toy", "go")[0].sample.archived
    a.archive_mark("toy", "go", s.id, True)
    a.delete_mark("toy", "go", s.id)
    assert a.marks("toy", "go") == [] and not s.frame_file.exists()
    with pytest.raises(KeyError):
        a.archive_mark("toy", "go", s.id, True)
    with pytest.raises(ValueError):
        a.relabel_mark("toy", "../go", s.id, "look_alike")


def test_a_marks_own_frame_has_a_ref(tmp_path):
    a, run = _setup(tmp_path)
    img = render("list")
    fid = _put(run, img)
    s = a.mark("toy", Mark(f"run/{run.id}/{fid}", BOX, "should_match", "go"))
    ref = f"mark/toy/go/{s.frame_id}"
    assert np.array_equal(a.ws.frame(ref), read_image(s.frame_file))
    assert a.ws.frame("mark/toy/go/0123456789abcdef") is None
    assert a.ws.frame(f"mark/nope/go/{s.frame_id}") is None
    for bad in [f"mark/toy/../go/{s.frame_id}", f"mark/toy/{s.frame_id}", "mark/toy/go/xyz", f"mark/../go/{s.frame_id}"]:
        with pytest.raises(ValueError):
            a.ws.frame(bad)
