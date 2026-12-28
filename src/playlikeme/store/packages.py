# PlayLikeMe - the packages a scenario's own nodes ask for
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""`nodes/requirements.txt` is installed and then `nodes/install.py` is run, into a folder of the
scenario's own (`.plm/packages/<key>/`), never into the engine's environment: they go with the
scenario, and break neither the engine nor another scenario. The folder is at the end of the import
path, so what the engine has too is the engine's: they are resolved against those versions, and a
clash is the installer's error, not a crash in a run.

Installing runs other people's programs, so only a trusted scenario gets here (authoring/core.py).
The folder appears by one rename, whole: a failed or cancelled install leaves none."""
import collections
import hashlib
import logging
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import uuid
from importlib import metadata
from pathlib import Path

from playlikeme.nodes.local import FOLDER
from playlikeme.store.git import StoreError, end_tree

log = logging.getLogger(__name__)

REQUIREMENTS, INSTALL = "requirements.txt", "install.py"
OUTPUT_LINES = 200          # kept of what the installer printed
_NOT_FOUND = re.compile(r"was not found in the package registry|no versions? of|is available and you require|"
                        r"are available and you require|No matching distribution found", re.IGNORECASE)
_OFFLINE = re.compile(r"failed to fetch|error sending request|connection (?:refused|reset|timed out|error)|timed out|"
                      r"dns error|getaddrinfo|name resolution|Failed to establish a new connection|network is unreachable",
                      re.IGNORECASE)
_WANTED = re.compile(r"(?:you require|distribution found for) ([A-Za-z0-9][\w.\-\[\]]*(?:[<>=!~][^\s,]*(?:,[<>=!~][^\s,]*)*)?)")


class PackagesError(StoreError):
    """They could not be installed. `why` is what the panel words (`kind`: not_found, offline or
    other; `package`: the one it was about, if any), `output` what the installer printed last."""
    code, status = "packages", 502

    def __init__(self, output: list[str]):
        self.output = output[-OUTPUT_LINES:]
        self.why = _why("\n".join(output))
        last = next((x.strip() for x in reversed(self.output) if x.strip()), "the installer said nothing")
        what = {"not_found": f"{self.why['package'] or 'one of them'} was not found",
                "offline": "there is no connection to where they come from"}.get(self.why["kind"], last)
        super().__init__(f"the packages its own nodes need could not be installed: {what}")


class PackagesCancelled(StoreError):
    code, status = "cancelled", 409


def _why(said: str) -> dict:
    # a package that is not there is told by an installer that got through: that is asked first
    if _NOT_FOUND.search(said):
        m = _WANTED.search(" ".join(said.split()))
        return {"kind": "not_found", "package": m.group(1).rstrip(".") if m else None}
    return {"kind": "offline" if _OFFLINE.search(said) else "other", "package": None}


def names_any(wants: bytes) -> bool:
    """Whether a requirements file asks for something: one with only comments does not."""
    return any(line.split(b"#")[0].strip() for line in wants.splitlines())


def _asked(root: Path) -> tuple[bytes, bytes] | None:
    """What the version in `root` asks for: its requirements and its install.py (empty: none)."""
    folder = Path(root) / FOLDER
    wants, script = (p.read_bytes() if (p := folder / n).is_file() else b"" for n in (REQUIREMENTS, INSTALL))
    if not names_any(wants):
        wants = b""
    return (wants, script) if wants or script else None


def key(root: Path) -> str | None:
    """The folder of the packages the version in `root` asks for; None when it asks for none."""
    asked = _asked(root)
    if asked is None:
        return None
    h = hashlib.sha256(f"{sys.version_info[0]}.{sys.version_info[1]} {sys.platform}".encode())
    for part in asked:
        h.update(len(part).to_bytes(8, "big") + part)
    return h.hexdigest()[:16]


def installed(folder: Path, root: Path) -> Path | None:
    """Where the packages of the version in `root` are, under `folder`; None when it needs none.
    LookupError when they are not installed."""
    k = key(root)
    if k is None:
        return None
    if not (Path(folder) / k).is_dir():
        raise LookupError("the packages its own nodes need are not installed")
    return Path(folder) / k


_locks: dict[str, threading.Lock] = collections.defaultdict(threading.Lock)


def install(folder: Path, root: Path, cancel: threading.Event | None = None) -> Path | None:
    """The same, installing them when they are not. As long as the installer takes; `cancel` ends it."""
    folder, root = Path(folder).resolve(), Path(root).resolve()   # the installer runs in another folder
    k = key(root)
    if k is None:
        return None
    dest = folder / k
    with _locks[str(dest)]:
        if dest.is_dir():
            return dest
        tmp = dest.with_name(f"{k}.tmp-{uuid.uuid4().hex}")
        tmp.mkdir(parents=True)
        try:
            _fill(tmp, Path(root) / FOLDER, cancel or threading.Event())
            _rename(tmp, dest)
        finally:
            if tmp.exists():
                shutil.rmtree(tmp, ignore_errors=True)
        return dest


def _rename(tmp: Path, dest: Path) -> None:
    for wait in (0.1, 0.2, 0.4, 0.8, 1.6, None):   # a virus scanner may still hold a fresh file
        try:
            os.rename(tmp, dest)
            return
        except OSError:
            if dest.is_dir():
                return          # another process installed the same
            if wait is None:
                raise
            time.sleep(wait)


def _fill(target: Path, nodes: Path, cancel: threading.Event) -> None:
    said: collections.deque[str] = collections.deque(maxlen=OUTPUT_LINES)
    wants, script = nodes / REQUIREMENTS, nodes / INSTALL
    if wants.is_file() and names_any(wants.read_bytes()):
        fd, held = tempfile.mkstemp(suffix=".txt", dir=target)
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write("\n".join(_engine_versions()))
        try:
            _run([*_installer(), "--target", str(target), "-r", str(wants), "-c", held], nodes, {}, said, cancel)
        finally:
            Path(held).unlink(missing_ok=True)
    if script.is_file():
        _run([sys.executable, str(script)], target,
             {"PYTHONPATH": str(target), "PIP_TARGET": str(target), "PYTHONUNBUFFERED": "1"}, said, cancel)


def _installer() -> list[str]:
    if uv := shutil.which("uv"):
        return [uv, "pip", "install", "--no-progress", "--color", "never", "--python", sys.executable]
    return [sys.executable, "-m", "pip", "install", "--no-input", "--disable-pip-version-check", "--progress-bar", "off"]


def _engine_versions() -> list[str]:
    """What the engine has, as constraints: at run time its own are the ones imported."""
    out = set()
    for d in metadata.distributions():
        name, version = d.metadata["Name"], d.version
        if name and version and name.lower() != "playlikeme" and "+" not in version:
            out.add(f"{name}=={version}")
    return sorted(out)


def _run(cmd: list[str], cwd: Path, env: dict, said: collections.deque, cancel: threading.Event) -> None:
    if cancel.is_set():
        raise PackagesCancelled("cancelled")
    said.append("$ " + " ".join(Path(c).name if os.path.isabs(c) else c for c in cmd))
    try:
        p = subprocess.Popen(cmd, cwd=str(cwd), env={**os.environ, "PYTHONIOENCODING": "utf-8", **env},
                             stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                             encoding="utf-8", errors="replace", start_new_session=sys.platform != "win32")
    except OSError as e:
        raise PackagesError([*said, str(e)]) from None

    def read() -> None:
        for line in p.stdout:
            said.append(line.rstrip())
    reader = threading.Thread(target=read, name="plm-packages", daemon=True)
    reader.start()
    try:
        while p.poll() is None:
            if cancel.wait(0.1):
                raise PackagesCancelled("cancelled")
    except BaseException:
        end_tree(p)
        p.wait()
        raise
    finally:
        reader.join(5)
        p.stdout.close()
    if p.returncode != 0:
        log.info("installing packages failed (%s): %s", p.returncode, " | ".join(said))
        raise PackagesError(list(said))


def tidy(folder: Path, keep: set[str]) -> list[str]:
    """Delete the packages in `folder` no version still kept asks for. One whose files this process
    has loaded is only put aside under a `.tmp-` name: the next start deletes it."""
    gone = []
    for d in (Path(folder).iterdir() if Path(folder).is_dir() else []):
        if ".tmp-" in d.name or d.name in keep or not d.is_dir():
            continue
        aside = d.with_name(f"{d.name}.tmp-{uuid.uuid4().hex}")
        try:
            os.rename(d, aside)
        except OSError:
            continue            # held open: whole, and tried again next time
        shutil.rmtree(aside, ignore_errors=True)
        gone.append(d.name)
    return sorted(gone)
