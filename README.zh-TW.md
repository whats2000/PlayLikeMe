<div align="center">

<img src="assets/icon/icon.svg" alt="PlayLikeMe logo" width="72" height="72" />

# PlayLikeMe

**錄下你玩遊戲的過程，PlayLikeMe 就學會像你一樣玩。**

![Status](https://img.shields.io/badge/status-in%20development-orange)
![Phase 1](https://img.shields.io/badge/phase%201-browser%20games%20(CDP)-4285F4?logo=googlechrome&logoColor=white)
![Python](https://img.shields.io/badge/python-uv-3776AB?logo=python&logoColor=white)
![MCP](https://img.shields.io/badge/agent-MCP-8A2BE2)
![UI](https://img.shields.io/badge/UI-EN%20%C2%B7%20%E7%B9%81%E4%B8%AD%20%C2%B7%20%E7%AE%80%E4%B8%AD%20%C2%B7%20%E6%97%A5%E6%9C%AC%E8%AA%9E%20%C2%B7%20%ED%95%9C%EA%B5%AD%EC%96%B4-informational)
![License](https://img.shields.io/badge/license-GPL--3.0--or--later-blue)

[English](README.md) · [日本語](README.ja.md) · **繁體中文** · [简体中文](README.zh-CN.md) · [한국어](README.ko.md)

</div>

---

PlayLikeMe 是透過畫面操作遊戲的自動化工具。你錄下一輪操作，agent 把它整理成腳本，你再到面板上檢查和調整。腳本用節點組成，不必寫專屬程式；而且只會根據畫面上明確認出的東西行動，遇到不認識的畫面就停下來，告訴你原因。

<div align="center">

<img src="assets/demo/panel.gif" alt="面板逐步播放一次執行紀錄：狀態圖、狀態裡的規則，以及把不認識的畫面交給 agent" width="960" />

<sub>在面板裡逐步看一次執行紀錄：遊戲當時在哪個狀態、每個動作是怎麼決定的，最後停在不認識的畫面，可以直接交給你的 agent。</sub>

</div>

> [!NOTE]
> 目前開發中，還沒有發布版本。這裡也包含仍在規劃的功能。里程碑請見 [docs/vision.md](docs/vision.md)。

## ✨ 功能

- **從錄影開始。** agent 依錄影整理出畫面、步驟，以及它對你如何做選擇的推測，由你確認或修正。
- **可以手動微調。** 腳本由 agent 搭建，你在原處微調：在遊戲畫面上重新拉框、改數值、開關規則，存檔前先單獨測試一個節點。預計在里程碑 1 完成。
- **用節點，不用寫程式。** 腳本是一張遊戲狀態圖，每個狀態由節點組成，例如讀數字、掃清單、挑最好的選項，你只要設定參數。
- **只在明確辨識時動作。** 每次點擊都根據有把握的辨識結果。找不到的東西一律當作未知，不會用猜的。
- **停下來會說原因。** 遇到不認識的畫面時，腳本會暫停、在面板上標成紅色並存下畫面，你可以直接交給自己的 agent 除錯。
- **閾值由樣本算出。** agent 從正確和錯誤的樣本算出比對閾值，不用手動調數字。
- **多個腳本同時跑。** 同一個遊戲視窗可以掛多個腳本並設定優先序，限時活動先跑，其他腳本之後接著跑。
- **分享腳本。** 匯出的腳本只含資料，匯入時會先比對你的環境，並先以只觀察模式執行。
- **版本紀錄。** 每次修改都記下誰改的、為什麼改，也能回到舊版本。
- **五種介面語言。** 英文、繁體中文、簡體中文、日文、韓文。

---

## 🖥️ 本機引擎

`playlikeme serve` 會啟動一個本機引擎，面板和 agent 共用它。它只在 `127.0.0.1` 監聽（預設埠 47615，用 `--port` 更改），狀態（token、設定、交辦佇列和日誌）存在工作區資料夾（`--workspace`）。引擎寫下的所有東西都留在 app 自己的資料夾：從這個 repo 的 clone 執行時就是 clone（它的 `workspace/` 和 `scenarios/`，git 都不追蹤；它也提供 `panel/dist` 裡建置好的面板），正式版則是它安裝的資料夾。不會寫到使用者資料夾，偵錯用 Chrome 的設定檔在 `workspace/chrome-profile/`。每個腳本的執行紀錄放在它自己的資料夾（`runs/<run>/`，各自有日誌、畫面和事故），這台電腦為它保留的東西放在 `.plm/`（包括你的標記），它的 git 不會把這些納入版本。舊版配置的資料夾，或舊版放在使用者資料夾的工作區，會在第一次啟動時搬進這個配置。`--workspace`、`--scenarios` 和 `--ui-dir` 可以指定別的資料夾。啟動後會印出帶有 session token 的面板網址（token 會換成 cookie，同一個 token 也是 MCP 的 bearer）和 MCP 位址。token 存在工作區的 `token` 檔，重新啟動也不會變，所以 agent 的 MCP 設定可以一直用（刪掉這個檔，下次啟動就會產生新的 token）。在同一個工作區再執行一次 `serve` 會被拒絕，並告訴你正在執行的位址。按 Ctrl+C 停止。需要先安裝 git 2.40 或更新版本。

## 👥 適合誰

| | 做什麼 | 需要什麼 |
| :--- | :--- | :--- |
| 🎮 **玩家** | 匯入腳本、看一下圖譜、執行 | App |
| ✍️ **腳本作者** | 和自己的 coding agent 一起錄製、搭建、分享腳本 | clone 這個 repo，並安裝 [git](https://git-scm.com/) 2.40+、[uv](https://docs.astral.sh/uv/)、[Node.js](https://nodejs.org/) 20.19+ 或 22.12+、[pnpm](https://pnpm.io/) 9+、Chrome |
| 🛠️ **平台開發者** | 開發 PlayLikeMe、貢獻節點 | 同上；跑面板測試需要 Node.js 22.22+ 或 24.15+ |

---

## 🚀 快速開始（規劃中）

### 🎮 執行別人分享的腳本

1. 下載最新版的 PlayLikeMe。
2. 把腳本檔拖進 App。
3. 看一下圖譜、不可逆的動作和參數。
4. 執行。第一次會先經過只觀察模式和安全模式。

> [!WARNING]
> 腳本執行時，請不要改變遊戲視窗的大小，也不要縮放網頁。腳本是靠畫面上的像素辨識遊戲的，執行中拉動視窗大小或縮放網頁（Ctrl + / Ctrl -）都會讓辨識失敗，腳本就會停下來。如果腳本停在它應該認得的畫面，或提示遊戲畫面大小不同，請先檢查視窗大小：把視窗調回原本的大小，並按 Ctrl+0 還原縮放，再繼續執行。

### ✍️ 製作腳本

```bash
git clone https://github.com/whats2000/PlayLikeMe.git
cd PlayLikeMe
uv sync
pnpm -C panel install
pnpm -C panel build
uv run playlikeme serve
```

最後一行會啟動引擎並印出面板網址。用 VS Code 開啟這個 clone，在 VS Code 內建瀏覽器打開網址，旁邊放你的 coding agent 對話視窗。你的腳本放在 clone 的 `scenarios/` 資料夾，每個都是自己的 git repo。`serve` 也會把 Claude Code、VS Code、Codex、Gemini CLI 和 Cursor 的 MCP 設定寫進 clone，agent 馬上就能操作面板；第一次使用時會請你核准這個伺服器。你在面板交給 agent 的事項會放在它的收件匣：在 agent 的對話輸入 `/plm-inbox` 讓它現在處理，或輸入 `/plm-inbox watch` 讓它在你交出時就接手。

### 🛠️ 開發平台

```bash
uv sync
uv run pytest
pnpm -C panel install
pnpm -C panel test
```

貢獻前請先讀 [AGENTS.md](AGENTS.md)。

---

## 🗺️ 架構

```mermaid
flowchart LR
    rec[錄影] --> agent[Coding agent<br/>透過 MCP]
    agent --> draft[腳本草稿]
    draft --> panel[面板]

    subgraph daemon[引擎]
        sched[Scheduler] --> runner[Runner]
        runner --> states[狀態圖]
        states --> nodes[節點]
        nodes --> backend[Backend]
    end

    panel -- 執行 --> sched
    backend -- CDP --> game[Chrome 裡的遊戲]
    runner -. 狀態與事故 .-> panel
    panel -. 交給 agent 除錯 .-> agent
```

- **Backend** 負責看到和操作遊戲，第一階段用 CDP 支援網頁遊戲。
- **節點** 是條件、讀取和動作，內建節點和社群貢獻的節點用同一套協定。
- **Runner** 把每個腳本當成狀態機執行，**Scheduler** 決定哪個腳本可以操作。
- **面板** 和 **agent** 看到的是同一份狀態和證據。

---

## 📍 進度

| 里程碑 | 範圍 | 狀態 |
| :--- | :--- | :---: |
| 1. 引擎 | 節點協定、核心節點、CDP 後端、runner、事故紀錄、可執行、檢視與微調腳本的作者面板、MCP | 🟡 進行中 |
| 2. 錄影輔助搭建 | 錄製器、從畫面切出狀態、agent 草稿 | ⚪ |
| 3. 多腳本 | 優先序、搶占、恢復 | ⚪ |
| 4. 玩家 | 桌面 App、玩家模式、分享 | ⚪ |
| 之後 | 完整節點編輯器（錄製功能成熟後，確有需求才做）、執行中修正、視窗類遊戲、Android 模擬器 | ⚪ |

---

## 🚫 不做的事

PlayLikeMe 只透過畫面、滑鼠和鍵盤操作。不繞過反作弊、不讀寫遊戲記憶體、不注入程式、不自動化 PvP，也不自動化真錢交易。自動化遊戲可能違反服務條款，請自行判斷。

---

## 📖 文件

文件為英文：

- [Vision](docs/vision.md)：目標、不做的事、里程碑
- [Design](docs/design.md)：運作方式
- [Lessons](docs/lessons.md)：影響設計的問題
- [CLAUDE.md](CLAUDE.md)：平台開發守則

---

## 🙏 致謝

- [Klick'r (Smart AutoClicker)](https://github.com/Nain57/Smart-AutoClicker)：腳本模型和部分引擎改寫自它，icon 風格也參考了它。詳見 [NOTICE.md](NOTICE.md)。
- [ComfyUI](https://github.com/comfyanonymous/ComfyUI)：節點接線與節點生態的參考。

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

## 📄 授權

[GPL-3.0-or-later](LICENSE)。© 2026 whats2000。改寫自 Klick'r 的程式碼 © Kevin Buzeau，採用相同授權，詳見 [NOTICE.md](NOTICE.md)。
