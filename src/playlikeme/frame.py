# PlayLikeMe - captured frames
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""A captured frame."""
from dataclasses import dataclass

import numpy as np


@dataclass(frozen=True)
class Frame:
    image: np.ndarray  # H x W x 3, BGR, uint8
    t_ms: int          # capture time on the engine's clock
    seq: int           # increases only when the backend produced a new frame

    @property
    def size(self) -> tuple[int, int]:
        h, w = self.image.shape[:2]
        return (w, h)
