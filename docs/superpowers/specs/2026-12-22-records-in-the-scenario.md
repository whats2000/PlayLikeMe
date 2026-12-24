# Runs and incidents live in their scenario's folder

Status: built (branch feat/records-in-scenario). It now lives in design.md: Author setup, and
Version history > Where scenarios live; this file keeps the reasons and the checks. Since
2026-12-24 a record's folder no longer carries the scenario's name (`runs/NNNN/`), which this
file still shows.

Contradicts design.md, Version history > Where scenarios live (line 1287: "The token,
runs and drafts' results stay in the workspace"): runs, incidents and draft results
move into the scenario's folder; the token stays in the workspace, which in a clone
becomes `<clone>/workspace/`. Agrees with design.md's "The clone is the only
workspace" (Author setup) and with the first spec's Store section.

## Who it is for

The author and the coding agent working in the clone. An agent usually cannot
read outside the clone, and an author debugging a scenario looks in that
scenario's folder. What a scenario recorded belongs there, beside the rules it
recorded.

## What goes wrong today

- The first spec (`2026-12-07-author-panel-mcp.md`, Store) names each scenario
  folder a git repository holding `incidents/<id>/`, `samples/<template>/` and
  `runs/<run>/`. The code put runs and incidents in a separate workspace folder
  instead: `--workspace DIR`, or without it `%APPDATA%\PlayLikeMe` (on other
  systems the user data folder), outside the clone. An agent confined to the clone
  cannot open a run's frames or an incident there, and design.md's "the clone is
  the only workspace" does not hold.
- What is not about any one scenario (the session token, the handoff queue,
  `workspace.json`) has no place in the clone either.

## 1. The layout

In a clone:

```
<clone>/
  workspace/                     the clone's own state, in the repo's .gitignore
    token
    workspace.json               settings: runs_keep, frames_*, chrome_port, launch, ...
    queue/handoffs.jsonl
    daemon.json, daemon.log, replay/
  scenarios/                     already ignored by the PlayLikeMe repo
    plm-coins/                   the scenario's own git repository
      scenario.yaml, templates/, README.md, ...   versioned, as today
      runs/plm-coins-0007/       ignored: run.db, frames/
      incidents/plm-coins-000123-unknown_state/   ignored
      .plm/                      ignored: what this computer keeps for the scenario
        cache/                   today's workspace cache/<scenario>/
        state.json               today's workspace state/<scenario>.json
        drafts/                  today's workspace drafts/<scenario>/ (draft trial results)
```

- `serve` run from a clone uses `<clone>/workspace/` when `--workspace` is not
  given. Outside a clone (the released app) the workspace stays in the user data
  folder, and its `scenarios/` folder holds the scenarios as today; their runs and
  incidents go in their folders there too.
- `--workspace` and `--scenarios` keep working and name the two folders apart.
- Run and incident ids do not change (`<scenario>-NNNN`,
  `<scenario>-<seq>-<kind>`). A frame reference (`<run>/<frame id>`) keeps
  working: the run id says which scenario folder it is in.
- `runs_keep` counts per scenario as today. The storage limit of
  `2026-12-22-probe-and-frame-retention.md` counts the frames of every scenario
  folder the engine serves.
- Deleting a scenario folder deletes its runs and incidents with it.

## 2. What a scenario's git ignores

A new scenario gets a `.gitignore` from `src/playlikeme/store/scenario_template/`,
with the README and `.gitattributes` it gets today:

```
# what this computer recorded or keeps while running the scenario: never a version
runs/
incidents/
.plm/
# left behind by editors, systems and interrupted writes
*.tmp
__pycache__/
.DS_Store
Thumbs.db
desktop.ini
```

- A scenario made before this, or cloned from a host, may have no `.gitignore`,
  and the engine never adds a commit to make one. Before it writes a run, an
  incident or `.plm/` into a scenario folder, the engine adds the same three
  folder lines to that repository's `.git/info/exclude` (local to this computer,
  never pushed) if they are not there. So nothing recorded can be committed, in
  any scenario, whatever its history.
- The author can still commit a `.gitignore` of their own; the engine never edits it.
- `samples/` is not ignored: labelled samples back a threshold, and the spec
  places them in the scenario. Where they live today is not changed by this
  spec (see Open questions).

## 3. Moving what is there

Once, when `serve` starts on a workspace laid out the old way:

- Each `runs/<id>/` whose id is exactly `<scenario>-<digits>` for a scenario in
  the scenarios folder moves to that scenario's `runs/`; each
  `incidents/<id>/` that is exactly `<scenario>-<digits>-<kind>`, to its
  `incidents/`; `cache/<s>/`, `state/<s>.json`, `drafts/<s>/` to `<s>/.plm/`.
  Exact matching decides the scenario, so `plm-space` and `plm-space-ship` never
  take each other's runs.
- A move within one disk is a rename. Across disks it copies, checks the size, then
  deletes the original. A folder that fails to move stays where it was and is named
  in the log; nothing is deleted that was not copied.
- A run or incident whose scenario is gone stays in the old folder, still readable;
  the log names it.
- Run from a clone with no `--workspace`, the engine uses `<clone>/workspace/`. If
  the user data folder holds runs or incidents from before, it says once where
  they are; it does not move them (they may belong to another clone).
- The token is new in the new workspace; `serve` writes the agents' MCP configs on
  start, so they follow.
- `workspace.json` gains nothing for this: the layout is found from the folders.

## 4. What changes for readers

- Every place that turns a run or incident id into a path goes through the
  workspace (`run_dir(id)`, `incident_dir(id)`), which finds the scenario folder.
  Nothing else builds these paths.
- `docs/ui-data-contract.md`, the MCP tools and the handoff queue carry ids, not
  paths: they do not change. Where a tool returns a path, it is the new one.
- README (five languages), design.md (Where scenarios live; the workspace) and
  the authoring skill say where runs and incidents are.

## Not in this spec

- Where samples live, and whether they are versioned.
- The released app's workspace location (`%APPDATA%` versus a local folder).

## How it is checked

- A new scenario's repository has the `.gitignore` above; `git status` in it
  stays clean after a run, an incident and a draft trial.
- A scenario without a `.gitignore`: after a run, `.git/info/exclude` has the three
  lines and `git status` is clean; its history has no new commit.
- Moving: a workspace laid out the old way with runs and incidents of two
  scenarios whose names share a prefix, and one of a scenario that is gone, starts
  with each in the right place and the orphan untouched; a second start moves
  nothing.
- The panel replays an old run after the move, its frames and incidents included;
  a handoff made before the move still opens its frames.
- e2e on the fixture daemon and the live check on a copy of a real workspace.

## Open questions

1. Samples: today in the workspace (`samples/<scenario>/`); the first spec puts
   them in the scenario. Move them in, versioned, with the first push showing every
   image as templates do?
