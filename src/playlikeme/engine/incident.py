# PlayLikeMe - why a run paused
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""Why a run paused, and the evidence bundle written for it. Every pause
carries one plain sentence."""
import json
from dataclasses import asdict, dataclass, field, is_dataclass
from enum import StrEnum
from pathlib import Path

from playlikeme import __version__
from playlikeme.i18n import t
from playlikeme.imageio import write_image
from playlikeme.nodes.protocol import PROTOCOL_VERSION


class IncidentKind(StrEnum):
    UNKNOWN_STATE = "unknown_state"
    TRANSITION_TIMEOUT = "transition_timeout"
    STUCK = "stuck"
    CAPTURE_STALLED = "capture_stalled"
    VIEWPORT_MISMATCH = "viewport_mismatch"
    NODE_ERROR = "node_error"
    SAFE_MODE_REFUSED = "safe_mode_refused"


@dataclass(frozen=True)
class Pause:
    """Why a run paused: a kind, and a sentence kept as a locale key plus its
    arguments so the panel can show it in the user's language."""
    kind: IncidentKind
    key: str
    args: dict = field(default_factory=dict)

    def text(self, lang: str) -> str:
        return t(self.key, lang).format(**self.args)

    @property
    def reason(self) -> str:
        return self.text("en")


# -- bundles ------------------------------------------------------------------

BUNDLE_SCHEMA = 1


def write_incident(dir: Path, *, scenario, pause: Pause, mode, state: str | None,
                   expected: str | None, frames, trace, evidence, values: dict[str, float],
                   run: str | None = None, taken=None) -> Path:
    """Write the evidence bundle for a pause and return its folder, named `<seq>-<kind>[-n]`:
    whose it is, the folder it is in says. `run` is the folder name of the run that paused, when
    it keeps a run log; it is recorded only then. `taken` answers whether a name is in use
    elsewhere (another run of the scenario keeps it): it is unique among those too, not only in
    `dir`."""
    s = scenario.scenario
    seq = frames[-1].seq if frames else -1
    base = Path(dir) / f"{max(seq, 0):06d}-{pause.kind}"
    out, n = base, 1
    while out.exists() or (taken is not None and taken(out.name)):
        n += 1
        out = base.with_name(f"{base.name}-{n}")
    (out / "frames").mkdir(parents=True)
    data = {
        "bundle_schema": BUNDLE_SCHEMA,
        "kind": str(pause.kind),
        "reason": pause.reason,
        "reason_key": pause.key,
        "reason_args": pause.args,
        "mode": str(mode),
        "state": state,
        "expected": expected,
        "scenario_id": s.id,
        "scenario_version": scenario.version,
        "protocol_version": PROTOCOL_VERSION,
        "app_version": __version__,
        "nodes": _node_versions(scenario),
        "values": values,
        "trace": [asdict(e) for e in trace],
    }
    if run is not None:
        data["run"] = run
    (out / "incident.json").write_text(json.dumps(data, ensure_ascii=False, indent=2, default=str),
                                       encoding="utf-8")
    for f in frames:
        write_image(out / "frames" / f"{f.seq:06d}.png", f.image)
    rows = []
    for i, e in enumerate(evidence):
        region = e.region
        if is_dataclass(region):
            region = asdict(region)
        elif region is not None:
            region = region.model_dump() if hasattr(region, "model_dump") else str(region)
        row = {"node": e.node, "region": region,
               "score": e.score, "bar": e.bar, "note": e.note, "crop": None}
        if e.crop is not None and e.crop.size:
            name = f"{i:03d}-{e.node}.png"
            write_image(out / "evidence" / name, e.crop)
            row["crop"] = f"evidence/{name}"
        rows.append(row)
    (out / "evidence.json").write_text(json.dumps(rows, ensure_ascii=False, indent=2),
                                       encoding="utf-8")
    return out


def _node_versions(loaded) -> dict[str, str]:
    s, resolve = loaded.scenario, loaded.nodes.resolve
    refs = [r for st in s.states.values() for r in st.identify]
    events = [e for st in s.states.values() for e in st.events] + list(s.global_events)
    refs += [r for e in events for r in e.conditions + e.actions]
    out = {r.node: resolve(r.node, r.major).spec.version for r in refs}
    stack = [r.params for r in refs]
    while stack:                       # child refs (core.each fields, core.count_true checks)
        value = stack.pop()
        if isinstance(value, dict):
            if isinstance(value.get("node"), str):
                out[value["node"]] = resolve(value["node"], value.get("major", 1)).spec.version
            stack.extend(value.values())
        elif isinstance(value, list):
            stack.extend(value)
    return out
