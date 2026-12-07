# PlayLikeMe - cutting glyph exemplars from a frame the scenario already reads
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import numpy as np
import pytest

from fixtures.toy_list import list_doc, render_cards, sample_cards, write_list_scenario
from playlikeme.cli import main
from playlikeme.glyph_cut import GlyphCutError, cut_glyphs, read_items
from playlikeme.imageio import read_image, write_image
from playlikeme.scenario.load import load_scenario


def mask(rows: list[str]) -> np.ndarray:
    m = np.array([[255 if c == "#" else 0 for c in r] for r in rows], np.uint8)
    return np.dstack([m] * 3)


def test_glyphs_are_the_ink_between_empty_columns():
    m = mask(["......",
              ".#..##",
              ".#...#",
              "......"])
    cut = cut_glyphs(m, "17")
    assert [ch for ch, _ in cut] == ["1", "7"]
    assert cut[0][1].shape[:2] == (2, 1) and cut[1][1].shape[:2] == (2, 2)


def test_a_count_mismatch_is_refused_not_guessed():
    with pytest.raises(GlyphCutError, match="3 glyphs .* 2 characters"):
        cut_glyphs(mask([".#.#.#"]), "11")


def test_touching_glyphs_are_refused():
    with pytest.raises(GlyphCutError):
        cut_glyphs(mask(["####"]), "11")



def test_runs_labelled_one_by_one_cut_only_single_characters():
    """'|' labels each run of ink: a run of two touching glyphs is named but not cut,
    an empty label is a speck."""
    m = mask([".#.##.#.#"])
    cut = cut_glyphs(m, "a|bc|d|")
    assert [ch for ch, _ in cut] == ["a", "d"]


def test_run_labels_must_match_the_runs():
    with pytest.raises(GlyphCutError, match="3 glyphs .* 2 runs labelled"):
        cut_glyphs(mask([".#.##.#"]), "a|bc")


TEXTS = ["+160%", "+155%", "+150%", "+140%", "+130%", "+125%", "+120%", "+110%"]


def _bonus_params(doc: dict) -> dict:
    for ref in doc["states"]["grid"]["events"][0]["conditions"]:
        if ref.get("as") == "read":
            return ref["params"]["fields"]["bonus"]["params"]
    raise AssertionError("no read")


def test_cut_glyphs_command_reads_back(tmp_path, capsys):
    """Cut from one frame with the scenario's own steps, then read with the cuts."""
    scen = write_list_scenario(tmp_path)
    frame = tmp_path / "cards.png"
    image = render_cards(sample_cards())
    write_image(frame, image)
    args = ["cut-glyphs", str(scen), str(frame), "--state", "grid", "--items", "read",
            "--field", "bonus", "--out", "cut"]
    for t in TEXTS:
        args += ["--text", t]
    assert main(args) == 0, capsys.readouterr().out
    files = sorted((tmp_path / "templates" / "cut").glob("*.png"))
    assert {p.name[0] for p in files} == set("+%0123456")
    assert {int(v) for p in files for v in np.unique(read_image(p))} <= {0, 255}  # the steps' output

    doc = list_doc()
    _bonus_params(doc).update(glyphs="cut", prepared=True)
    loaded = load_scenario(write_list_scenario(tmp_path, doc))
    items = read_items(loaded, image, "grid", "read")
    assert [it.fields["bonus"].value for it in items] == [t[1:-1] for t in TEXTS]


def test_cut_glyphs_skips_items_marked_dash(tmp_path, capsys):
    scen = write_list_scenario(tmp_path)
    frame = tmp_path / "cards.png"
    write_image(frame, render_cards(sample_cards()))
    args = ["cut-glyphs", str(scen), str(frame), "--state", "grid", "--items", "read",
            "--field", "bonus", "--out", "cut", "--text", "-", "--text", "+155%"]
    assert main(args) == 0
    names = [p.name for p in (tmp_path / "templates" / "cut").glob("*.png")]
    assert len(names) == 5 and all("_1_" in n for n in names)


def test_cut_glyphs_refuses_a_wrong_text(tmp_path, capsys):
    scen = write_list_scenario(tmp_path)
    frame = tmp_path / "cards.png"
    write_image(frame, render_cards(sample_cards()))
    rc = main(["cut-glyphs", str(scen), str(frame), "--state", "grid", "--items", "read",
               "--field", "bonus", "--out", "cut", "--text", "+16%"])
    assert rc == 1 and "item 0" in capsys.readouterr().out
    assert not (tmp_path / "templates" / "cut").exists()


def test_cut_glyphs_refuses_labels_that_do_not_read_back(tmp_path, capsys):
    """Every count matches, but card 0 is labelled +106%: its 6 and 0 swap, and the
    new set cannot read its own cards back, so nothing is kept."""
    scen = write_list_scenario(tmp_path)
    frame = tmp_path / "cards.png"
    write_image(frame, render_cards(sample_cards()))
    rc = main(["cut-glyphs", str(scen), str(frame), "--state", "grid", "--items", "read",
               "--field", "bonus", "--out", "cut", "--text", "+106%", "--text", "-", "--text", "+150%"])
    out = capsys.readouterr().out
    assert rc == 1 and "item 0" in out and "reads back" in out
    assert list((tmp_path / "templates" / "cut").glob("*.png")) == []


def test_cut_glyphs_keeps_what_the_folder_already_has(tmp_path, capsys):
    scen = write_list_scenario(tmp_path)
    frame = tmp_path / "cards.png"
    write_image(frame, render_cards(sample_cards()))
    base = ["cut-glyphs", str(scen), str(frame), "--state", "grid", "--items", "read",
            "--field", "bonus", "--out", "cut"]
    assert main(base + ["--text", "+160%"]) == 0
    before = {p.name for p in (tmp_path / "templates" / "cut").glob("*.png")}
    assert main(base + ["--text", "+106%"]) == 1
    assert {p.name for p in (tmp_path / "templates" / "cut").glob("*.png")} == before


def test_read_back_sees_glyphs_written_after_loading(tmp_path):
    """The folder may be the one the scenario already read (and cached) this run."""
    from playlikeme.glyph_cut import read_back
    doc = list_doc()
    _bonus_params(doc).update(glyphs="cut", prepared=True)
    (tmp_path / "templates" / "cut").mkdir(parents=True)
    loaded = load_scenario(write_list_scenario(tmp_path, doc))
    image = render_cards(sample_cards())
    read_items(loaded, image, "grid", "read")              # caches an empty folder
    from playlikeme.glyph_cut import source_image
    item = read_items(loaded, image, "grid", "read")[0]
    for j, (ch, img) in enumerate(cut_glyphs(source_image(loaded, item, "grid", "read", "bonus"), "+160%")):
        write_image(tmp_path / "templates" / "cut" / f"{ch}_{j}.png", img)
    assert read_back(loaded, image, "grid", "read", "bonus", "cut")[0].value == "160"




def test_cut_glyphs_reads_back_run_labels_as_one_text(tmp_path, capsys):
    scen = write_list_scenario(tmp_path)
    frame = tmp_path / "cards.png"
    write_image(frame, render_cards(sample_cards()))
    rc = main(["cut-glyphs", str(scen), str(frame), "--state", "grid", "--items", "read",
               "--field", "bonus", "--out", "cut", "--text", "+|1|6|0|%"])
    assert rc == 0, capsys.readouterr().out
    assert sorted(p.name[0] for p in (tmp_path / "templates" / "cut").glob("*.png")) == sorted("+160%")


def _cut_args(tmp_path, *extra):
    scen = write_list_scenario(tmp_path)
    frame = tmp_path / "cards.png"
    if not frame.exists():
        write_image(frame, render_cards(sample_cards()))
    return ["cut-glyphs", str(scen), str(frame), "--state", "grid", "--items", "read",
            "--field", "bonus", "--out", "cut", *extra]


@pytest.mark.parametrize("label", ["+1/0%", "+1:0%", "+1\\0%", "+1?0%"])
def test_cut_glyphs_refuses_labels_that_cannot_name_a_file(tmp_path, capsys, label):
    """A glyph is stored under its character's file name: one that cannot be a
    file name (or would leave the folder) is refused before anything is written."""
    assert main(_cut_args(tmp_path, "--text", label)) == 1
    assert "file name" in capsys.readouterr().out
    assert list(tmp_path.rglob("*_cards_*.png")) == []


def test_cut_glyphs_removes_its_files_when_reading_back_fails(tmp_path, capsys, monkeypatch):
    import playlikeme.glyph_cut as gc

    def broken(*a, **k):
        raise RuntimeError("reader crashed")
    monkeypatch.setattr(gc, "read_back", broken)
    assert main(_cut_args(tmp_path, "--text", "+160%")) == 1
    assert "reader crashed" in capsys.readouterr().out
    assert list((tmp_path / "templates" / "cut").glob("*.png")) == []


def test_cut_glyphs_names_an_unknown_state(tmp_path, capsys):
    args = _cut_args(tmp_path, "--text", "+160%")
    args[args.index("--state") + 1] = "nowhere"
    assert main(args) == 1
    assert "nowhere" in capsys.readouterr().out


def test_cut_glyphs_names_a_missing_frame(tmp_path, capsys):
    args = _cut_args(tmp_path, "--text", "+160%")
    args[2] = str(tmp_path / "missing.png")
    assert main(args) == 1
    assert "missing.png" in capsys.readouterr().out
