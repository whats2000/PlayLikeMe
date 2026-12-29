# Custom nodes, and trusting a scenario from someone else

Status: built, except copying a question in the released app. It now lives in
design.md: Importing, Three kinds of node, What the engine stores, Adding and
sharing scenarios from the panel, Finding your way in the panel (the trust bar,
the code reader and `</>`) and Handing over from the panel (`<install>` and
marks on code), and its API in ui-data-contract.md; design.md wins where the
two differ. Approved by the owner on the board (`plm2-trust` v4, 2026-12-28).
The first draft of this spec asked with a dialog of three buttons and could
observe without the code; both are gone.

It replaces "an installed scenario can only be observed until
the person allows it to act": until it is trusted it does not run at all, and
once it is trusted it runs in every mode. SECURITY.md stays as it is.

## The rule

The owner's one requirement: **the security boundary is ComfyUI's.** We answer
for the built-in nodes, the person for the custom nodes they chose to trust. A
custom node is ordinary Python with the person's own rights, and may install
packages. Nothing here adds another restriction on what one may do.

What many scenarios need is built in. A custom node is for the marginal case.

## Trust

A scenario from somewhere else is asked about once, for the whole scenario.

| Someone | What happens |
|---|---|
| Installs a scenario from the panel | Asked, with or without code of its own. The words differ |
| Clones one into the folder with git, or their agent does | Asked when the engine first sees it (git's own log says it was cloned, and from where). Its files are left as they are |
| Has a cloned one the engine already used before this version | Not asked |
| Trusted one before | Not asked |
| Makes one here, or copies a folder in | Not asked: a copied folder does not say where it is from |
| Gets an update that first brings code | Asked again, once updating is built |

Until it is trusted it does not run in any mode, none of its code runs, and no
package is installed. Its graph can be looked through, since that is drawn from
the scenario file alone, and its code can be read. Trusting installs its
packages first, and is saved only when that worked.

The agent never answers for the person: no MCP tool trusts a scenario, and the
authoring skill says so.

## Custom nodes

In the scenario: `nodes/`, named `local.<name>`.

- `nodes/__init__.py` imports the modules, whose classes use the same
  `@register` and the same protocol as the built-in nodes. A `core.` id in it
  is refused.
- Each version loads its own copy, from that version's export. Two scenarios,
  and two versions of one, may use the same node name: each sees its own.
- A scenario's load version counts the files in `nodes/`, so a change of code
  is a change of version. Without `nodes/` it is what it was.
- A node that cannot be loaded is reported with its file, line and error. That
  scenario does not run, and all others do.

**A scenario is loaded without its code unless the caller says the code may
run.** `load_scenario(path, id, code=None)`: with `None`, a `local.` node is
accepted unexamined when the scenario has a `nodes/` folder, and running it is
refused. Every place that runs nodes passes the permission from the scenario's
trust, so forgetting it fails closed. What only looks at a scenario (the graph,
comparing, a handoff's text) never passes it, trusted or not, so one whose
nodes do not load can still be read and compared.

## Packages

`nodes/requirements.txt`, if there is one, is installed with uv (pip where
there is no uv), and `nodes/install.py`, if there is one, is run after it.

They go in a folder of the scenario's own, not in the engine's environment, and
that folder is added at the end of the import path. So they go with the
scenario, `uv sync` does not take them away, and one scenario's packages cannot
break the engine or another's run (each run is a process of its own). They are
resolved against the versions the engine has, since those are the ones
imported: a clash is an error of the installer, not a crash in a run.
`install.py` runs with that folder as its working folder, and what it makes
there can be imported.

A package that will not install says why: not found, no connection, or
something else. What the installer printed goes to the panel with the error and
is not stored.

## What the engine stores

| What | Where | Parent | How it goes | Limit |
|---|---|---|---|---|
| The nodes' code | `scenarios/<s>/nodes/`, versioned with it | the scenario | With the scenario | none |
| The answer | the scenario's git config, `playlikeme.source` and `playlikeme.trusted` | the scenario | With the scenario | none |
| Packages | `scenarios/<s>/.plm/packages/<key>/`, the key from the two files' content and the Python version | the scenario | With the scenario. One no kept version uses any more goes when the exports are tidied (at start, and when a run starts); one a crash or a failed install left (`*.tmp-*`) at the next start | one for each content still in use |

`__pycache__/` is left out of versions like the other recorded folders.

## The API

| Route | Answer |
|---|---|
| `GET /api/status` | Each entry gains `code`: true when the live version has files in `nodes/`. `trusted` now also covers a cloned one |
| `PUT /api/scenarios/{id}/trust` `{"trusted": true}` | Answers once the packages are in. A second call while one is going waits for the same install. 409 `cancelled`; 502 `packages` with `why: {"kind": "not_found" \| "offline" \| "other", "package": str \| null}` and `output: [line]` (its last 200) |
| the same with `false` | As today, but 409 `running` while any run of it is on |
| `POST /api/scenarios/{id}/trust/cancel` | `{"ok": true}`; the trust call then answers `cancelled` |
| `GET /api/scenarios/{id}/code?ref=live\|v3\|draft/2` | `{"files": [{"path": "nodes/next_move.py", "text": str \| null}], "nodes": [{"node": "local.next_move", "file": "nodes/next_move.py", "from": 12, "to": 40}]}`. `text` is null for a file that is not text or is over 256 KB. Lines count from 1, both ends included. Found by parsing the text, never by importing it |

Starting, replaying, verifying and testing an untrusted scenario is refused
with 403 `untrusted`. Reading it is not.

A draft's changes gain the scope `code`: a file of `nodes/` that is new,
changed or removed, with its text before and after in `raw`.

## The panel

As the demo (`demo/plm2-trust`), in all five languages:

- **The bar** under the title bar, over the graph: what it is, the address,
  *See the code*, *Ask AI to look*, *Remove*, *Trust*. While it installs:
  *Cancel*. When that failed: why, *Debug*, *Remove*, *Try again*.
- **▶ is greyed until then**, with "Trust this scenario first". *Allow it to
  act* and *Back to observing* are gone from the start box.
- **`</>`** on the title of each state, any-time event and level 2 node with a
  node of the scenario's own; it stays after trusting. One node: a click opens
  its code. Several: a menu asks which.
- **The reader** over the graph: files as tabs, the node's lines selected, and
  *Ask AI* about the lines.
- **Debug** marks the failure and writes the reason; what the installer printed
  goes along in the handoff's `<install>` section.
- In the released app, with no agent, the same places copy a question.

## The template and tests of nodes

`src/playlikeme/store/node_template/`: a small complete node (it takes a list an
earlier node read, returns one item, and gives unknown when one was not read),
its test and a `requirements.txt` with one comment line. `playlikeme nodes new
<scenario> <name>` puts them in the scenario's folder and never overwrites. The
authoring skill has the agent start from the same files and send them with
`propose_change`. `playlikeme nodes test <scenario> [--draft N]` runs the
tests in `nodes/tests/`, with no game and no engine: ordinary `unittest` tests
that import the node and call it with `playlikeme.nodes.testing`.

The platform's own tests run the template, so it cannot fall behind the
protocol. Code that ran leaves a marker file in the test scenarios, so "did not
run" is checked and not assumed:

- **Before trust:** installing, cloning, listing, opening, reading the code,
  comparing, verifying, testing a node, starting, replaying, a restart and the
  CLI leave no marker, for `__init__.py`, a node file and `install.py`. The
  command line refuses an untrusted scenario as the engine does; it only reads
  the answer.
- **Trust:** it installs, then runs; cancelled or failed, it is not saved and
  leaves no folder.
- **Who is asked:** a cloned one is, one made here, copied in, or used before
  is not.
- **Use:** a node from the template goes through draft, verify, go-live, run
  and replay. Two scenarios with one node name keep their own. A run takes a
  new version's code at its safe point.
- **Failure:** a syntax error, an exception in a run and a missing package are
  reported, and other scenarios go on.
- **Packages:** a small local package is installed and used without a network.
  Deleting the scenario deletes them.

## Order of work

Loading custom nodes, trust, packages and the panel ship together: loading
never ships before the question, since scenarios can already be installed from
strangers. The light-puzzle solver in the core comes after, by itself.
