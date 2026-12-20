# PlayLikeMe - daemon
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""The one mapping from an authoring failure to a status and one plain sentence.
The API answers it as HTTP; the MCP tools raise it as a ToolError."""
import logging

from playlikeme.scenario.load import ScenarioError
from playlikeme.store.git import DirtyRepo, DraftConflict, GitMissing, StoreBroken, StoreError
from playlikeme.store.handoffs import UnknownIncident

log = logging.getLogger(__name__)

# A setup problem the author must fix: the one place a git word is shown.
NO_GIT = "PlayLikeMe needs git to keep scenario versions; install git and restart"


def one_line(text) -> str:
    lines = str(text).strip().splitlines()
    return lines[0] if lines else ""


def error_sentence(e: BaseException, logger: logging.Logger = log) -> tuple[int, str]:
    """(HTTP status, sentence). Store internals and anything unexpected are logged
    to the caller's `logger` with their traceback, and never shown."""
    if isinstance(e, UnknownIncident):
        return 404, one_line(e)
    if isinstance(e, DirtyRepo):
        return 409, "the scenario folder has unsaved edits in: " + ", ".join(e.paths)
    if isinstance(e, DraftConflict):
        return 409, one_line(e)
    if isinstance(e, GitMissing):
        return 503, NO_GIT
    if isinstance(e, StoreBroken):
        logger.error("the scenario store failed", exc_info=e)
        return 500, "the scenario store failed"
    if isinstance(e, (StoreError, ScenarioError)):
        return getattr(e, "status", 400), one_line(e) or "the scenario store refused that"
    logger.error("internal error", exc_info=e)
    return 500, "internal error"
