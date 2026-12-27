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

from pydantic import BaseModel, ConfigDict, PositiveInt, ValidationError, field_validator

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
        if isinstance(window, (list, tuple)) and any(isinstance(v, bool) or not isinstance(v, int) for v in window):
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


def choice_error(choice: dict) -> str | None:
    """The part of a local choice (`url`, `window`) that is not one, or None."""
    for part in ("url", "window"):
        if choice.get(part) is not None:
            try:
                Launch.model_validate({"kind": "chrome", part: choice[part]})
            except ValidationError:
                return part
    return None


def with_choice(plan: LaunchPlan, choice: dict) -> LaunchPlan:
    """`plan` with what this computer opens instead of it (Workspace.launch_choice). A part that
    is not a page or a window (a file edited by hand) is ignored."""
    kept = {k: choice[k] for k in ("url", "window") if choice.get(k) is not None and not choice_error({k: choice[k]})}
    return LaunchPlan(plan.kind, kept.get("url", plan.url), tuple(kept.get("window", plan.window)))


View = tuple[tuple[int, int], float | None]     # a size in device pixels and its density; None: `at_density`


def view_for(scenario, choice: dict) -> View | None:
    """The view a run keeps when this computer opens `scenario` at a size of its own (`choice`), or at
    the placeholder size of one with nothing built in it. None: the scenario's own view. Where the
    scenario declares no density the size is the window's, for `at_density`."""
    default = resolve(scenario)
    window = with_choice(default, choice).window
    if window == default.window and (scenario.states or scenario.scale):
        return None
    if not scenario.scale:
        return window, None
    return (round(window[0] * scenario.scale), round(window[1] * scenario.scale)), scenario.scale


def at_density(view: View | None, dpr) -> View | None:
    """`view` in device pixels at the display's own density, where it has none yet. Any other density
    makes Chrome shrink and restore the page on screen at every capture."""
    if view is None or view[1] is not None or not isinstance(dpr, (int, float)) or dpr <= 0:
        return view
    return (round(view[0][0] * dpr), round(view[0][1] * dpr)), dpr


def resolve(scenario) -> LaunchPlan:
    """The declaration of `scenario`, or what stands in for one: a blank tab, with the page area
    the scenario was recorded at (its view in device pixels over its density)."""
    decl = scenario.launch
    w, h = scenario.viewport
    density = scenario.scale or 1
    window = decl.window if decl is not None and decl.window is not None else (round(w / density), round(h / density))
    return LaunchPlan(decl.kind if decl is not None else "chrome", decl.url if decl is not None else None, tuple(window))
