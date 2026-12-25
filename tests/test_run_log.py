# PlayLikeMe - tests for the run log, on the toy world
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import json

from fixtures.toy import ToyBackend, write_toy_scenario
from playlikeme.clock import FakeClock
from playlikeme.engine.frames import FrameStore
from playlikeme.engine.runlog import RunLog
from playlikeme.engine.runner import Mode, Runner
from playlikeme.scenario.load import load_scenario


def make(tmp_path, steps, mode=Mode.LIVE):
    clock = FakeClock()
    loaded = load_scenario(write_toy_scenario(tmp_path))
    log = RunLog(tmp_path / "run.jsonl")
    store = FrameStore(tmp_path / "frames")
    runner = Runner(loaded, ToyBackend(clock, start="list"), clock, mode=mode,
                    seed=1, run_log=log, frame_store=store)
    reports = [runner.step() for _ in range(steps)]
    log.close()
    return list(RunLog.read(tmp_path / "run.jsonl")), reports, store


def test_every_step_is_one_line(tmp_path):
    lines, _, _ = make(tmp_path, 20)
    assert len(lines) == 20
    seqs = [ln["seq"] for ln in lines]
    assert all(a < b for a, b in zip(seqs, seqs[1:]))
    assert {"t_ms", "seq", "state", "fired", "refused", "status", "pause", "frame",
            "decisions"} <= set(lines[0])


def test_decision_steps_carry_a_frame(tmp_path):
    lines, _, store = make(tmp_path, 20)
    fired = [ln for ln in lines if ln["fired"]]
    assert fired
    for ln in fired:
        assert ln["frame"] and store.path(ln["frame"]) is not None


def test_idle_steps_have_no_frame(tmp_path):
    lines, _, _ = make(tmp_path, 20, Mode.OBSERVE)
    idle = [ln for ln in lines if not ln["fired"] and not ln["refused"]
            and not ln["pause"] and ln["frame"] is None]
    assert idle


def test_log_survives_reopen(tmp_path):
    p = tmp_path / "x.jsonl"
    log = RunLog(p)
    from playlikeme.engine.runner import StepReport
    log.append(StepReport(3, "list", fired=["a"], refused=[("b", "why")]), 120, None)
    log.close()
    log2 = RunLog(p)
    log2.append(StepReport(4, None), 130, "abc")
    log2.close()
    with p.open("a") as f:
        f.write('{"partial"')
    got = list(RunLog.read(p))
    assert [g["seq"] for g in got] == [3, 4]
    assert got[0]["refused"] == [["b", "why"]] and got[0]["t_ms"] == 120
    assert got[1]["frame"] == "abc" and got[1]["pause"] is None


def test_reopen_after_partial_line_keeps_later_lines(tmp_path):
    from playlikeme.engine.runner import StepReport
    p = tmp_path / "y.jsonl"
    log = RunLog(p)
    log.append(StepReport(1, "a"), 10, None)
    log.close()
    with p.open("a") as f:
        f.write('{"seq": 2, "par')
    log = RunLog(p)
    log.append(StepReport(3, "a"), 30, None)
    log.append(StepReport(4, "a"), 40, None)
    log.close()
    assert [g["seq"] for g in RunLog.read(p)] == [1, 3, 4]


def test_state_change_step_carries_a_frame(tmp_path):
    lines, _, store = make(tmp_path, 3, Mode.OBSERVE)
    assert not lines[0]["fired"] and lines[0]["frame"]
    assert store.path(lines[0]["frame"]) is not None
    assert lines[1]["frame"] is None  # same state, nothing decided


def test_read_survives_a_cut_multibyte_character(tmp_path):
    from playlikeme.engine.runner import StepReport
    p = tmp_path / "z.jsonl"
    log = RunLog(p)
    log.append(StepReport(1, "a"), 10, None)
    log.close()
    with p.open("ab") as f:
        f.write('{"seq": 2, "reason": "'.encode() + "暫".encode("utf-8")[:2])
    assert [g["seq"] for g in RunLog.read(p)] == [1]


def _runner(tmp_path, start, store=None, **kw):
    clock = FakeClock()
    loaded = load_scenario(write_toy_scenario(tmp_path))
    log = RunLog(tmp_path / "run.jsonl")
    return Runner(loaded, ToyBackend(clock, start=start), clock, mode=Mode.OBSERVE, seed=1,
                  run_log=log, frame_store=store or FrameStore(tmp_path / "frames"), **kw), log


def test_frame_store_failure_of_any_kind_does_not_escape_step(tmp_path):
    class Broken(FrameStore):
        def put(self, frame, state=None):
            raise RuntimeError("cv2.error stand-in")
    runner, log = _runner(tmp_path, "list", Broken(tmp_path / "f"))
    seen = []
    runner.subscribe(seen.append)
    report = runner.step()
    log.close()
    assert report is not None and len(seen) == 1
    (line,) = list(RunLog.read(tmp_path / "run.jsonl"))
    assert line["frame"] is None
    failed = [e for e in runner.trace.entries() if e.kind == "frame_store_failed"]
    assert failed and "RuntimeError: cv2.error stand-in" in failed[0].detail["error"]


def test_an_unknown_spell_stores_one_frame(tmp_path):
    runner, log = _runner(tmp_path, "blank")
    for _ in range(3):
        runner.step()
    log.close()
    lines = list(RunLog.read(tmp_path / "run.jsonl"))
    assert [ln["state"] for ln in lines] == [None] * 3
    assert sum(1 for ln in lines if ln["frame"]) == 1


def test_run_log_carries_values_and_version(tmp_path):
    from playlikeme.engine.runner import StepReport
    p = tmp_path / "v.jsonl"
    log = RunLog(p)
    log.append(StepReport(1, "a"), 10, None)
    log.append(StepReport(2, "a"), 20, None, {"n": 2.0}, "abc123")
    log.close()
    first, second = list(RunLog.read(p))
    assert first["values"] is None and first["version"] is None
    assert second["values"] == {"n": 2.0} and second["version"] == "abc123"
    lines, _, _ = make(tmp_path / "toy", 5)
    assert all(isinstance(ln["values"], dict) and ln["version"] for ln in lines)


def test_stop_line_keeps_its_reason(tmp_path):
    from playlikeme.engine.runner import RunStatus, StepReport
    log = RunLog(tmp_path / "log.jsonl")
    log.append(StepReport(1, "a"), 10, None)
    log.append(StepReport(2, "a", status=RunStatus.STOPPED, stop_reason="the daily count is used up"), 20, None)
    log.close()
    first, last = list(RunLog.read(tmp_path / "log.jsonl"))
    assert first["stop"] is None and last["stop"] == "the daily count is used up"


def test_a_pause_is_logged_with_its_key_and_arguments(tmp_path):
    from playlikeme.engine.incident import IncidentKind, Pause
    from playlikeme.engine.runner import StepReport
    p = tmp_path / "p.jsonl"
    log = RunLog(p)
    log.append(StepReport(1, None, pause=Pause(IncidentKind.UNKNOWN_STATE, "pause.unknown_after_recovery",
                                               {"count": 8})), 10, None)
    log.close()
    (line,) = RunLog.read(p)
    assert line["pause"]["key"] == "pause.unknown_after_recovery" and line["pause"]["args"] == {"count": 8}
    assert line["pause"]["kind"] == "unknown_state" and "8 recovery attempts" in line["pause"]["reason"]


def test_a_pause_argument_that_is_not_json_is_written_as_text(tmp_path):
    from pathlib import PurePath
    from playlikeme.engine.incident import IncidentKind, Pause
    from playlikeme.engine.runner import StepReport
    p = tmp_path / "q.jsonl"
    log = RunLog(p)
    log.append(StepReport(1, None, pause=Pause(IncidentKind.STUCK, "pause.stuck",
                                               {"event": PurePath("a/b"), "count": 3})), 10, None)
    log.close()
    (line,) = RunLog.read(p)
    assert line["pause"]["args"] == {"event": str(PurePath("a/b")), "count": 3}


def _write(path, lines):
    path.write_text("".join((x if isinstance(x, str) else json.dumps(x)) + "\n" for x in lines), encoding="utf-8")


def test_find_gives_the_line_of_that_step_only(tmp_path):
    p = tmp_path / "log.jsonl"
    _write(p, [{"seq": 1, "state": "a"},
               {"seq": 2, "values": {"seq": 12}, "decisions": [{"seq": 3}]},   # another thing named seq
               '{"seq": 3, "partial"',                                         # a line cut by a crash
               {"seq": 3, "state": "first"}, {"seq": 3, "state": "second"}, {"seq": 12, "state": "\u5217"}])
    assert RunLog.find(p, 1)["state"] == "a"
    assert RunLog.find(p, 3)["state"] == "first"
    assert RunLog.find(p, 12)["state"] == "\u5217"
    assert RunLog.find(p, 4) is None


def test_find_does_not_parse_the_other_steps(tmp_path, monkeypatch):
    # a long run's log is tens of MB: parsing all of it took 1.7 s for every step opened
    p = tmp_path / "log.jsonl"
    _write(p, [{"seq": n, "state": "a"} for n in range(500)])
    parsed = []
    real = json.loads
    monkeypatch.setattr(json, "loads", lambda raw, *a, **k: parsed.append(raw) or real(raw, *a, **k))
    assert RunLog.find(p, 499)["seq"] == 499
    assert len(parsed) == 1


def _brief_log(path):
    def step(n, **kw):
        return {"t_ms": n, "seq": n, "state": "a", "decisions": [{"event_id": "e", "args": [1]}], "swapped": False,
                "values": {"x": n}, **kw}
    lines = [step(0), step(1, decisions=[]), step(2, pause={"reason": 'says "decisions": [ ], "swapped": 1'}),
             step(3, values={"decisions": 1.0, "swapped": 2.0}), {"seq": 4, "state": "old line"}]
    _write(path, lines[:2] + ['{"seq": 9, "decisions": [{"cut'] + lines[2:])
    return lines


def test_a_brief_read_is_the_same_lines_without_their_decisions(tmp_path):
    p = tmp_path / "log.jsonl"
    lines = _brief_log(p)
    got = list(RunLog.read_brief(p))
    assert got == [{k: v for k, v in ln.items() if k != "decisions"} for ln in lines]


def test_a_brief_read_keeps_the_decisions_asked_for(tmp_path):
    p = tmp_path / "log.jsonl"
    lines = _brief_log(p)
    seen = []
    got = list(RunLog.read_brief(p, keep=lambda ln, prev: seen.append(prev and prev["seq"]) or ln["seq"] in (0, 3)))
    assert got[0] == lines[0] and got[3] == lines[3]
    assert all("decisions" not in got[i] for i in (1, 2, 4))
    assert seen == [None, 0, 1, 2, 3]   # each line is asked about with the one before it


def test_a_brief_read_does_not_parse_the_decisions(tmp_path, monkeypatch):
    # they are nine tenths of a long run's log, tens of MB: opening the panel parsed them all
    p = tmp_path / "log.jsonl"
    _brief_log(p)
    parsed = []
    real = json.loads
    monkeypatch.setattr(json, "loads", lambda raw, *a, **k: parsed.append(raw) or real(raw, *a, **k))
    first = next(iter(RunLog.read_brief(p)))
    assert first["seq"] == 0 and len(parsed) == 1 and "event_id" not in str(parsed[0])
