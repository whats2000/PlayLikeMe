<div align="center">

<img src="assets/icon/icon.svg" alt="PlayLikeMe logo" width="72" height="72" />

# PlayLikeMe

**Record yourself playing a game, and PlayLikeMe learns to play like you.**

Recording-to-draft authoring · node-based scenarios · confirmed detections only · red-lane incidents with evidence · debug with your own agent · shareable, compatibility-checked scenarios.

![Status](https://img.shields.io/badge/status-design%20stage-orange)
![Phase 1](https://img.shields.io/badge/phase%201-browser%20games%20(CDP)-4285F4?logo=googlechrome&logoColor=white)
![Python](https://img.shields.io/badge/python-uv%20recommended-3776AB?logo=python&logoColor=white)
![MCP](https://img.shields.io/badge/agent-MCP-8A2BE2)
![UI](https://img.shields.io/badge/UI-EN%20%C2%B7%20%E7%B9%81%E4%B8%AD%20%C2%B7%20%E7%AE%80%E4%B8%AD%20%C2%B7%20%E6%97%A5%E6%9C%AC%E8%AA%9E-informational)
![License](https://img.shields.io/badge/license-GPL--3.0--or--later-blue)

**English** · [日本語](README.ja.md) · [繁體中文](README.zh-TW.md) · [简体中文](README.zh-CN.md)

</div>

---

PlayLikeMe is built **trust-first**. It makes game automation that takes complex decisions without scenario-specific code, and it never acts on a guess: every action rests on a confirmed detection, every stop has a reason a person can read, and every game update is fixed by re-cutting templates rather than changing code. AI is the means, not the point.

> [!NOTE]
> **Design stage.** There is no code or release yet. This README describes what is being built; see the milestones in [docs/vision.md](docs/vision.md).

## ✨ What it does

🎬 Recording to draft · 🧩 Node-based scenarios · 🎯 Confirmed detections · 🟥 Red lane + evidence · 🤖 Your own agent · 🧪 Thresholds from samples · 🔀 Many scenarios, priorities · 📦 Share safely · 🕰️ Version history · 🌍 Four languages

<details>
<summary><b>What each one means →</b></summary>

<br>

- **🎬 Recording to draft.** Record one run; the agent drafts the scenario (screens, steps, and its guesses about your decisions) so you start from a draft, not from nothing.
- **🧩 Node-based scenarios.** A scenario is a graph of game states; each state is made of nodes (read a value, scan a list, pick the best, commit an action) that you combine and configure instead of writing code.
- **🎯 Confirmed detections only.** Every action rests on a positive detection with a margin over its look-alikes. "Not found" is unknown, never false.
- **🟥 Red lane + evidence.** A scenario that meets a screen it does not know pauses safely, turns red in the panel with a one-sentence reason, and writes an incident bundle.
- **🤖 Your own agent.** Authors work in VS Code with the panel in the built-in browser and their own coding agent beside it, connected over MCP. **Debug with agent** hands it the incident.
- **🧪 Thresholds from samples.** The agent sets thresholds from matching and non-matching samples and reports the margin, so nobody tunes a number by hand.
- **🔀 Many scenarios, priorities.** Several scenarios can share a game window; a time-limited event pauses the ones below it, and they resume by re-checking the screen.
- **📦 Share safely.** Scenarios export as data-only packages. Importing checks compatibility and runs observe-only first, so nothing is clicked until you agree.
- **🕰️ Version history.** Every change records who made it, why, and how runs went afterwards; roll back any time.
- **🌍 Four languages.** The app UI speaks English, Traditional Chinese, Simplified Chinese and Japanese.

</details>

---

## 👥 Who it is for

| | What you do | What you need |
| :--- | :--- | :--- |
| 🎮 **Players** | Download the app, import a scenario, preview its graph, run it | The app only |
| ✍️ **Scenario authors** | Record, build and share scenarios with your own coding agent beside the panel | A clone of this repo; [uv](https://docs.astral.sh/uv/) recommended |
| 🛠️ **Platform developers** | Build PlayLikeMe itself and contribute nodes | A clone of this repo; uv recommended, pip supported |

---

## 🚀 Quick start (planned)

### 🎮 Play a shared scenario

1. Download the latest release of the PlayLikeMe app.
2. Drag a scenario file into it; the requirements check runs.
3. Preview the graph: every step in plain words, which actions are irreversible, the parameters to fill in.
4. Run. The first run goes through observe-only and safe mode, one click each.

### ✍️ Author a scenario

```bash
git clone https://github.com/whats2000/PlayLikeMe.git
cd PlayLikeMe
uv sync                      # or: pip install -e .
uv run playlikeme author     # starts the daemon, prepares your authoring workspace, prints the panel URL
```

Open the authoring workspace in VS Code, open the panel URL in VS Code's built-in browser, and dock your coding agent's chat beside it.

### 🛠️ Develop the platform

```bash
uv sync
uv run pytest
```

Read [CLAUDE.md](CLAUDE.md) first: nodes follow one protocol, scenarios and packages are compatibility contracts, and examples stay generic.

---

## 🗺️ Architecture (one screen)

```
 recording ──► agent (MCP) ──► draft scenario ──► author confirms in the panel
                                      │
                                      ▼
  ┌──────────────────────── daemon ─────────────────────────┐
  │  scheduler ─► runner ─► state graph ─► nodes ─► backend │──► game (CDP)
  │      │            │                                      │
  │      └── live status / incidents ──► panel  ◄──► agent   │
  └──────────────────────────────────────────────────────────┘
```

- **Backend**: how the game is seen and touched (CDP for browser games; native windows later).
- **Nodes**: conditions, readers and actions behind one protocol; built-in and contributed nodes are equal.
- **Runner + scheduler**: a deterministic state machine per scenario; priorities and preemption across scenarios.
- **Panel + MCP**: the author and the agent see the same state and the same evidence.

---

## 📍 Status

| Milestone | Delivers | State |
| :--- | :--- | :---: |
| **1. Trustworthy engine** | Node protocol, core and pattern nodes, CDP backend, runner, incidents, author panel, MCP | 🟡 next |
| **2. Recording-assisted authoring** | Recorder, states from frames, the agent's draft and hypotheses | ⚪ |
| **3. Many scenarios** | Priorities, preemption and resume | ⚪ |
| **4. Players** | Desktop app, player mode, sharing with import checks | ⚪ |
| **Later** | Live correction, native windows, Android emulator, gallery, visual node editor | ⚪ |

---

## 🚫 What it will not do

PlayLikeMe only automates what a person could do by looking at the screen and using a mouse and keyboard. It does **not** bypass anti-cheat, read or write game memory, inject code, automate player-versus-player play, or automate real-money trading. Automating a game can break its terms of service; that decision stays with you.

---

## 📖 Documentation

- **[Vision](docs/vision.md)**: goal, non-goals, success criteria, milestones.
- **[Design](docs/design.md)**: how it works, from nodes to scheduling to sharing.
- **[Lessons](docs/lessons.md)**: the failures that shaped the design.
- **[CLAUDE.md](CLAUDE.md)**: working rules for platform development.

---

## 🙏 Acknowledgements

- **[Klick'r (Smart AutoClicker)](https://github.com/Nain57/Smart-AutoClicker)**: the scenario model (events, screen and trigger conditions, actions, counters) and parts of the engine are adapted from it, and the app icon's flat style follows it. See [NOTICE.md](NOTICE.md).
- **[ComfyUI](https://github.com/comfyanonymous/ComfyUI)**: the inspiration for typed node wiring and a node ecosystem, and a lesson in why shared packages must carry no code.

---

## 📚 Citation

If you use PlayLikeMe or build on it, please cite it:

```bibtex
@software{playlikeme,
  author = {whats2000},
  title  = {{PlayLikeMe: Trustworthy, Node-Based Game Automation Authored from Recordings with an Agent}},
  year   = {2026},
  url    = {https://github.com/whats2000/PlayLikeMe}
}
```

---

## 📄 License

[GPL-3.0-or-later](LICENSE) — © 2026 whats2000. Parts adapted from Klick'r are © Kevin Buzeau, also GPL-3.0-or-later; see [NOTICE.md](NOTICE.md).
