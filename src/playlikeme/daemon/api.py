# PlayLikeMe - daemon
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""The author's JSON API over the authoring core and the runner host. Every
route answers JSON; an error is one sentence, never a traceback or a store
internal. Routes that change live, pending or runs publish the bus item."""
import base64
import binascii
import contextlib
import functools
import json
import logging
import re
import threading
import time
from pathlib import Path

import anyio
from starlette.background import BackgroundTask
from starlette.concurrency import run_in_threadpool
from starlette.exceptions import HTTPException
from starlette.responses import JSONResponse, Response
from starlette.routing import Route

import playlikeme
from playlikeme.authoring import tools
from playlikeme.authoring.drafts import Author
from playlikeme.backends.cdp import chrome, launch
from playlikeme.backends.cdp.transport import CdpError
from playlikeme.daemon import uidata
from playlikeme.daemon.chrome_port import check_port
from playlikeme.daemon.launcher import Busy
from playlikeme.daemon.errors import error_sentence, one_line as _one_line
from playlikeme.daemon.folder import show_folder
from playlikeme.daemon.restart import AlreadyRestarting
from playlikeme.daemon.wire import handoff_json, item_json, mark_entry, to_json
from playlikeme.engine.runner import Mode
from playlikeme.scenario.launch import choice_error, resolve, with_choice
from playlikeme.scenario.run_settings import SETTINGS, bad_setting, own, usable
from playlikeme.store.frame_settings import write_settings
from playlikeme.store.git import StoreBroken
from playlikeme.store.handoffs import subject
from playlikeme.store.marks import Mark
from playlikeme.store.packages import PackagesError

log = logging.getLogger(__name__)

PANEL = Author("author", "panel")
INSTALLS = 4   # at once; another waits its turn
WAIT_MAX_S = 60   # the longest an inbox wait request is held
_MODES = [str(m) for m in Mode]
MODE_REQUIRED = f"mode is required: {', '.join(_MODES[:-1])} or {_MODES[-1]}"


# The source file whose `__version__` is what a restart would run (tests point it elsewhere).
VERSION_FILE = Path(playlikeme.__file__)
_VERSION = re.compile(r'^__version__\s*=\s*["\']([^"\']+)["\']', re.M)


def disk_version() -> str | None:
    """The version written in the source now, or None when it cannot be read."""
    try:
        m = _VERSION.search(VERSION_FILE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    return m.group(1) if m else None


class ApiError(Exception):
    def __init__(self, status: int, message: str, code: str | None = None):
        super().__init__(message)
        self.status = status
        self.message = message
        self.code = code   # what a client may translate; the message stays one English sentence


def _error(e: Exception) -> JSONResponse:
    if isinstance(e, ApiError):
        body = {"error": e.message, **({"code": e.code} if e.code else {})}
        return JSONResponse(body, status_code=e.status)
    status, sentence = error_sentence(e, log)
    body = {"error": sentence}
    for part in ("code", "scenario"):   # what went wrong as a word, and the scenario in the way
        if isinstance(value := getattr(e, part, None), str):
            body[part] = value
    if isinstance(e, PackagesError):
        body.update(why=e.why, output=e.output)
    return JSONResponse(body, status_code=status)


async def http_error(request, exc: HTTPException) -> JSONResponse:
    """Starlette's own refusals (no such route, wrong method) as JSON too."""
    messages = {404: "not found", 405: "method not allowed"}
    return JSONResponse({"error": messages.get(exc.status_code, _one_line(exc.detail))},
                        status_code=exc.status_code)


def _route(path: str, fn, methods=("GET",)) -> Route:
    async def endpoint(request):
        try:
            answer = await fn(request)
            return answer if isinstance(answer, Response) else JSONResponse(answer)
        except Exception as e:
            return _error(e)
    return Route(path, endpoint, methods=list(methods))


# -- request parts -----------------------------------------------------------

def _auth(request):
    return request.app.state.auth


def _host(request):
    host = request.app.state.host_runner
    if host is None:
        raise ApiError(503, "this daemon runs no scenarios")
    return host


async def _body(request) -> dict:
    raw = await request.body()
    if not raw.strip():
        return {}
    try:
        data = json.loads(raw)
    except ValueError:
        raise ApiError(400, "the body is not JSON") from None
    if not isinstance(data, dict):
        raise ApiError(400, "the body must be a JSON object")
    return data


def _field(body: dict, name: str, kind, default=...):
    if name not in body or body[name] is None:
        if default is ...:
            raise ApiError(400, f"missing field {name}")
        return default
    value = body[name]
    if not isinstance(value, kind) or (kind is int and isinstance(value, bool)):
        raise ApiError(400, f"field {name} has the wrong type")
    return value


async def _scenario(request, sid: str | None = None) -> str:
    sid = request.path_params["id"] if sid is None else sid
    if sid not in await run_in_threadpool(_auth(request).scenario_ids):
        raise ApiError(404, f"no scenario {sid}")
    return sid


def _patch(raw) -> dict:
    if not isinstance(raw, dict):
        raise ApiError(400, "field patch must be an object of paths")
    out = {}
    for path, content in raw.items():
        if content is None:
            out[path] = None
        elif isinstance(content, dict) and set(content) == {"text"} and isinstance(content["text"], str):
            out[path] = content["text"]
        elif isinstance(content, dict) and set(content) == {"base64"} and isinstance(content["base64"], str):
            try:
                out[path] = base64.b64decode(content["base64"], validate=True)
            except (binascii.Error, ValueError):
                raise ApiError(400, f"{path} is not valid base64") from None
        else:
            raise ApiError(400, f"{path} must be {{\"text\": ...}}, {{\"base64\": ...}} or null")
    return out


def _mark(raw) -> Mark:
    if not isinstance(raw, dict):
        raise ApiError(400, "a mark must be an object")
    box = raw.get("box")
    if not (isinstance(box, list) and len(box) == 4
            and all(isinstance(v, int) and not isinstance(v, bool) for v in box)):
        raise ApiError(400, "a mark's box must be four whole numbers")
    for k in ("frame", "label", "template"):
        if not isinstance(raw.get(k), str):
            raise ApiError(400, f"a mark needs a {k}")
    return Mark(raw["frame"], tuple(box), raw["label"], raw["template"])


def _marks(body: dict) -> list[Mark]:
    return [_mark(m) for m in _field(body, "marks", list, [])]


async def _checked(fn, *args, **kw):
    """An authoring call whose marks may be refused with a ValueError."""
    try:
        return await run_in_threadpool(fn, *args, **kw)
    except ValueError as e:
        raise ApiError(400, _one_line(e)) from None


# -- bus items ---------------------------------------------------------------

# The change is already made when these run: a failure here is logged, never the response.

async def _publish_live(request, sid: str) -> None:
    bus = request.app.state.bus
    if bus is None:
        return
    try:
        state = await run_in_threadpool(_auth(request).live_state, sid)
        bus.publish({"type": "live", "scenario": sid, **to_json(state)})
    except Exception:
        log.exception("could not publish the live state of %s", sid)


class Lists:
    """Lists of scenarios are read in worker threads, so a read begun later can end first. Each
    read is numbered when it begins; a list is sent only if no later read went out before it, and
    a panel is not sent one older than its own snapshot, nor a snapshot older than one sent. Sent
    out of order, an older list would undo a scenario just added (or bring back one just deleted)
    on every open panel."""
    def __init__(self):
        self._lock = threading.Lock()
        self._begun = 0
        self._sent = 0
        self._entries: list[dict] = []   # the list sent last

    def begin(self) -> int:
        with self._lock:
            self._begun += 1
            return self._begun

    def newest(self, n: int, entries: list[dict]) -> bool:
        """True, and `n` counts as sent, unless a read begun after it was sent already."""
        with self._lock:
            if n <= self._sent:
                return False
            self._sent, self._entries = n, entries
            return True

    def latest(self, n: int, entries: list[dict]) -> tuple[int, list[dict]]:
        """Read `n` and its `entries`, or the list sent already whose read began after it."""
        with self._lock:
            return (self._sent, self._entries) if n < self._sent else (n, entries)


def lists(app) -> Lists:
    """The app's numbering of list reads, made on first use (the event loop is one thread)."""
    found = getattr(app.state, "lists", None)
    if found is None:
        found = app.state.lists = Lists()
    return found


LISTED = "_listed"   # a scenarios item's read number: the daemon's own, never sent to a panel


def scenarios_item(app, n: int, entries: list[dict]) -> dict:
    return {"type": "scenarios", "status": entries, "live": {e["id"]: e["live"] for e in entries}, LISTED: n}


async def _publish_scenarios(request) -> None:
    """The list of scenarios changed: what a snapshot says of them, for every open panel."""
    bus = request.app.state.bus
    if bus is None:
        return
    try:
        n = lists(request.app).begin()
        entries = await status(request)
        if lists(request.app).newest(n, entries):   # else a later read went out: it has this change too
            bus.publish(scenarios_item(request.app, n, entries))
    except Exception:
        log.exception("could not publish the scenarios")


async def _publish_pending(request) -> None:
    bus = request.app.state.bus
    if bus is None:
        return
    try:
        bus.publish({"type": "pending", "count": len(await run_in_threadpool(_auth(request).pending))})
    except Exception:
        log.exception("could not publish the pending count")


def _publish_marks(request, sid: str | None, templates) -> None:
    """The marks of these templates changed: every open panel reads them again."""
    bus = request.app.state.bus
    if bus is None or sid is None:
        return
    try:
        for template in dict.fromkeys(templates):
            bus.publish({"type": "marks", "scenario": sid, "template": template})
    except Exception:
        log.exception("could not publish the marks of %s", sid)


async def _draft(request, sid: str) -> str:
    """The draft ref the path names, or 404."""
    n = request.path_params["n"]
    drafts = await run_in_threadpool(_auth(request).drafts, sid)
    if not any(d.n == n for d in drafts):
        raise ApiError(404, f"{sid} has no draft/{n}")
    return f"draft/{n}"


# -- reading -----------------------------------------------------------------

async def health(request):
    """The running version beside the one on disk: they differ after an upgrade until a restart."""
    return {"version": playlikeme.__version__, "disk_version": await run_in_threadpool(disk_version)}


async def restart(request):
    """Restart the daemon on the version on disk. Answers 202 at once; the runs are stopped at
    their next step and the new process takes over (daemon/restart.py)."""
    restarter = request.app.state.restart
    if restarter is None:
        raise ApiError(503, "this daemon cannot restart itself")
    try:
        restarter.claim()
    except AlreadyRestarting as e:
        raise ApiError(409, str(e)) from None
    version = await run_in_threadpool(disk_version)
    return JSONResponse({"restarting": True, "version": version}, status_code=202,
                        background=BackgroundTask(restarter.go, request.app.state.host_runner,
                                                  request.app.state.chrome))


async def status(request):
    auth, host = _auth(request), request.app.state.host_runner
    states = await run_in_threadpool(auth.status)
    runs = {r["run"]: r for r in await run_in_threadpool(host.runs)} if host is not None else {}
    out = []
    for st in states:
        item = to_json(st)
        hosted = runs.get(st.run)
        # The host knows a run's status as it is (an error, a pause); the log only its last step.
        item["run_status"] = hosted["status"] if hosted else st.run_status
        item["reason"] = (hosted["reason"] or None) if hosted else None
        item["reasons"] = hosted.get("reasons") or None if hosted else None   # `reason` per locale
        item["title"] = hosted.get("title") if hosted else None   # the tab a live run drives
        item["mode"] = hosted.get("mode") if hosted else None     # observe, safe or live
        out.append(item)
    return out


async def scenario(request):
    sid = await _scenario(request)
    ref = request.query_params.get("ref", "live")
    return to_json(await run_in_threadpool(_auth(request).scenario, sid, ref))


async def versions(request):
    return to_json(await run_in_threadpool(_auth(request).versions, await _scenario(request)))


async def drafts(request):
    return to_json(await run_in_threadpool(_auth(request).drafts, await _scenario(request)))


async def draft_changes(request):
    """What a draft changes against the live version: docs/ui-data-contract.md, Draft changes."""
    sid = await _scenario(request)
    ref = await _draft(request, sid)
    try:
        return await run_in_threadpool(_auth(request).draft_changes, sid, ref,
                                       request.query_params.get("lang", "en"))
    except ValueError as e:
        raise ApiError(400, _one_line(e)) from None


async def step(request):
    run, seq = request.path_params["run"], request.path_params["seq"]
    found = await run_in_threadpool(_auth(request).step, run, seq)
    if found is None:
        raise ApiError(404, f"no step {seq} in run {run}")
    return to_json(found)


async def incident(request):
    return to_json(await run_in_threadpool(_auth(request).incident, request.path_params["id"]))


async def marks(request):
    """A template's marks with their scores (the route still says samples: its old name)."""
    sid, template = await _scenario(request), request.path_params["template"]
    if "\\" in template or any(p in ("", ".", "..") for p in template.split("/")):
        raise ApiError(404, f"no template {template}")
    return to_json(await run_in_threadpool(_auth(request).marks, sid, template))


def _template(raw: str) -> str:
    if "\\" in raw or any(p in ("", ".", "..") for p in raw.split("/")):
        raise ApiError(404, f"no template {raw}")
    return raw


async def template_marks(request):
    """A template's marks, archived ones too, each with the live version's score: docs/ui-data-contract.md,
    A template's marks."""
    sid, template = await _scenario(request), _template(request.path_params["template"])
    views = await run_in_threadpool(_auth(request).marks, sid, template)
    return [mark_entry(sid, template, v) for v in views]


async def _mark_call(request, fn, *args):
    try:
        await _checked(fn, *args)
    except KeyError as e:
        raise ApiError(404, f"no mark {e.args[0]}") from None
    return {"ok": True}


async def change_mark(request):
    """Relabel a mark (`label`) and/or archive it or take it back (`archived`)."""
    sid, body = await _scenario(request), await _body(request)
    template, mark = _field(body, "template", str), _field(body, "mark", str)
    label, archived = _field(body, "label", str, None), _field(body, "archived", bool, None)
    if label is None and archived is None:
        raise ApiError(400, "nothing to change: give label or archived")
    auth = _auth(request)
    if label is not None:
        await _mark_call(request, auth.relabel_mark, sid, template, mark, label)
    if archived is not None:
        await _mark_call(request, auth.archive_mark, sid, template, mark, archived)
    _publish_marks(request, sid, [template])
    return {"ok": True}


async def delete_mark(request):
    """Delete an archived mark for good, with its frame when no other mark is on it."""
    sid, body = await _scenario(request), await _body(request)
    template = _field(body, "template", str)
    out = await _mark_call(request, _auth(request).delete_mark, sid, template, _field(body, "mark", str))
    _publish_marks(request, sid, [template])
    return out


async def ui_run(request):
    """One run in the shape the panel needs: docs/ui-data-contract.md."""
    sid = request.query_params.get("scenario")
    if not sid:
        raise ApiError(400, "missing scenario")
    sid = await _scenario(request, sid)
    host = request.app.state.host_runner
    hosted = await run_in_threadpool(host.runs) if host is not None else []
    try:
        return await run_in_threadpool(uidata.ui_run, _auth(request), sid,
                                       request.query_params.get("run", "latest"), hosted, _number(request, "range_ms"))
    except uidata.NoSuchRun as e:
        raise ApiError(404, _one_line(e)) from None


def _number(request, name: str) -> int | None:
    raw = request.query_params.get(name)
    if raw is None:
        return None
    if not re.fullmatch(r"\d{1,15}", raw):
        raise ApiError(400, f"{name} must be a whole number")
    return int(raw)


async def _of_run(request, fn, *args, **kw):
    """Ask `fn` about the run the query names."""
    sid, run = request.query_params.get("scenario"), request.query_params.get("run")
    if not sid or not run:
        raise ApiError(400, "missing scenario or run")
    sid = await _scenario(request, sid)
    try:
        return await run_in_threadpool(functools.partial(fn, _auth(request), sid, run, *args, **kw))
    except uidata.NoSuchRun as e:
        raise ApiError(404, _one_line(e)) from None


async def ui_steps(request):
    """A stretch of a run: `from` and `to`, or `seq` or `after` with `range_ms`."""
    from_, to, seq, after, range_ms = (_number(request, k) for k in ("from", "to", "seq", "after", "range_ms"))
    span = (from_, to) if from_ is not None and to is not None else None
    if span is None and (range_ms is None or (seq is None and after is None)):
        raise ApiError(400, "ask for from and to, or for seq or after with range_ms")
    return await _of_run(request, uidata.ui_steps, span=span, seq=seq, after=after, range_ms=range_ms or 0)


async def ui_overview(request):
    return await _of_run(request, uidata.ui_overview, max(60_000, _number(request, "bucket_ms") or 3_600_000),
                         _number(request, "midnight") or 0)


async def ui_notable(request):
    return await _of_run(request, uidata.ui_notable, _number(request, "before"), _number(request, "limit") or 500,
                         bool(_number(request, "odd")))


async def state_frames(request):
    """Each state's latest kept frame over recent runs: docs/ui-data-contract.md."""
    sid = await _scenario(request)
    return await run_in_threadpool(uidata.state_frames, _auth(request), sid)


async def _tool(request, fn, *args):
    try:
        return await run_in_threadpool(fn, _auth(request), *args)
    except tools.FrameGone as e:
        raise ApiError(404, _one_line(e)) from None


async def identify_frame(request):
    """Every state's identify conditions on a frame: docs/ui-data-contract.md."""
    body = await _body(request)
    sid = await _scenario(request)
    return await _tool(request, tools.identify, sid, _field(body, "frame", str))


async def test_node(request):
    body = await _body(request)
    sid = await _scenario(request)
    params = body.get("params")
    if params is not None and not isinstance(params, dict):
        raise ApiError(400, "params must be a map of parameter names to values")
    return await _tool(request, tools.test_node, sid, _field(body, "frame", str),
                       _field(body, "where", str), params)


async def cut_template(request):
    body = await _body(request)
    sid = await _scenario(request)
    return await _tool(request, tools.cut, sid, _field(body, "frame", str), body.get("box"),
                       _field(body, "template", str))


async def pending(request):
    return to_json(await run_in_threadpool(_auth(request).pending))


async def handoffs(request):
    """Deprecated for the panel's inbox (`GET /api/inbox`): the handoffs, in the old state words."""
    hs = await run_in_threadpool(_auth(request).handoffs, mark_seen=False)
    return [handoff_json(h) for h in hs if h.kind == "handoff"]


# -- adding a scenario ---------------------------------------------------------

async def create_scenario(request):
    sid = await run_in_threadpool(_auth(request).adding.create, _field(await _body(request), "name", str))
    await _publish_scenarios(request)
    return {"id": sid}


async def install_scenario(request):
    """Clone a scenario. Answers once it is whole; `cancel_install` with the same address ends it."""
    address = _field(await _body(request), "address", str)
    # threads of their own: a long transfer takes none of those the other requests share
    limit = request.app.state.installs
    sid = await anyio.to_thread.run_sync(_auth(request).adding.install, address, limiter=limit)
    await _publish_scenarios(request)
    return {"id": sid}


async def cancel_install(request):
    await run_in_threadpool(_auth(request).adding.cancel, _field(await _body(request), "address", str))
    return {"ok": True}


async def reread_scenarios(request):
    """The folder may have changed by hand: every open panel gets the list as it is now."""
    await _publish_scenarios(request)
    return {"ok": True}


async def open_scenarios(request):
    folder = _auth(request).ws.scenarios_dir

    def show():
        folder.mkdir(parents=True, exist_ok=True)
        show_folder(folder)
    await run_in_threadpool(show)
    return {"ok": True}


async def delete_scenario(request):
    """Out of the list at once. `bin` true: `undelete_scenario` brings it back for a while, the
    recycle bin after. False: its disk has no recycle bin, so it is deleted for good, and only when
    the body says `"forGood": true` (the panel asks the author first; a caller that did not ask
    loses nothing)."""
    sid = await _scenario(request)
    auth, host = _auth(request), request.app.state.host_runner
    for_good = (await _body(request)).get("forGood") is True
    if not for_good and not auth.removing.has_bin(auth._repo(sid).dir):
        raise ApiError(409, f"{sid} is on a disk with no recycle bin: deleting it cannot be undone. "
                            'Send {"forGood": true} to delete it for good', "forGood")

    def remove():
        auth.trusting.cancel(sid, wait_s=10)   # its folder is not moved under an installer
        with host.set_aside(sid) if host is not None else contextlib.nullcontext():
            return auth.removing.remove(sid)
    binned = await run_in_threadpool(remove)
    await _publish_scenarios(request)
    return {"ok": True, "bin": binned}


async def undelete_scenario(request):
    await run_in_threadpool(_auth(request).removing.restore, request.path_params["id"])
    await _publish_scenarios(request)
    return {"ok": True}


async def trust(request):
    """Trust a scenario from somewhere else, or no longer. Answers once the packages of its own nodes
    are installed; `cancel_trust` ends that."""
    sid, trusted = await _scenario(request), _field(await _body(request), "trusted", bool)
    host = request.app.state.host_runner
    if not trusted and host is not None and host.running(sid):
        raise ApiError(409, f"{sid} is running; stop it first", "running")
    # an installer may take minutes: on the threads of the installs, as they do
    await anyio.to_thread.run_sync(_auth(request).trust, sid, trusted, limiter=request.app.state.installs)
    await _publish_scenarios(request)
    return {"ok": True}


async def cancel_trust(request):
    await run_in_threadpool(_auth(request).trusting.cancel, await _scenario(request))
    return {"ok": True}


async def code(request):
    """The scenario's own code, as text."""
    sid = await _scenario(request)
    return await run_in_threadpool(_auth(request).code, sid, request.query_params.get("ref", "live"))


# -- authoring ---------------------------------------------------------------

async def propose(request):
    sid, body = await _scenario(request), await _body(request)
    patch = _patch(_field(body, "patch", dict))
    reason = _field(body, "reason", str)
    incident = _field(body, "incident", str, None)
    replaces = _field(body, "replaces", int, None)   # a waiting draft this one replaces: it is archived
    ref = await run_in_threadpool(_auth(request).propose, sid, patch, reason, PANEL, incident, replaces)
    await _publish_pending(request)
    return {"ref": ref}


async def verify(request):
    sid = await _scenario(request)
    result = await run_in_threadpool(_auth(request).verify, sid, await _draft(request, sid))
    await _publish_pending(request)
    return to_json(result)


async def go_live(request):
    sid, body = await _scenario(request), await _body(request)
    state = await run_in_threadpool(_auth(request).go_live, sid, _field(body, "ref", str))
    await _publish_live(request, sid)
    await _publish_pending(request)
    return to_json(state)


async def reject(request):
    sid, body = await _scenario(request), await _body(request)
    ref = await _draft(request, sid)
    note, marks = _field(body, "note", str), _marks(body)
    # the composer's own: what it sends with a handoff goes with a draft sent back too
    await _checked(_auth(request).reject, sid, ref, note, marks, context=_field(body, "context", dict, None),
                   prompt=_field(body, "prompt", str, None), pictures=_pictures(body))
    _publish_marks(request, sid, [m.template for m in marks])
    await _publish_pending(request)
    return {"ok": True}


async def restore(request):
    """Take a rejected or superseded draft back to pending (the undo of a reject or a go-live)."""
    sid = await _scenario(request)
    await run_in_threadpool(_auth(request).restore, sid, await _draft(request, sid))
    await _publish_pending(request)
    return {"ok": True}


async def delete_draft(request):
    """Delete an archived draft for good: its branch and trial results, then `git gc --auto`."""
    sid = await _scenario(request)
    await run_in_threadpool(_auth(request).delete_draft, sid, await _draft(request, sid))
    await _publish_pending(request)
    return {"ok": True}


async def pin(request):
    sid, body = await _scenario(request), await _body(request)
    await run_in_threadpool(_auth(request).pin, sid, _field(body, "version", int))
    await _publish_live(request, sid)
    return to_json(await run_in_threadpool(_auth(request).live_state, sid))


async def unpin(request):
    sid = await _scenario(request)
    await run_in_threadpool(_auth(request).unpin, sid)
    await _publish_live(request, sid)
    return to_json(await run_in_threadpool(_auth(request).live_state, sid))


async def mark(request):
    body = await _body(request)
    sid = await _scenario(request, _field(body, "scenario", str))
    one = _mark(body)
    kept = await _checked(_auth(request).mark, sid, one)
    _publish_marks(request, sid, [one.template])
    return to_json(kept)


async def handoff(request):
    body = await _body(request)
    context = _field(body, "context", dict, None)
    shot = _field(body, "screenshot", str, None)
    if shot is not None:
        try:
            shot = base64.b64decode(shot, validate=True)
        except (binascii.Error, ValueError):
            raise ApiError(400, "the screenshot is not valid base64") from None
    hid = await _checked(_auth(request).handoff, _field(body, "incident", str, None),
                         _field(body, "note", str), _marks(body), context,
                         _field(body, "prompt", str, None), _field(body, "scenario", str, None),
                         screenshot=shot, pictures=_pictures(body),
                         rewrites=_field(body, "rewrites", int, None))
    sent = await run_in_threadpool(_auth(request).item, hid)
    if given := _marks(body):   # kept under the handoff's scenario (an incident's, when it names one)
        _publish_marks(request, sent.scenario if sent else None, [m.template for m in given])
    return {"id": hid, **({"replaces": sent.replaces} if sent and sent.replaces is not None else {})}


async def keep_frames(request):
    """Run frames an unsent draft in the panel references: kept as long as their run, as a
    warning's frames are (ordinary frames are otherwise cleared as the run goes on). `refs` are
    frame refs; any other ref, or a frame already gone, is left out. Answers how many are kept."""
    refs = _field(await _body(request), "refs", list)
    if not all(isinstance(r, str) for r in refs):
        raise ApiError(400, "refs must be a list of frame refs")
    return {"kept": await run_in_threadpool(request.app.state.auth.ws.hold_frames, refs)}


# -- what is kept of the recorded frames (Settings > Advanced) -----------------------------------

async def frame_settings(request):
    """What is kept of the recorded frames, for the whole workspace (store/frame_settings.py)."""
    return (await run_in_threadpool(lambda: _auth(request).ws.frame_settings)).as_json()


async def set_frame_settings(request):
    """Change any of the frame settings; the others stay. A value out of range changes nothing
    (400, code `range`). The new settings reach a running run on its next frame, and the
    finished runs and the storage limit at once. Answers the settings, and `inbox_cleared`: how many
    inbox items the change cleared."""
    body = await _body(request)
    try:
        s = await run_in_threadpool(write_settings, _auth(request).ws, body)
    except ValueError as e:
        raise ApiError(400, _one_line(e), "range") from None
    except StoreBroken as e:   # nothing changed: the file is the author's to fix
        raise ApiError(500, _one_line(e)) from None
    cleared: list[int] = []
    try:   # inbox_keep_days: what was dealt with long enough ago goes now
        cleared = await run_in_threadpool(_auth(request).tidy_handoffs)
    except Exception:
        log.exception("could not tidy the inbox")
    host = request.app.state.host_runner
    if host is not None:
        await run_in_threadpool(host.sweep_frames)
    return {**s.as_json(), "inbox_cleared": len(cleared)}


async def frame_usage(request):
    """Bytes all recorded frames take (`protected`: of which pinned or held, never cleared), the
    disk's `free` and `total` bytes, and the frames saved a second lately (`rate`)."""
    return (await run_in_threadpool(_host(request).budget.usage)).as_json()


async def clear_frames(request):
    """Delete every ordinary frame of every run now; answers the bytes freed."""
    return {"freed": await run_in_threadpool(_host(request).clear_frames)}


def _pictures(body: dict) -> dict[int, bytes]:
    """Each mark's own picture: `pictures` is [{n, png}], png base64 (the store checks it is a
    PNG and its size). A malformed one refuses the whole handoff."""
    out: dict[int, bytes] = {}
    for p in _field(body, "pictures", list, []):
        if not isinstance(p, dict):
            raise ApiError(400, "each picture must be an object {n, png}")
        n, png = p.get("n"), p.get("png")
        if isinstance(n, bool) or not isinstance(n, int) or n < 1:
            raise ApiError(400, "a picture's n must be a mark number (1 or more)")
        if not isinstance(png, str):
            raise ApiError(400, f"the picture of mark {n} has no png")
        try:
            out[n] = base64.b64decode(png, validate=True)
        except (binascii.Error, ValueError):
            raise ApiError(400, f"the picture of mark {n} is not valid base64") from None
    return out


async def withdraw_handoff(request):
    """The author takes back a handoff the agent has not dealt with (the older panel's route)."""
    hid = request.path_params["id"]
    if await run_in_threadpool(_auth(request).item, hid) is None:
        raise ApiError(404, f"no handoff {hid}")
    await run_in_threadpool(_auth(request).withdraw_handoff, hid)
    await _publish_pending(request)
    return {"ok": True}


# -- the agent's inbox (docs/ui-data-contract.md) ------------------------------------------------

def _item_json(auth, h) -> dict:
    return item_json(h, h.state == "drafted" and auth.draft_kept(h.made_in or h.scenario, h.draft))


def _inbox_state(request) -> dict:
    """The panel's counts, and whether a mailbox listens."""
    waiting, unread = _auth(request).inbox_counts()
    return {"waiting": waiting, "unread": unread, "listening": request.app.state.listeners.listening}


async def inbox(request):
    """Every item kept: the waiting ones first, then newest first. Reads nothing."""
    auth = _auth(request)

    def build():
        items = auth.inbox(include_all=True)[::-1]   # newest first
        items = [h for h in items if h.waiting] + [h for h in items if not h.waiting]
        return {"items": [_item_json(auth, h) for h in items], **_inbox_state(request)}
    return await run_in_threadpool(build)


async def inbox_item(request):
    auth, iid = _auth(request), request.path_params["id"]
    h = await run_in_threadpool(auth.item, iid)
    if h is None:
        raise ApiError(404, f"no item {iid}")
    return await run_in_threadpool(_item_json, auth, h)


async def inbox_pic(request):
    png = await run_in_threadpool(_auth(request).handoff_pic, request.path_params["id"], request.path_params["n"])
    if png is None:
        raise ApiError(404, "no such picture")
    return Response(png, media_type="image/png", headers={"cache-control": "no-cache"})


def _on_item(name: str):
    async def act(request):
        await run_in_threadpool(getattr(_auth(request), name), request.path_params["id"])
        return {"ok": True}
    return act


def _wait_for_inbox(sub, seconds: float) -> None:
    """Block until the bus says the inbox changed, or `seconds` pass."""
    end = time.monotonic() + seconds
    while (left := end - time.monotonic()) > 0:
        it = sub.get(left)
        if it is not None and it.get("type") == "inbox":
            return


def _known(request) -> set[int] | None:
    """`known`: the waiting items the mailbox knows of, comma-separated ids; None when not given."""
    raw = request.query_params.get("known")
    if raw is None:
        return None
    if not re.fullmatch(r"(\d{1,15}(,\d{1,15})*)?", raw):
        raise ApiError(400, "known must be item ids separated by commas")
    return {int(x) for x in raw.split(",") if x}


async def inbox_wait(request):
    """The mailbox's long-poll. It answers at once, or once the inbox changes so that there is
    something to tell, or after `timeout` seconds (60 at most):
    `items`, the waiting items with an id above `after` and the ones waiting again (restored);
    `withdrawn`, of the waiting items the mailbox knows of (`known`, else those with an id up to
    `after` that wait when the request comes), each one withdrawn or replaced since
    (`replaced_by`); `open`, every waiting item now, for the next request's `known`."""
    after, timeout = _number(request, "after") or 0, _number(request, "timeout")
    timeout = WAIT_MAX_S if timeout is None else max(0, min(WAIT_MAX_S, timeout))
    known = _known(request)
    auth, bus, listeners = _auth(request), request.app.state.bus, request.app.state.listeners
    sub = bus.subscribe() if bus is not None else None   # before looking, so no change is missed
    listeners.enter()
    items, withdrawn, waiting = [], [], []

    async def hold():
        nonlocal items, withdrawn, waiting
        end = time.monotonic() + timeout
        before = known
        while True:
            every = await run_in_threadpool(auth.inbox, True)
            waiting = [h for h in every if h.waiting]
            if before is None:
                before = {h.id for h in waiting if h.id <= after}
            by_id = {h.id: h for h in every}
            items = [h for h in waiting if h.id > after or h.id not in before]
            withdrawn = [by_id[i] for i in sorted(before) if i in by_id and by_id[i].state == "withdrawn"]
            left = end - time.monotonic()
            if items or withdrawn or sub is None or left <= 0:
                return
            await anyio.to_thread.run_sync(_wait_for_inbox, sub, left, abandon_on_cancel=True)

    async def gone(scope):
        # a mailbox killed mid-wait: its wait ends now, not at its timeout (the panel stops
        # saying the agent listens a linger after)
        while (await request.receive())["type"] != "http.disconnect":
            pass
        scope.cancel()
    try:
        async with anyio.create_task_group() as tg:
            tg.start_soon(gone, tg.cancel_scope)
            await hold()
            tg.cancel_scope.cancel()
    finally:
        listeners.leave()
        if sub is not None:
            sub.close()
    return {"items": [{"id": h.id, "kind": h.kind, "subject": subject(h), "replaces": h.replaces} for h in items],
            "top": max([after] + [h.id for h in items]),
            "withdrawn": [{"id": h.id, "replaced_by": h.replaced_by} for h in withdrawn],
            "open": sorted(h.id for h in waiting)}


# -- runs --------------------------------------------------------------------

async def start_run(request):
    body = await _body(request)
    host = _host(request)
    sid = await _scenario(request, _field(body, "scenario", str))
    mode = body.get("mode")
    if not isinstance(mode, str) or not mode:  # no silent default: live mode sends input
        raise ApiError(400, MODE_REQUIRED)
    run = await run_in_threadpool(host.start, sid, _field(body, "target", str), mode)
    return {"run": run}


def _page_tabs(port: int) -> list[dict]:
    """The page tabs of the debug Chrome on `port` (127.0.0.1 only): [{id, title, url}]."""
    try:
        found = chrome.list_targets(port)
    except CdpError as e:
        raise ApiError(503, _one_line(e)) from None
    return [{"id": t.get("id", ""), "title": t.get("title", ""), "url": t.get("url", "")}
            for t in found if t.get("type") == "page"]


async def _tabs(port: int) -> list[dict]:
    return await run_in_threadpool(_page_tabs, port)


async def targets(request):
    """The debug Chrome's page tabs a run can target, on the port now in use."""
    return await _tabs(request.app.state.chrome.value)


def _port_state(request, port: int) -> dict:
    saved = request.app.state.auth.ws.chrome_port
    return {"port": port, "remembered": saved == port}


async def chrome_port(request):
    """The port the tab listing and new runs use, and whether this workspace remembers it."""
    return await run_in_threadpool(_port_state, request, request.app.state.chrome.value)


async def set_chrome_port(request):
    """Use another debug Chrome port. It is tried first: a port with no debug Chrome changes
    nothing and is not remembered. Answers the tabs found there."""
    value = (await _body(request)).get("port")
    try:
        port = check_port(value)
    except ValueError as e:
        raise ApiError(400, str(e)) from None
    found = await _tabs(port)
    try:
        await run_in_threadpool(request.app.state.auth.ws.save_chrome_port, port)
    except StoreBroken as e:   # nothing changed: the file is the author's to fix
        raise ApiError(500, _one_line(e)) from None
    request.app.state.chrome.set(port)
    return {**_port_state(request, port), "targets": found}


# -- opening the game's page in the debug Chrome -------------------------------------------------

async def launch_plan(request):
    """What a launch would open for this scenario: the page (null: a blank tab) and the page area
    in CSS px. `default` is what the version a run would use (the live one) declares, defaults
    filled in; the author's own choice on this computer goes before it."""
    sid = await _scenario(request)
    loaded = await run_in_threadpool(_auth(request).load_live, sid)
    return await run_in_threadpool(_launch_state, request, sid, resolve(loaded.scenario))


def _launch_state(request, sid: str, default) -> dict:
    plan = with_choice(default, _auth(request).ws.launch_choice(sid))
    return {"kind": plan.kind, "url": plan.url, "window": list(plan.window),
            "default": {"url": default.url, "window": list(default.window)}}


async def set_launch(request):
    """The page or the window this computer opens for the scenario (a mirror near the author, a
    smaller screen): kept in this workspace, never in the scenario. A part left out stays; null,
    or the default itself, goes back to the default."""
    sid, body = await _scenario(request), await _body(request)
    given = {k: body[k] for k in ("url", "window") if k in body}
    if wrong := choice_error(given):
        raise ApiError(400, "a page is an http or https address" if wrong == "url"
                       else "a window is two whole numbers: [width, height]", f"bad_{wrong}")
    loaded = await run_in_threadpool(_auth(request).load_live, sid)
    default = resolve(loaded.scenario)
    ws = _auth(request).ws
    kept = {**ws.launch_choice(sid), **given}
    same = {"url": default.url, "window": list(default.window)}
    try:
        await run_in_threadpool(ws.save_launch_choice, sid,
                                {k: v for k, v in kept.items() if v is not None and v != same[k]})
    except StoreBroken as e:   # nothing changed: the file is the author's to fix
        raise ApiError(500, _one_line(e)) from None
    return await run_in_threadpool(_launch_state, request, sid, default)


# -- the run settings this computer sets above the scenario's (scenario/run_settings.py) ---------

async def run_settings(request):
    """How long the next run waits (ms) for the person at the computer, for a new picture and on an
    unknown screen. `default` is the live version's own; this computer's goes before it."""
    sid = await _scenario(request)
    return await run_in_threadpool(_run_settings_state, request, sid)


def _run_settings_state(request, sid: str) -> dict:
    auth = _auth(request)
    default = own(auth.look(sid).scenario)
    return {**default, **usable(auth.ws.run_choice(sid)), "default": default}


async def set_run_settings(request):
    """Any of them, for this scenario on this computer; kept in this workspace, never in the scenario.
    One left out stays; null, or the default itself, goes back to the default."""
    sid, body = await _scenario(request), await _body(request)
    given = {k: body[k] for k in SETTINGS if k in body}

    def save() -> dict:
        auth = _auth(request)
        default = own(auth.look(sid).scenario)
        if wrong := bad_setting(given, default):
            s = SETTINGS[wrong]
            raise ApiError(400, f"{wrong} is a whole number of seconds from 1 to {s.high_s}, in ms"
                           + (", or 0 for never" if s.off else ""), "bad_run_setting")
        kept = {**usable(auth.ws.run_choice(sid)), **given}
        try:
            auth.ws.save_run_choice(sid, {k: v for k, v in kept.items() if v is not None and v != default[k]})
        except StoreBroken as e:   # nothing changed: the file is the author's to fix
            raise ApiError(500, _one_line(e)) from None
        return _run_settings_state(request, sid)
    return await run_in_threadpool(save)


# status of each way a launch fails; the code is what the panel words in its own language
_LAUNCH_FAILS = {launch.NO_CHROME: 503, launch.PORT_BUSY: 409, launch.PROFILE_OPEN: 409, launch.TIMEOUT: 504}


async def launch_chrome(request):
    """Open the scenario's page in the debug Chrome on `port`, starting Chrome when none is there,
    and answer the port it ended on (the profile may be open on another), the tabs and the tab it
    opened. The port is kept as PUT /api/chrome-port keeps it. Starts no run and sends no input."""
    body = await _body(request)
    sid = await _scenario(request, _field(body, "scenario", str))
    try:
        port = check_port(body.get("port"))
    except ValueError as e:
        raise ApiError(400, str(e), "bad_port") from None
    loaded = await run_in_threadpool(_auth(request).load_live, sid)
    plan = with_choice(resolve(loaded.scenario), _auth(request).ws.launch_choice(sid))

    def work() -> dict:
        opened = launch.open_chrome(plan.url, plan.window, port, request.app.state.auth.ws.chrome_profile)
        found = _page_tabs(opened.port)
        try:
            request.app.state.auth.ws.save_chrome_port(opened.port)
        except StoreBroken as e:   # nothing is kept: the file is the author's to fix
            raise ApiError(500, _one_line(e)) from None
        request.app.state.chrome.set(opened.port)
        return {**_port_state(request, opened.port), "targets": found, "tab": opened.tab}
    try:   # once for everyone asking for this launch: a second request gets this answer
        return await run_in_threadpool(request.app.state.launcher.run, (sid, port, plan), work)
    except Busy:
        raise ApiError(409, "another launch is running", "launching") from None
    except launch.LaunchError as e:
        raise ApiError(_LAUNCH_FAILS.get(e.code, 500), _one_line(e), e.code) from None
    except CdpError as e:
        raise ApiError(502, _one_line(e), "failed") from None


async def replay_run(request):
    body = await _body(request)
    host = _host(request)
    sid = await _scenario(request, _field(body, "scenario", str))
    run = await run_in_threadpool(host.replay, sid, Path(_field(body, "frames_dir", str)))
    return {"run": run}


def _control(action: str):
    async def control(request):
        host, run = _host(request), request.path_params["run"]
        if run not in {r["run"] for r in await run_in_threadpool(host.runs)}:
            raise ApiError(404, f"no run {run}")
        await run_in_threadpool(getattr(host, action), run)
        return {"ok": True}
    return control


def routes() -> list[Route]:
    post = ("POST",)
    return [
        _route("/api/health", health),
        _route("/api/restart", restart, post),
        _route("/api/status", status),
        _route("/api/scenarios", create_scenario, post),
        _route("/api/scenarios/install", install_scenario, post),
        _route("/api/scenarios/install/cancel", cancel_install, post),
        _route("/api/scenarios/reread", reread_scenarios, post),
        _route("/api/scenarios/open", open_scenarios, post),
        _route("/api/scenarios/{id}/delete", delete_scenario, post),
        _route("/api/scenarios/{id}/undelete", undelete_scenario, post),
        _route("/api/scenarios/{id}/trust", trust, ("PUT",)),
        _route("/api/scenarios/{id}/trust/cancel", cancel_trust, post),
        _route("/api/scenarios/{id}/code", code),
        _route("/api/scenarios/{id}", scenario),
        _route("/api/scenarios/{id}/versions", versions),
        _route("/api/scenarios/{id}/drafts", drafts),
        _route("/api/scenarios/{id}/drafts", propose, post),
        _route("/api/scenarios/{id}/drafts/{n:int}/verify", verify, post),
        _route("/api/scenarios/{id}/drafts/{n:int}/changes", draft_changes),
        _route("/api/scenarios/{id}/drafts/{n:int}/reject", reject, post),
        _route("/api/scenarios/{id}/drafts/{n:int}/restore", restore, post),
        _route("/api/scenarios/{id}/drafts/{n:int}/delete", delete_draft, post),
        _route("/api/scenarios/{id}/go-live", go_live, post),
        _route("/api/scenarios/{id}/pin", pin, post),
        _route("/api/scenarios/{id}/unpin", unpin, post),
        _route("/api/scenarios/{id}/state-frames", state_frames),
        _route("/api/scenarios/{id}/identify", identify_frame, post),
        _route("/api/scenarios/{id}/test", test_node, post),
        _route("/api/scenarios/{id}/cut", cut_template, post),
        _route("/api/scenarios/{id}/samples/{template:path}", marks),
        _route("/api/scenarios/{id}/marks", change_mark, ("PUT",)),
        _route("/api/scenarios/{id}/marks/delete", delete_mark, post),
        _route("/api/scenarios/{id}/marks/{template:path}", template_marks),
        _route("/api/runs/{run}/steps/{seq:int}", step),
        _route("/api/incidents/{id}", incident),
        _route("/api/ui/run", ui_run),
        _route("/api/ui/steps", ui_steps),
        _route("/api/ui/overview", ui_overview),
        _route("/api/ui/notable", ui_notable),
        _route("/api/pending", pending),
        _route("/api/handoffs", handoffs),
        _route("/api/handoffs", handoff, post),
        _route("/api/handoffs/{id:int}/withdraw", withdraw_handoff, post),
        _route("/api/inbox", inbox),
        _route("/api/inbox/wait", inbox_wait),
        _route("/api/inbox/{id:int}", inbox_item),
        _route("/api/inbox/{id:int}/pics/{n:int}", inbox_pic),
        _route("/api/inbox/{id:int}/withdraw", _on_item("withdraw_item"), post),
        _route("/api/inbox/{id:int}/unwithdraw", _on_item("unwithdraw_item"), post),
        _route("/api/inbox/{id:int}/undo", _on_item("undo_rewrite"), post),
        _route("/api/marks", mark, post),
        _route("/api/frames/keep", keep_frames, post),
        _route("/api/frames/usage", frame_usage),
        _route("/api/frames/clear", clear_frames, post),
        _route("/api/settings/frames", frame_settings),
        _route("/api/settings/frames", set_frame_settings, ("PUT",)),
        _route("/api/targets", targets),
        _route("/api/chrome-port", chrome_port),
        _route("/api/chrome-port", set_chrome_port, ("PUT",)),
        _route("/api/scenarios/{id}/launch", launch_plan),
        _route("/api/scenarios/{id}/launch", set_launch, ("PUT",)),
        _route("/api/scenarios/{id}/run-settings", run_settings),
        _route("/api/scenarios/{id}/run-settings", set_run_settings, ("PUT",)),
        _route("/api/launch", launch_chrome, post),
        _route("/api/runs", start_run, post),
        _route("/api/runs/replay", replay_run, post),
        _route("/api/runs/{run}/hold", _control("hold"), post),
        _route("/api/runs/{run}/resume", _control("resume"), post),
        _route("/api/runs/{run}/stop", _control("stop"), post),
    ]
