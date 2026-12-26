<div align="center">

<img src="assets/icon/icon.svg" alt="PlayLikeMe logo" width="72" height="72" />

# PlayLikeMe

**录下你玩游戏的过程，PlayLikeMe 就学会像你一样玩。**

![Status](https://img.shields.io/badge/status-in%20development-orange)
![Phase 1](https://img.shields.io/badge/phase%201-browser%20games%20(CDP)-4285F4?logo=googlechrome&logoColor=white)
![Python](https://img.shields.io/badge/python-uv-3776AB?logo=python&logoColor=white)
![MCP](https://img.shields.io/badge/agent-MCP-8A2BE2)
![UI](https://img.shields.io/badge/UI-EN%20%C2%B7%20%E7%B9%81%E4%B8%AD%20%C2%B7%20%E7%AE%80%E4%B8%AD%20%C2%B7%20%E6%97%A5%E6%9C%AC%E8%AA%9E%20%C2%B7%20%ED%95%9C%EA%B5%AD%EC%96%B4-informational)
![License](https://img.shields.io/badge/license-GPL--3.0--or--later-blue)

[English](README.md) · [日本語](README.ja.md) · [繁體中文](README.zh-TW.md) · **简体中文** · [한국어](README.ko.md)

</div>

---

PlayLikeMe 是通过画面操作游戏的自动化工具。你录下一轮操作，agent 把它整理成脚本，你再到面板上检查和调整。脚本由节点组成，不必写专用代码；而且只会根据画面上明确识别出的内容行动，遇到不认识的画面就停下来，告诉你原因。

<div align="center">

<img src="assets/demo/panel.gif" alt="面板逐步播放一次执行记录：状态图、状态里的规则，以及把不认识的画面交给 agent" width="960" />

<sub>在面板里逐步看一次执行记录：游戏当时在哪个状态、每个动作是怎么决定的，最后停在不认识的画面，可以直接交给你的 agent。</sub>

</div>

> [!NOTE]
> 目前开发中，还没有发布版本。这里也包含仍在规划的功能。里程碑请见 [docs/vision.md](docs/vision.md)。

## ✨ 功能

- **从录像开始。** agent 根据录像整理出画面、步骤，以及它对你如何做选择的推测，由你确认或修正。
- **可以手动微调。** 脚本由 agent 搭建，你在原处微调：在游戏画面上重新拉框、改数值、开关规则，保存前先单独测试一个节点。预计在里程碑 1 完成。
- **用节点，不用写代码。** 脚本是一张游戏状态图，每个状态由节点组成，例如读取数字、扫描列表、挑选最优选项，你只需设置参数。
- **只在明确识别时操作。** 每次点击都基于有把握的识别结果。找不到的东西一律视为未知，不会靠猜。
- **停下来会说明原因。** 遇到不认识的画面时，脚本会暂停、在面板上标红并保存画面，你可以直接交给自己的 agent 调试。
- **阈值由样本算出。** agent 根据正确和错误的样本算出匹配阈值，不用手动调数字。
- **多个脚本同时运行。** 同一个游戏窗口可以挂多个脚本并设置优先级，限时活动先运行，其他脚本之后继续。
- **分享脚本。** 导出的脚本只含数据，导入时会先比对你的环境，并先以只观察模式运行。
- **版本记录。** 每次修改都记录谁改的、为什么改，也能回退到旧版本。
- **五种界面语言。** 英文、繁体中文、简体中文、日文、韩文。

---

## 🖥️ 本地引擎

`playlikeme serve` 会启动一个本地引擎，面板和 agent 共用它。它只在 `127.0.0.1` 监听（默认端口 47615，用 `--port` 更改），状态（token、设置、交办队列和日志）保存在工作区文件夹（`--workspace`）。引擎写下的所有内容都留在 app 自己的文件夹：从本仓库的 clone 运行时就是 clone（它的 `workspace/` 和 `scenarios/`，git 都不跟踪；它也提供 `panel/dist` 里构建好的面板），正式版则是它安装的文件夹。不会写到用户数据文件夹，调试用 Chrome 的配置文件在 `workspace/chrome-profile/`。每个脚本的运行记录放在它自己的文件夹（`runs/<run>/`，各自有日志、画面和事故），这台电脑为它保留的内容放在 `.plm/`（包括你的标记），它的 git 不会把这些纳入版本。旧布局的文件夹，或旧版放在用户数据文件夹的工作区，会在第一次启动时移进这个布局。`--workspace`、`--scenarios` 和 `--ui-dir` 可以指定别的文件夹。启动后会打印带有 session token 的面板网址（token 会换成 cookie，同一个 token 也是 MCP 的 bearer）和 MCP 地址。token 保存在工作区的 `token` 文件，重新启动也不会变，所以 agent 的 MCP 配置可以一直用（删掉这个文件，下次启动就会生成新的 token）。在同一个工作区再运行一次 `serve` 会被拒绝，并告诉你正在运行的地址。按 Ctrl+C 停止。需要先安装 git 2.40 或更新版本。

## 👥 适合谁

| | 做什么 | 需要什么 |
| :--- | :--- | :--- |
| 🎮 **玩家** | 导入脚本、看一下图谱、运行 | App |
| ✍️ **脚本作者** | 和自己的 coding agent 一起录制、搭建、分享脚本 | clone 本仓库，并安装 [git](https://git-scm.com/) 2.40+、[uv](https://docs.astral.sh/uv/)、[Node.js](https://nodejs.org/) 20.19+ 或 22.12+、[pnpm](https://pnpm.io/) 9+、Chrome |
| 🛠️ **平台开发者** | 开发 PlayLikeMe、贡献节点 | 同上；运行面板测试需要 Node.js 22.22+ 或 24.15+ |

---

## 🚀 快速开始（规划中）

### 🎮 运行别人分享的脚本

1. 下载最新版的 PlayLikeMe。
2. 把脚本文件拖进 App。
3. 看一下图谱、不可逆的操作和参数。
4. 运行。第一次会先经过只观察模式和安全模式。

> [!WARNING]
> 脚本运行时，请不要改变游戏窗口的大小，也不要缩放网页。脚本是靠画面上的像素识别游戏的，运行中拖动窗口大小或缩放网页（Ctrl + / Ctrl -）都会让识别失败，脚本就会停下来。如果脚本停在它本应认识的画面，或提示游戏画面大小不同，请先检查窗口大小：把窗口调回原来的大小，并按 Ctrl+0 还原缩放，再继续运行。

### ✍️ 制作脚本

```bash
git clone https://github.com/whats2000/PlayLikeMe.git
cd PlayLikeMe
uv sync
pnpm -C panel install
pnpm -C panel build
uv run playlikeme serve
```

最后一行会启动引擎并打印面板地址。用 VS Code 打开这个 clone，在 VS Code 内置浏览器打开地址，旁边放你的 coding agent 对话窗口。你的脚本放在 clone 的 `scenarios/` 文件夹，每个都是独立的 git 仓库。`serve` 也会把 Claude Code、VS Code、Codex、Gemini CLI 和 Cursor 的 MCP 配置写进 clone，agent 马上就能操作面板；第一次使用时会请你批准这个服务器。你在面板交给 agent 的事项会放在它的收件箱：在 agent 的对话输入 `/plm-inbox` 让它现在处理，或输入 `/plm-inbox watch` 让它在你交出时就接手。

### 🛠️ 开发平台

```bash
uv sync
uv run pytest
pnpm -C panel install
pnpm -C panel test
```

贡献前请先阅读 [AGENTS.md](AGENTS.md)。

---

## 🗺️ 架构

```mermaid
flowchart LR
    rec[录像] --> agent[Coding agent<br/>通过 MCP]
    agent --> draft[脚本草稿]
    draft --> panel[面板]

    subgraph daemon[引擎]
        sched[Scheduler] --> runner[Runner]
        runner --> states[状态图]
        states --> nodes[节点]
        nodes --> backend[Backend]
    end

    panel -- 运行 --> sched
    backend -- CDP --> game[Chrome 里的游戏]
    runner -. 状态与事故 .-> panel
    panel -. 交给 agent 调试 .-> agent
```

- **Backend** 负责看到和操作游戏，第一阶段用 CDP 支持网页游戏。
- **节点** 是条件、读取和操作，内置节点和社区贡献的节点使用同一套协议。
- **Runner** 把每个脚本作为状态机运行，**Scheduler** 决定哪个脚本可以操作。
- **面板** 和 **agent** 看到的是同一份状态和证据。

---

## 📍 进度

| 里程碑 | 范围 | 状态 |
| :--- | :--- | :---: |
| 1. 引擎 | 节点协议、核心节点、CDP 后端、runner、事故记录、可运行、查看与微调脚本的作者面板、MCP | 🟡 进行中 |
| 2. 录像辅助搭建 | 录制器、从画面切分状态、agent 草稿 | ⚪ |
| 3. 多脚本 | 优先级、抢占、恢复 | ⚪ |
| 4. 玩家 | 桌面 App、玩家模式、分享 | ⚪ |
| 之后 | 完整节点编辑器（录制功能成熟后，确有需求才做）、运行中修正、窗口类游戏、Android 模拟器 | ⚪ |

---

## 🚫 不做的事

PlayLikeMe 只通过画面、鼠标和键盘操作。不绕过反作弊、不读写游戏内存、不注入代码、不自动化 PvP，也不自动化真钱交易。自动化游戏可能违反服务条款，请自行判断。

---

## 📖 文档

文档为英文：

- [Vision](docs/vision.md)：目标、不做的事、里程碑
- [Design](docs/design.md)：工作原理
- [Lessons](docs/lessons.md)：影响设计的问题
- [CLAUDE.md](CLAUDE.md)：平台开发守则

---

## 🙏 致谢

- [Klick'r (Smart AutoClicker)](https://github.com/Nain57/Smart-AutoClicker)：脚本模型和部分引擎改编自它，图标风格也参考了它。详见 [NOTICE.md](NOTICE.md)。
- [ComfyUI](https://github.com/comfyanonymous/ComfyUI)：节点连线与节点生态的参考。

---

## 📚 引用

```bibtex
@software{playlikeme,
  author = {whats2000},
  title  = {{PlayLikeMe}},
  year   = {2026},
  url    = {https://github.com/whats2000/PlayLikeMe}
}
```

---

## 📄 许可证

[GPL-3.0-or-later](LICENSE)。© 2026 whats2000。改编自 Klick'r 的代码 © Kevin Buzeau，采用相同许可证，详见 [NOTICE.md](NOTICE.md)。
