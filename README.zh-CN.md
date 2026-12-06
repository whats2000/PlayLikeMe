# PlayLikeMe

[English](README.md) | [繁體中文](README.zh-TW.md) | **简体中文** | [日本語](README.ja.md)

录下你玩游戏的过程，PlayLikeMe 就学会像你一样玩。

> **状态：设计阶段。** 目前还没有代码，也没有发布版本。下面描述的是正在构建的
> 使用流程，里程碑请见 [docs/vision.md](docs/vision.md)。

## 这是什么

PlayLikeMe 让你无需编写专用代码，就能做出会做复杂决策、**而且值得信赖**的游戏自动化。

- **从录像到草稿。** 录下你玩一轮，agent 把录像转成脚本草稿：有哪些画面、哪些步骤，
  以及它对你决策方式的推测。你在可视化面板上确认或修正。
- **由节点组成。** 脚本是一张游戏状态图，每个状态由节点组成，例如读取数值、扫描列表、
  挑选最优、执行操作。你组合和配置节点，而不是写代码。
- **值得信赖。** 每个操作都基于确认过的识别。遇到不认识的画面时，脚本会停下来，
  在面板上变红并说明原因，同时保留证据，方便你和 agent 一起调试。
- **可以分享。** 脚本可以导出给他人导入，在点击任何东西之前先检查兼容性。

第一阶段支持网页游戏，窗口类游戏之后加入。App 界面将提供英文、繁体中文、
简体中文和日文。

## 适合谁

| | 做什么 | 需要什么 |
|---|---|---|
| **玩家** | 下载 App、导入脚本、预览图谱、运行 | 只需 App |
| **脚本作者** | 在 VS Code 里一边看面板、一边和自己的 coding agent 合作录制、搭建、分享脚本 | clone 本仓库；推荐使用 [uv](https://docs.astral.sh/uv/) |
| **平台开发者** | 开发 PlayLikeMe 本身、贡献节点 | clone 本仓库；推荐使用 uv，也支持 pip |

规划中的作者流程：

```sh
uv sync
uv run playlikeme author
```

## 不做什么

PlayLikeMe 只自动化一个人看着屏幕、用鼠标和键盘就能做的事。它不会绕过反作弊、
不读写游戏内存、不注入代码、不自动化玩家对战（PvP），也不自动化真钱交易。
自动化游戏可能违反游戏的服务条款，这个决定由你自己做。

## 文档

文档以英文撰写：

- [docs/vision.md](docs/vision.md)：目标、非目标、成功标准、里程碑
- [docs/design.md](docs/design.md)：工作原理
- [docs/lessons.md](docs/lessons.md)：塑造这个设计的失败经验
- [CLAUDE.md](CLAUDE.md)：平台开发的工作守则

## 许可证

GPL-3.0-or-later，见 [LICENSE](LICENSE)。脚本模型和部分引擎改编自
[Klick'r (Smart AutoClicker)](https://github.com/Nain57/Smart-AutoClicker)，
同样采用 GPL-3.0-or-later，详见 [NOTICE.md](NOTICE.md)。
