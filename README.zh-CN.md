<div align="center">

<img src="assets/icon/icon.svg" alt="PlayLikeMe logo" width="72" height="72" />

# PlayLikeMe

**录下你玩游戏的过程，PlayLikeMe 就学会像你一样玩。**

从录像生成草稿 · 由节点组成的脚本 · 只依据确认过的识别行动 · 卡住时变红并保留证据 · 用你自己的 agent 调试 · 可分享且导入前检查兼容性

![Status](https://img.shields.io/badge/status-design%20stage-orange)
![Phase 1](https://img.shields.io/badge/phase%201-browser%20games%20(CDP)-4285F4?logo=googlechrome&logoColor=white)
![Python](https://img.shields.io/badge/python-uv%20recommended-3776AB?logo=python&logoColor=white)
![MCP](https://img.shields.io/badge/agent-MCP-8A2BE2)
![UI](https://img.shields.io/badge/UI-EN%20%C2%B7%20%E7%B9%81%E4%B8%AD%20%C2%B7%20%E7%AE%80%E4%B8%AD%20%C2%B7%20%E6%97%A5%E6%9C%AC%E8%AA%9E-informational)
![License](https://img.shields.io/badge/license-GPL--3.0--or--later-blue)

[English](README.md) · [日本語](README.ja.md) · [繁體中文](README.zh-TW.md) · **简体中文**

</div>

---

PlayLikeMe 以**可信赖**为第一优先。它让你无需编写专用代码，就能做出会做复杂决策的游戏自动化，而且从不凭猜测行动：每个操作都基于确认过的识别，每次停止都有看得懂的原因，游戏改版时靠重新裁切模板修复而不是改代码。AI 是手段，不是重点。

> [!NOTE]
> **设计阶段。** 目前还没有代码，也没有发布版本。这份 README 描述的是正在构建的内容，里程碑请见 [docs/vision.md](docs/vision.md)。

## ✨ 能做什么

🎬 录像变草稿 · 🧩 节点组成脚本 · 🎯 只信确认过的识别 · 🟥 变红并保留证据 · 🤖 用你自己的 agent · 🧪 阈值由样本决定 · 🔀 多脚本与优先级 · 📦 安全分享 · 🕰️ 版本记录 · 🌍 四种语言

<details>
<summary><b>每一项是什么意思 →</b></summary>

<br>

- **🎬 录像变草稿。** 录下你玩一轮，agent 就把它整理成脚本草稿：有哪些画面、哪些步骤，以及它对你决策方式的推测。你从草稿开始，而不是从零开始。
- **🧩 节点组成脚本。** 脚本是一张游戏状态图，每个状态由节点组成，例如读取数值、扫描列表、挑选最优、执行操作。你组合和配置节点，而不是写代码。
- **🎯 只信确认过的识别。** 每个操作都基于正面识别，而且和相似物之间有足够差距。"没找到"代表未知，绝不等于"不存在"。
- **🟥 变红并保留证据。** 遇到不认识的画面时，脚本会安全暂停，在面板上变红并用一句话说明原因，同时写下事故包。
- **🤖 用你自己的 agent。** 作者在 VS Code 里用内置浏览器打开面板，旁边就是自己的 coding agent，通过 MCP 连接。点击 **Debug with agent** 就把事故交给它。
- **🧪 阈值由样本决定。** agent 根据匹配与不匹配的样本设定阈值并报告差距，没有人需要手动调数字。
- **🔀 多脚本与优先级。** 同一个游戏窗口可以挂多个脚本；限时事件会先暂停下方的脚本，事件结束后它们重新确认画面再继续。
- **📦 安全分享。** 脚本导出为只含数据的包。导入时先检查兼容性并只观察不点击，在你同意之前什么都不会点。
- **🕰️ 版本记录。** 每次修改都记下谁改的、为什么改，以及之后运行得如何，随时可以回滚。
- **🌍 四种语言。** App 界面支持英文、繁体中文、简体中文和日文。

</details>

---

## 👥 适合谁

| | 做什么 | 需要什么 |
| :--- | :--- | :--- |
| 🎮 **玩家** | 下载 App、导入脚本、预览图谱、运行 | 只需 App |
| ✍️ **脚本作者** | 一边看面板、一边和自己的 coding agent 合作录制、搭建、分享脚本 | clone 本仓库；推荐使用 [uv](https://docs.astral.sh/uv/) |
| 🛠️ **平台开发者** | 开发 PlayLikeMe 本身、贡献节点 | clone 本仓库；推荐使用 uv，也支持 pip |

---

## 🚀 快速开始（规划中）

### 🎮 运行别人分享的脚本

1. 下载最新版的 PlayLikeMe App。
2. 把脚本文件拖进 App，它会自动检查需求。
3. 预览图谱：每个步骤的白话说明、哪些操作不可逆、需要填写的参数。
4. 运行。第一次运行会先经过"只观察"和"安全模式"，各点一下即可。

### ✍️ 制作脚本

```bash
git clone https://github.com/whats2000/PlayLikeMe.git
cd PlayLikeMe
uv sync                      # 或：pip install -e .
uv run playlikeme author     # 启动 daemon、准备作者工作区、打印面板地址
```

在 VS Code 打开作者工作区，用 VS Code 内置浏览器打开面板地址，再把你的 coding agent 对话窗口放在旁边。

### 🛠️ 开发平台

```bash
uv sync
uv run pytest
```

请先阅读 [CLAUDE.md](CLAUDE.md)：所有节点遵循同一套协议，脚本和分享包都是兼容性契约，示例一律保持通用。

---

## 🗺️ 架构（一页看完）

```
 录像 ──► agent (MCP) ──► 脚本草稿 ──► 作者在面板上确认
                              │
                              ▼
  ┌──────────────────────── daemon ─────────────────────────┐
  │  scheduler ─► runner ─► state graph ─► nodes ─► backend │──► 游戏 (CDP)
  │      │            │                                      │
  │      └── 实时状态 / 事故 ──► 面板  ◄──► agent             │
  └──────────────────────────────────────────────────────────┘
```

- **Backend**：如何看到和操作游戏（网页游戏用 CDP，窗口类游戏之后加入）。
- **Nodes**：条件、读取器和操作都遵循同一套协议，内置节点和社区贡献的节点地位相同。
- **Runner + scheduler**：每个脚本是一台确定性的状态机；多个脚本之间有优先级和抢占。
- **面板 + MCP**：作者和 agent 看到的是同一份状态、同一份证据。

---

## 📍 进度

| 里程碑 | 内容 | 状态 |
| :--- | :--- | :---: |
| **1. 可信赖的引擎** | 节点协议、核心与 pattern 节点、CDP 后端、runner、事故包、作者面板、MCP | 🟡 下一步 |
| **2. 录像辅助搭建** | 录制器、从画面切分状态、agent 的草稿与假设 | ⚪ |
| **3. 多脚本** | 优先级、抢占与恢复 | ⚪ |
| **4. 玩家** | 桌面 App、玩家模式、分享与导入检查 | ⚪ |
| **之后** | 实时修正、窗口类游戏、Android 模拟器、分享平台、可视化节点编辑器 | ⚪ |

---

## 🚫 不做什么

PlayLikeMe 只自动化一个人看着屏幕、用鼠标和键盘就能做的事。它**不会**绕过反作弊、读写游戏内存、注入代码、自动化玩家对战（PvP），也不会自动化真钱交易。自动化游戏可能违反游戏的服务条款，这个决定由你自己做。

---

## 📖 文档

文档以英文撰写：

- **[Vision](docs/vision.md)**：目标、非目标、成功标准、里程碑。
- **[Design](docs/design.md)**：工作原理，从节点、调度到分享。
- **[Lessons](docs/lessons.md)**：塑造这个设计的失败经验。
- **[CLAUDE.md](CLAUDE.md)**：平台开发的工作守则。

---

## 🙏 致谢

- **[Klick'r (Smart AutoClicker)](https://github.com/Nain57/Smart-AutoClicker)**：脚本模型（事件、画面与触发条件、操作、计数器）和部分引擎改编自它，App 图标的扁平风格也参考了它。详见 [NOTICE.md](NOTICE.md)。
- **[ComfyUI](https://github.com/comfyanonymous/ComfyUI)**：带类型的节点连线和节点生态的灵感来源，也让我们明白分享包为什么不能携带代码。

---

## 📚 引用

如果你使用或扩展了 PlayLikeMe，请引用：

```bibtex
@software{playlikeme,
  author = {whats2000},
  title  = {{PlayLikeMe: Trustworthy, Node-Based Game Automation Authored from Recordings with an Agent}},
  year   = {2026},
  url    = {https://github.com/whats2000/PlayLikeMe}
}
```

---

## 📄 许可证

[GPL-3.0-or-later](LICENSE) — © 2026 whats2000。改编自 Klick'r 的部分 © Kevin Buzeau，同样采用 GPL-3.0-or-later，详见 [NOTICE.md](NOTICE.md)。
