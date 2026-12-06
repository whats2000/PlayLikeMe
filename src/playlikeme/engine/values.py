# PlayLikeMe - counters a scenario keeps between frames
# Copyright (C) 2026 whats2000
#
# Adapted from Klick'r (Smart AutoClicker)
#   https://github.com/Nain57/Smart-AutoClicker
#   core/smart/processing/src/main/java/com/buzbuz/smartautoclicker/core/processing/data/processor/state/CountersState.kt, commit 699bff818519bc418addb7f0bdad5fbfb6c3f720
#   Copyright (C) 2024 Kevin Buzeau
# Changes (2026-12-06): ported from Kotlin to Python; listener callbacks
#   dropped; added snapshot().
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""Counters: created from the scenario's declarations with their defaults.
Writes to undeclared names are ignored, as in Klick'r."""
from playlikeme.scenario.schema import Counter


class Values:
    def __init__(self, counters: list[Counter], collections: list[str] = ()):
        self._values = {c.name: float(c.default) for c in counters}
        self._collections: dict[str, list] = {name: [] for name in collections}

    def collection(self, name: str) -> list:
        """A declared collection (KeyError otherwise); lists of items kept across frames."""
        return self._collections[name]

    def get(self, name: str) -> float:
        return self._values[name]

    def set(self, name: str, value: float) -> None:
        if name in self._values:
            self._values[name] = float(value)

    def snapshot(self) -> dict[str, float]:
        out = dict(self._values)
        out.update({f"collection.{name}.count": float(len(v)) for name, v in self._collections.items()})
        return out
