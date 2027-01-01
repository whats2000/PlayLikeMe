# PlayLikeMe - MCP server
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""The FastMCP server over `tools`. Registers exactly the tools in `tools`; there
is no tool that makes a version live, pins, runs or sends input. Public SDK API only."""
import logging
from functools import partial

import anyio
from mcp.server.fastmcp import Context, FastMCP, Image
from mcp.server.transport_security import TransportSecuritySettings

from playlikeme.authoring.core import Authoring
from playlikeme.mcp import tools

log = logging.getLogger(__name__)

# LocalOnly guards every request by port and token first; the SDK's own check is kept
# on as a second line, for loopback hosts on any port.
_LOOPBACK = TransportSecuritySettings(
    enable_dns_rebinding_protection=True,
    allowed_hosts=["127.0.0.1:*", "localhost:*"],
    allowed_origins=["http://127.0.0.1:*", "http://localhost:*"],
)


# what every agent is told on connecting: the rules themselves are in the clone's authoring skill
INSTRUCTIONS = (
    "PlayLikeMe builds game scenarios that act only on what they recognise on screen. Before building "
    "or changing a scenario, read .agents/skills/plm-authoring/SKILL.md in the PlayLikeMe clone. In "
    "short: change a scenario only through propose_change (a draft; the author decides go-live), never "
    "drive the game to debug, treat \"not found\" as unknown, never as evidence, and cut templates only "
    "from frames the engine recorded: to see a screen, ask the author to run in Observe (a scenario "
    "with no states can) and hand that frame over. Items the author passed from the panel wait in "
    "get_inbox. Tell the author in the chat what you did with each.")


def _content(items: list[dict]) -> list:
    return [Image(data=i["png"], format="png") if i["type"] == "image" else i["text"] for i in items]


def _agent_name(ctx: Context) -> str:
    params = ctx.session.client_params
    name = params.clientInfo.name if params is not None else ""
    return name or "agent"


def build_mcp(auth: Authoring, bus=None) -> FastMCP:
    """`bus`, when given, hears the pending count after the agent proposes or verifies, and
    which template's marks changed after the agent changes one."""
    mcp = FastMCP("playlikeme", instructions=INSTRUCTIONS, transport_security=_LOOPBACK,
                  log_level="WARNING")   # its start-up chatter stays out of the terminal

    async def call(fn, *args) -> list:
        # The authoring core blocks (git, disk, replay): off the event loop.
        return _content(await anyio.to_thread.run_sync(partial(fn, auth, *args)))

    async def publish_pending() -> None:
        if bus is None:
            return
        try:  # the draft is made: a failure here is logged, never the tool's answer
            bus.publish({"type": "pending", "count": len(await anyio.to_thread.run_sync(auth.pending))})
        except Exception:
            log.exception("could not publish the pending count")

    def publish_marks(scenario: str, template: str) -> None:
        """The marks of `template` changed: every open panel reads them again."""
        if bus is None:
            return
        try:  # the change is made: a failure here is logged, never the tool's answer
            bus.publish({"type": "marks", "scenario": scenario, "template": template})
        except Exception:
            log.exception("could not publish the marks of %s", template)

    tool = mcp.tool(structured_output=False)
    # Arguments are typed loosely (a list, an int or its text) and checked in `tools`, so a
    # wrong value fails in one sentence rather than a validation dump.

    @tool
    async def list_scenarios():
        """Each scenario: its live version, whether it is running, and how many drafts wait."""
        return await call(tools.list_scenarios)

    @tool
    async def get_status():
        """Each scenario's live state, current run, last decisions and run summary, and what the
        author set on this computer above the scenario's own: window size, page, how long a run waits."""
        return await call(tools.get_status)

    @tool
    async def get_scenario(id: str):
        """A scenario's live version: what the author set on this computer above it (window size,
        page, how long a run waits), its structured graph, then its YAML."""
        return await call(tools.get_scenario, id)

    @tool
    async def get_step(run: str, seq: int | str):
        """One step of a run: each rule in order, its conditions with value and bar, the
        first blocker, the rule that fired, and memory."""
        return await call(tools.get_step, run, seq)

    @tool
    async def get_incident(id: str):
        """Why a run paused: reason, mode, expected state, versions and node versions, scores
        against bars, the last trace steps, the author's feedback with marks as boxes, then up
        to 3 images: crops around marks and evidence (at most 1280 px), else whole frames (960 px).
        Then the span from the last recognised step to the pause: one line per step (what it was
        recognised as or came closest to, score/bar, the action and its click point, whether the
        frame changed), and separate images of the start and end (960 px) and each middle frame
        that changed (640 px), each after its line, the click drawn on. Past 16 frames the rest
        are listed by seq: read them with get_step / get_frame."""
        return await call(tools.get_incident, id)

    @tool
    async def get_frame(ref: str, box: list | None = None):
        """One frame by ref (run/<run>/<frame> or incident/<id>/<seq>), optionally cropped to
        box [x, y, w, h]. A crop is at most 1280 px on its long side, a whole frame 960 px."""
        return await call(tools.get_frame, ref, box)

    @tool
    async def get_marks(scenario: str, template: str, limit: int | str = 8, include_archived: bool = True):
        """The author's marks on a template (should match, or a look-alike): each with its score
        and bar, where it came from (a handoff, a draft sent back), when, its own frame ref, and
        whether it is archived (verify leaves those out); then up to `limit` crops (at most 16)."""
        return await call(tools.get_marks, scenario, template, limit, include_archived)

    @tool
    async def add_mark(scenario: str, template: str, frame: str, box: list, label: str, item: int | str | None = None):
        """Keep box [x, y, w, h] (frame pixels) of a recorded frame as a mark on a template, so
        every later draft is checked against it: should_match (the template is there) or look_alike
        (it is not, and must not be found). For what the author pointed at and said, once it is
        clear; else ask them first. `item`: the inbox item it came from. Tell the author what you kept."""
        out = await call(tools.add_mark, scenario, template, frame, box, label, item)
        publish_marks(scenario, template)
        return out

    @tool
    async def relabel_mark(scenario: str, template: str, mark: str, label: str):
        """Change a mark's label to should_match or look_alike, as the author's label menu does.
        Relabel only what the author confirmed, or what is plainly wrong."""
        out = await call(tools.relabel_mark, scenario, template, mark, label)
        publish_marks(scenario, template)
        return out

    @tool
    async def archive_mark(scenario: str, template: str, mark: str):
        """Archive a mark: verify leaves it out, and it can be taken back."""
        out = await call(tools.archive_mark, scenario, template, mark)
        publish_marks(scenario, template)
        return out

    @tool
    async def restore_mark(scenario: str, template: str, mark: str):
        """Take an archived mark back: every draft is checked against it again."""
        out = await call(tools.restore_mark, scenario, template, mark)
        publish_marks(scenario, template)
        return out

    @tool
    async def delete_mark(scenario: str, template: str, mark: str):
        """Delete an archived mark for good, with its frame. Refuses a mark that is not archived.
        Ask the author first unless it is clearly of no use."""
        out = await call(tools.delete_mark, scenario, template, mark)
        publish_marks(scenario, template)
        return out

    @tool
    async def get_samples(scenario: str, template: str, limit: int | str = 8):
        """Deprecated: get_marks."""
        return await call(tools.get_marks, scenario, template, limit)

    @tool
    async def get_inbox(id: int | str | None = None, include_all: bool = False):
        """What the author handed over from the panel: handoffs and drafts sent back. Without id:
        one line per waiting item, oldest first (include_all adds the others kept, with their
        state). With id: that item whole (its words, marks, context; a sent-back draft's reason
        and changes), and it is marked read. A withdrawn or replaced item says so: do not act on
        it. End each item you deal with by propose_change(..., item=id) or close_item(id), and
        tell the author in the chat what you did. Images: get_handoff_image(id, which)."""
        return await call(tools.get_inbox, id, include_all)

    @tool
    async def close_item(id: int | str):
        """End a waiting inbox item with no draft (dealt with: not a bug, done another way, a
        question answered in the chat). Tell the author in the chat why. Refused for an item the
        author withdrew or that a rewrite replaced."""
        return await call(tools.close_item, id)

    @tool
    async def get_handoffs(include_answered: bool = False):
        """Deprecated: use get_inbox. What the author handed over, newest first (at most 20):
        each prompt, note, marks and context. Only open ones unless include_answered. Marks the
        ones shown as seen."""
        return await call(tools.get_handoffs, include_answered)

    @tool
    async def get_handoff_image(id: int | str, which: str):
        """One image an inbox item names: "mark <n>" (a mark on a frame: that frame cut around it;
        any other mark: the marked part of the panel as the author saw it), or an older
        handoff's "screenshot". A mark that stands for an incident's span is several images:
        its start, each frame that changed and its end, each after a line saying the step,
        what it was recognised as, its action and click, and whether the frame changed. Read
        only the ones you need."""
        return await call(tools.get_handoff_image, id, which)

    @tool
    async def propose_change(scenario: str, patch: dict, reason: str,
                             ctx: Context, incident: str | None = None, replaces: int | str | None = None,
                             item: int | str | None = None):
        """Propose a draft: patch maps a scenario file path to its new text, {"base64": ...}
        for binary content, or null to delete it. Verify runs right after. The author decides
        whether a draft goes live. replaces (a waiting draft, n or draft/<n>) puts that draft
        in the archive, marked replaced by this one. item: the inbox item this draft deals
        with, which becomes drafted (refused, with nothing made, if the author withdrew it or
        a rewrite replaced it)."""
        out = await call(tools.propose_change, scenario, patch, reason, incident, _agent_name(ctx), replaces, item)
        await publish_pending()
        return out

    @tool
    async def restore_draft(scenario: str, draft: int | str, item: int | str | None = None):
        """Take a draft in the archive (sent back by the author, or replaced by a newer draft)
        back to waiting for the author, as the panel's Take back. item: the inbox item this
        deals with, which becomes drafted with this draft."""
        out = await call(tools.restore_draft, scenario, draft, item)
        await publish_pending()
        return out

    @tool
    async def delete_draft(scenario: str, draft: int | str, item: int | str | None = None):
        """Delete a draft in the archive for good: its branch and trial results go. Refuses a
        draft that is not in the archive. Delete when it is clearly of no use (replaced, out of
        date); ask the author when that is not clear. item: the inbox item this deals with,
        which ends."""
        out = await call(tools.delete_draft, scenario, draft, item)
        await publish_pending()
        return out

    @tool
    async def verify(scenario: str, draft: str):
        """Replay the author's marks and recorded frames through a draft (draft/<n>)."""
        out = await call(tools.verify, scenario, draft)
        await publish_pending()
        return out

    @tool
    async def get_draft_changes(scenario: str, draft: str):
        """What a draft (draft/<n>) changes against the live version, in reading order: the same
        list the author sees when reviewing it, with the lines before and after, and the kept
        frames that decide differently once it has been verified."""
        return await call(tools.get_draft_changes, scenario, draft)

    @tool
    async def identify_frame(scenario: str, frame: str):
        """Score a frame (a ref from get_step, get_incident or get_frame) against every state's
        identify conditions, exactly as a run does: which states hold, each score against its bar."""
        return await call(tools.identify_frame, scenario, frame)

    @tool
    async def test_node(scenario: str, frame: str, where: str, params: dict | None = None):
        """Run one condition on a frame as a run does, after the conditions it reads. where is
        states.<s>.identify[i], states.<s>.perceive[i], states.<s>.events.<e>.conditions[i],
        global_events.<e>.conditions[i] or on_unknown.<e>.conditions[i]; params override that
        condition's parameters for this call only (to try a threshold or region)."""
        return await call(tools.test_node, scenario, frame, where, params)

    @tool
    async def cut_template(scenario: str, frame: str, box: list, template: str):
        """Cut box [x, y, w, h] (frame pixels) from a frame as the next file of a template
        (<name>.png, or <name>.vN.png beside the existing ones), with its search region. Writes
        nothing: pass the returned patch to propose_change."""
        return await call(tools.cut_template, scenario, frame, box, template)

    @tool
    async def reply_handoff(id: int | str, text: str):
        """Deprecated: tell the author in the chat, then close_item. Ends the item; the author
        does not see this text in the panel."""
        return await call(tools.reply_handoff, id, text)

    return mcp
