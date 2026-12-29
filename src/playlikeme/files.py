# PlayLikeMe - puts a finished file in the place of the old one
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import os
import time
from pathlib import Path


def swap_in(tmp: Path, dest: Path) -> None:
    """`tmp`, written whole, becomes `dest`. On Windows a file that is open anywhere cannot be
    replaced (a reader in another thread, a virus scanner on a fresh file): that is over in a moment,
    so it is waited for, about 1.5 s at most. Refused for longer, `dest` stays and `tmp` goes."""
    for wait in (0.02, 0.05, 0.1, 0.2, 0.4, 0.8, None):
        try:
            os.replace(tmp, dest)
            return
        except PermissionError:
            if wait is None:
                Path(tmp).unlink(missing_ok=True)
                raise
            time.sleep(wait)
