# PlayLikeMe - template images and their variants
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""Templates are files: name.png plus re-cut variants name.v<N>.png."""
import re
from pathlib import Path, PureWindowsPath

import numpy as np

from playlikeme.imageio import read_image


class TemplateStore:
    def __init__(self, root: Path):
        self.root = Path(root)
        self._cache: dict[str, list[np.ndarray]] = {}
        self._glyphs: dict[str, dict[str, list[np.ndarray]]] = {}

    def inside(self, rel: str) -> Path:
        """root / rel, refusing anything that resolves outside root."""
        if Path(rel).is_absolute() or PureWindowsPath(rel).drive or PureWindowsPath(rel).root:
            raise ValueError(f"{rel} leaves the templates folder")
        path = self.root / rel
        if not path.resolve().is_relative_to(self.root.resolve()):
            raise ValueError(f"{rel} leaves the templates folder")
        return path

    def files(self, name: str) -> list[Path]:
        base = self.inside(f"{name}.png")
        variant = re.compile(re.escape(Path(name).name) + r"\.v\d+\.png$")
        folder = base.parent
        found = [base] if base.is_file() else []
        if folder.is_dir():
            found += sorted(p for p in folder.iterdir() if variant.match(p.name))
        return found

    def get(self, name: str) -> list[np.ndarray]:
        if name not in self._cache:
            files = self.files(name)
            if not files:
                raise FileNotFoundError(name)
            self._cache[name] = [read_image(p) for p in files]
        return self._cache[name]

    def glyphs(self, dir_name: str) -> dict[str, list[np.ndarray]]:
        """Exemplars by character: the first character of each file stem."""
        if dir_name not in self._glyphs:
            folder = self.inside(dir_name)
            if not folder.is_dir():
                raise FileNotFoundError(dir_name)
            out: dict[str, list[np.ndarray]] = {}
            for p in sorted(folder.glob("*.png")):
                out.setdefault(p.stem[0], []).append(read_image(p))
            self._glyphs[dir_name] = out
        return self._glyphs[dir_name]
