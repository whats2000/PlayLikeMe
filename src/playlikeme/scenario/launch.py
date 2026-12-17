# PlayLikeMe - what a scenario says about opening its game
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""A scenario may declare which page its debug browser opens and how large the page area is, so
the panel can open it with one press. It declares what to open, never how: there is no command,
no argument and no profile path in it, because a scenario is shared and importing one must not
run a program. `kind` names the backend that opens it; only Chrome exists."""
from dataclasses import dataclass
from typing import Literal
from urllib.parse import urlsplit

from pydantic import BaseModel, ConfigDict, Field, PositiveInt, field_validator

MAX_PAGE_PX = 16384   # larger than any screen; a typo, not a window


class Launch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    kind: Literal["chrome"]
    url: str | None = None                                      # http or https only
    window: tuple[PositiveInt, PositiveInt] | None = None       # the PAGE area, CSS px

    @field_validator("url")
    @classmethod
    def web_page(cls, url):
        if url is None:
            return url
        parts = urlsplit(url)
        if (parts.scheme not in ("http", "https") or not parts.hostname
                or any(c.isspace() or ord(c) < 32 for c in url)):
            raise ValueError("url must be an http or https address without spaces")
        return url

    @field_validator("window", mode="before")
    @classmethod
    def whole_numbers(cls, window):
        if isinstance(window, (list, tuple)) and any(isinstance(v, (bool, float)) for v in window):
            raise ValueError("window is two whole numbers: [width, height]")
        return window

    @field_validator("window")
    @classmethod
    def not_absurd(cls, window):
        if window is not None and max(window) > MAX_PAGE_PX:
            raise ValueError(f"window is at most {MAX_PAGE_PX} px each way")
        return window


@dataclass(frozen=True)
class LaunchPlan:
    """What a launch does, every default filled in."""
    kind: str
    url: str | None          # None: a blank tab
    window: tuple[int, int]  # the page area in CSS px


def resolve(scenario) -> LaunchPlan:
    """The declaration of `scenario`, or what stands in for one: a blank tab, with the page area
    the scenario was recorded at (its view in device pixels over its density)."""
    decl = scenario.launch
    w, h = scenario.viewport
    density = scenario.scale or 1
    window = decl.window if decl is not None and decl.window is not None else (round(w / density), round(h / density))
    return LaunchPlan(decl.kind if decl is not None else "chrome", decl.url if decl is not None else None, tuple(window))
