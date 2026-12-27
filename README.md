<div align="center">

<img src="assets/icon/icon.svg" alt="PlayLikeMe logo" width="72" height="72" />

# PlayLikeMe

**Record yourself playing a game, and PlayLikeMe learns to play like you.**

![Status](https://img.shields.io/badge/status-in%20development-orange)
![Phase 1](https://img.shields.io/badge/phase%201-browser%20games%20(CDP)-4285F4?logo=googlechrome&logoColor=white)
![Python](https://img.shields.io/badge/python-uv-3776AB?logo=python&logoColor=white)
![MCP](https://img.shields.io/badge/agent-MCP-8A2BE2)
![UI](https://img.shields.io/badge/UI-EN%20%C2%B7%20%E7%B9%81%E4%B8%AD%20%C2%B7%20%E7%AE%80%E4%B8%AD%20%C2%B7%20%E6%97%A5%E6%9C%AC%E8%AA%9E%20%C2%B7%20%ED%95%9C%EA%B5%AD%EC%96%B4-informational)
![License](https://img.shields.io/badge/license-GPL--3.0--or--later-blue)

**English** · [日本語](README.ja.md) · [繁體中文](README.zh-TW.md) · [简体中文](README.zh-CN.md) · [한국어](README.ko.md)

</div>

---

PlayLikeMe is a tool for automating games through the screen. You record a run, an agent turns it into a scenario, and you check and adjust it in a panel. Scenarios are built from nodes rather than custom code, and a scenario only acts on what it has clearly recognised on screen. When it sees something it doesn't know, it stops and tells you why.

<div align="center">

<img src="assets/demo/panel.gif" alt="The panel going through a recorded run: the state graph, the rules inside a state, and an unknown screen handed to the agent" width="960" />

<sub>A recorded run in the panel, step by step: which state the game was in, what decided each action, and the unknown screen it stopped on, ready to hand to your agent.</sub>

</div>

> [!NOTE]
> PlayLikeMe is in development and has no release yet. This page also describes features that are still planned. See [docs/vision.md](docs/vision.md) for the milestones.

## ✨ Features

- **Start from a recording.** The agent drafts the screens, the steps and its guesses about your choices. You confirm or correct them.
- **Adjust by hand.** The agent builds the scenario; you fine-tune it in place: redraw a box on the game, change a value, turn a rule on or off, and test a single node before you save. Planned for milestone 1.
- **Nodes instead of code.** A scenario is a graph of game states. Each state uses nodes such as reading a number, scanning a list or picking the best option, and you set their parameters.
- **Acts only on clear matches.** Every click is based on a confident detection. If something isn't found, the scenario treats it as unknown and does not guess.
- **Stops with a reason.** An unknown screen pauses the scenario, marks it red in the panel and saves the frames. From there you can hand the case to your agent to debug.
- **Thresholds from samples.** The agent works out match thresholds from good and bad samples, so you don't tune numbers by hand.
- **Several scenarios at once.** Scenarios can share a game window with priorities, so a time-limited event runs first and the others resume afterwards.
- **Share scenarios.** Exported scenarios contain data only. On import they are checked against your setup and run in observe-only mode first.
- **Version history.** Each change records who made it and why, and you can roll back.
- **Five UI languages.** English, Traditional Chinese, Simplified Chinese, Japanese and Korean.

---

## 👥 Who it's for

| | What you do | What you need |
| :--- | :--- | :--- |
| 🎮 **Players** | Import a scenario, look over its graph, run it | The app |
| ✍️ **Scenario authors** | Record, build and share scenarios, working with your own coding agent | A clone of this repo, [git](https://git-scm.com/) 2.40+, [uv](https://docs.astral.sh/uv/), [Node.js](https://nodejs.org/) 20.19+ or 22.12+, [pnpm](https://pnpm.io/) 9+, Chrome |
| 🛠️ **Platform developers** | Work on PlayLikeMe and contribute nodes | The same, with Node.js 22.22+ or 24.15+ to run the panel's tests |

---

## 🚀 Quick start (planned)

### 🎮 Run a shared scenario

1. Download the latest PlayLikeMe release.
2. Drag the scenario file into the app.
3. Look over the graph, the irreversible actions and the parameters.
4. Run it. The first run goes through observe-only and safe mode.

> [!WARNING]
> Don't resize the game window or zoom the page while a scenario runs: it can't recognise the game any more and stops. If that happens, put the window back to its earlier size, reset the zoom with Ctrl+0, then continue.

### ✍️ Build a scenario

```bash
git clone https://github.com/whats2000/PlayLikeMe.git
cd PlayLikeMe
uv sync
pnpm -C panel install
pnpm -C panel build
uv run playlikeme serve
```

The last command starts the engine and prints the panel URL. Ctrl+C stops it.

1. Open the clone in VS Code, open the URL in VS Code's built-in browser, and keep your coding agent's chat next to it.
2. Approve the `playlikeme` server when the agent asks, the first time. It is set up already for Claude Code, VS Code, Codex, Gemini CLI and Cursor.
3. What you hand to the agent in the panel waits in its inbox. Type `/plm-inbox` in the agent's chat to have it dealt with now, or `/plm-inbox watch` to have it picked up as you send.

> [!IMPORTANT]
> - Your scenarios and their runs are in the clone's `scenarios/` folder. If you delete the clone, they go with it.
> - Don't share the `workspace/` folder: the Chrome profile in it is signed in to your games.

### 🛠️ Work on the platform

```bash
uv sync
uv run pytest
pnpm -C panel install
pnpm -C panel test
```

Read [AGENTS.md](AGENTS.md) before contributing.

---

## 🗺️ Architecture

```mermaid
flowchart LR
    rec[Recording] --> agent[Coding agent<br/>via MCP]
    agent --> draft[Draft scenario]
    draft --> panel[Panel]

    subgraph daemon[Engine]
        sched[Scheduler] --> runner[Runner]
        runner --> states[State graph]
        states --> nodes[Nodes]
        nodes --> backend[Backend]
    end

    panel -- run --> sched
    backend -- CDP --> game[Game in Chrome]
    runner -. status and incidents .-> panel
    panel -. debug with agent .-> agent
```

- **Backend** sees and controls the game. Phase 1 uses CDP for browser games.
- **Nodes** are the conditions, readers and actions. Built-in and contributed nodes use the same protocol.
- **Runner** runs each scenario as a state machine; the **scheduler** decides which scenario holds the input.
- **Panel** and **agent** read the same status and evidence.

---

## 📍 Status

| Milestone | Scope | State |
| :--- | :--- | :---: |
| 1. Engine | Node protocol, core nodes, CDP backend, runner, incidents, author panel to run, inspect and adjust scenarios, MCP | 🟡 in progress |
| 2. Recording-assisted authoring | Recorder, states from frames, agent drafts | ⚪ |
| 3. Multiple scenarios | Priorities, preemption, resume | ⚪ |
| 4. Players | Desktop app, player mode, sharing | ⚪ |
| Later | Full node editor (if people need it once recording is mature), runtime correction, native windows, Android emulator | ⚪ |

---

## 🚫 Out of scope

PlayLikeMe works only through the screen, the mouse and the keyboard. It does not bypass anti-cheat, read or write game memory, inject code, automate PvP, or automate real-money trading. Automating a game may break its terms of service, and that is your call.

---

## 📖 Documentation

- [Vision](docs/vision.md): goals, non-goals, milestones
- [Design](docs/design.md): how it works
- [Lessons](docs/lessons.md): problems that shaped the design
- [CLAUDE.md](CLAUDE.md): rules for platform development

---

## 🙏 Acknowledgements

- [Klick'r (Smart AutoClicker)](https://github.com/Nain57/Smart-AutoClicker): the scenario model and parts of the engine are adapted from it, and the icon style follows it. See [NOTICE.md](NOTICE.md).
- [ComfyUI](https://github.com/comfyanonymous/ComfyUI): inspiration for node wiring and a node ecosystem.

---

## 📚 Citation

```bibtex
@software{playlikeme,
  author = {whats2000},
  title  = {{PlayLikeMe}},
  year   = {2026},
  url    = {https://github.com/whats2000/PlayLikeMe}
}
```

---

## 📄 License

[GPL-3.0-or-later](LICENSE). © 2026 whats2000. Code adapted from Klick'r is © Kevin Buzeau under the same license; see [NOTICE.md](NOTICE.md).
