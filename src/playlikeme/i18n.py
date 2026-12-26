# PlayLikeMe - UI string lookup
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""UI strings. Every user-facing string lives in locales/<lang>.json."""
import json
from functools import cache
from pathlib import Path

LANGS = ("en", "zh-TW", "zh-CN", "ja", "ko")
_DIR = Path(__file__).resolve().parent / "locales"


@cache
def strings(lang: str) -> dict[str, str]:
    if lang not in LANGS:
        raise ValueError(f"unsupported language {lang!r}")
    return json.loads((_DIR / f"{lang}.json").read_text(encoding="utf-8"))


def t(key: str, lang: str) -> str:
    """The string for key in lang, else in English, else the key itself."""
    return strings(lang).get(key) or strings("en").get(key) or key
