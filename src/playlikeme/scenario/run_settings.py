# PlayLikeMe - what of a run this computer sets above the scenario
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""The settings whose right value depends on the computer or the person at it: how long a run waits
for them, for a new picture, and on a screen it does not know. The scenario's value is the default;
what the author set in the start box goes before it, on this computer only (docs/design.md, The user
comes first). Milliseconds throughout, by the names the scenario file gives them."""
from dataclasses import dataclass


@dataclass(frozen=True)
class _Setting:
    group: str          # where the scenario file has it
    high_s: int         # the most this computer may set
    off: bool = False   # 0 means never

    def takes(self, ms) -> bool:
        """Whole seconds in range. Only what is set here is held to it: a scenario's own may be any."""
        if isinstance(ms, bool) or not isinstance(ms, int):
            return False
        return (self.off and ms == 0) or (ms % 1000 == 0 and 1000 <= ms <= self.high_s * 1000)


SETTINGS = {"resume_after_idle_ms": _Setting("settings", 120, off=True),
            "frame_stall_ms": _Setting("limits", 60),
            "unknown_grace_ms": _Setting("limits", 60)}


def own(scenario) -> dict[str, int]:
    """The scenario's own value of each."""
    return {k: getattr(getattr(scenario, s.group), k) for k, s in SETTINGS.items()}


def bad_setting(choice: dict, default: dict) -> str | None:
    """The one of `choice` that cannot be set, or None. The default itself always can."""
    return next((k for k, v in choice.items()
                 if v is not None and not (type(v) is int and v == default[k]) and not SETTINGS[k].takes(v)), None)


def usable(kept: dict) -> dict[str, int]:
    """What of `kept` (Workspace.run_choice) is a setting: the file may have been edited by hand."""
    return {k: kept[k] for k, s in SETTINGS.items() if k in kept and s.takes(kept[k])}


def differing(scenario, kept: dict) -> dict[str, tuple[int, int]]:
    """Each one this computer sets to something else than the scenario: (here, the scenario's)."""
    theirs = own(scenario)
    return {k: (v, theirs[k]) for k, v in usable(kept).items() if v != theirs[k]}
