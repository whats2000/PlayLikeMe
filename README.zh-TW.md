<div align="center">

<img src="assets/icon/icon.svg" alt="PlayLikeMe logo" width="72" height="72" />

# PlayLikeMe

**錄下你玩遊戲的過程，PlayLikeMe 就學會像你一樣玩。**

從錄影產生草稿 · 以節點組成的腳本 · 只依據確認過的辨識行動 · 卡住時變紅並保留證據 · 用你自己的 agent 除錯 · 可分享且匯入前檢查相容性

![Status](https://img.shields.io/badge/status-design%20stage-orange)
![Phase 1](https://img.shields.io/badge/phase%201-browser%20games%20(CDP)-4285F4?logo=googlechrome&logoColor=white)
![Python](https://img.shields.io/badge/python-uv%20recommended-3776AB?logo=python&logoColor=white)
![MCP](https://img.shields.io/badge/agent-MCP-8A2BE2)
![UI](https://img.shields.io/badge/UI-EN%20%C2%B7%20%E7%B9%81%E4%B8%AD%20%C2%B7%20%E7%AE%80%E4%B8%AD%20%C2%B7%20%E6%97%A5%E6%9C%AC%E8%AA%9E-informational)
![License](https://img.shields.io/badge/license-GPL--3.0--or--later-blue)

[English](README.md) · [日本語](README.ja.md) · **繁體中文** · [简体中文](README.zh-CN.md)

</div>

---

PlayLikeMe 以**可信賴**為第一優先。它讓你不寫專屬程式碼，就能做出會下複雜決策的遊戲自動化，而且從不憑猜測行動：每個動作都基於確認過的辨識，每次停止都有看得懂的原因，遊戲改版時靠重切模板修復而不是改程式。AI 是手段，不是重點。

> [!NOTE]
> **設計階段。** 目前還沒有程式碼，也沒有發布版本。這份 README 描述的是正在打造的內容，里程碑請見 [docs/vision.md](docs/vision.md)。

## ✨ 能做什麼

🎬 錄影變草稿 · 🧩 節點組成腳本 · 🎯 只信確認過的辨識 · 🟥 變紅並保留證據 · 🤖 用你自己的 agent · 🧪 閾值由樣本決定 · 🔀 多腳本與優先序 · 📦 安全分享 · 🕰️ 版本紀錄 · 🌍 四種語言

<details>
<summary><b>每一項是什麼意思 →</b></summary>

<br>

- **🎬 錄影變草稿。** 錄下你玩一輪，agent 就把它整理成腳本草稿：有哪些畫面、哪些步驟，以及它對你決策方式的推測。你從草稿開始，而不是從零開始。
- **🧩 節點組成腳本。** 腳本是一張遊戲狀態圖，每個狀態由節點組成，例如讀數值、掃清單、挑最好的、執行動作。你組合和設定節點，而不是寫程式。
- **🎯 只信確認過的辨識。** 每個動作都基於正面辨識，而且和相似物之間有足夠差距。「沒找到」代表未知，絕不等於「不存在」。
- **🟥 變紅並保留證據。** 遇到不認識的畫面時，腳本會安全暫停，在面板上變紅並用一句話說明原因，同時寫下事故包。
- **🤖 用你自己的 agent。** 作者在 VS Code 裡用內建瀏覽器開面板，旁邊就是自己的 coding agent，透過 MCP 連接。按下 **Debug with agent** 就把事故交給它。
- **🧪 閾值由樣本決定。** agent 從符合與不符合的樣本設定閾值並回報差距，沒有人需要手動調數字。
- **🔀 多腳本與優先序。** 同一個遊戲視窗可以掛多個腳本；限時事件會先暫停下方的腳本，事件結束後它們重新確認畫面再繼續。
- **📦 安全分享。** 腳本匯出成只含資料的包。匯入時先檢查相容性並只觀察不點擊，你同意之前什麼都不會點。
- **🕰️ 版本紀錄。** 每次修改都記下誰改的、為什麼改，以及之後執行得如何，隨時可以回滾。
- **🌍 四種語言。** App 介面支援英文、繁體中文、簡體中文和日文。

</details>

---

## 👥 適合誰

| | 做什麼 | 需要什麼 |
| :--- | :--- | :--- |
| 🎮 **玩家** | 下載 App、匯入腳本、預覽圖譜、執行 | 只要 App |
| ✍️ **腳本作者** | 一邊看面板、一邊和自己的 coding agent 合作錄製、搭建、分享腳本 | clone 這個 repo；建議使用 [uv](https://docs.astral.sh/uv/) |
| 🛠️ **平台開發者** | 開發 PlayLikeMe 本身、貢獻節點 | clone 這個 repo；建議使用 uv，也支援 pip |

---

## 🚀 快速開始（規劃中）

### 🎮 執行別人分享的腳本

1. 下載最新版的 PlayLikeMe App。
2. 把腳本檔拖進 App，它會自動檢查需求。
3. 預覽圖譜：每個步驟的白話說明、哪些動作不可逆、需要填的參數。
4. 執行。第一次執行會先經過「只觀察」和「安全模式」，各按一下即可。

### ✍️ 製作腳本

```bash
git clone https://github.com/whats2000/PlayLikeMe.git
cd PlayLikeMe
uv sync                      # 或：pip install -e .
uv run playlikeme author     # 啟動 daemon、準備作者工作區、印出面板網址
```

在 VS Code 開啟作者工作區，用 VS Code 內建瀏覽器開面板網址，再把你的 coding agent 對話視窗放在旁邊。

### 🛠️ 開發平台

```bash
uv sync
uv run pytest
```

請先讀 [CLAUDE.md](CLAUDE.md)：所有節點遵循同一套協定，腳本和分享包都是相容性契約，範例一律保持通用。

---

## 🗺️ 架構（一頁看完）

```
 錄影 ──► agent (MCP) ──► 腳本草稿 ──► 作者在面板上確認
                              │
                              ▼
  ┌──────────────────────── daemon ─────────────────────────┐
  │  scheduler ─► runner ─► state graph ─► nodes ─► backend │──► 遊戲 (CDP)
  │      │            │                                      │
  │      └── 即時狀態 / 事故 ──► 面板  ◄──► agent             │
  └──────────────────────────────────────────────────────────┘
```

- **Backend**：怎麼看到和操作遊戲（網頁遊戲用 CDP，視窗類遊戲之後加入）。
- **Nodes**：條件、讀取器和動作都遵循同一套協定，內建節點和社群貢獻的節點地位相同。
- **Runner + scheduler**：每個腳本是一台確定性的狀態機；多個腳本之間有優先序和搶占。
- **面板 + MCP**：作者和 agent 看到的是同一份狀態、同一份證據。

---

## 📍 進度

| 里程碑 | 內容 | 狀態 |
| :--- | :--- | :---: |
| **1. 可信賴的引擎** | 節點協定、核心與 pattern 節點、CDP 後端、runner、事故包、作者面板、MCP | 🟡 下一步 |
| **2. 錄影輔助搭建** | 錄製器、從畫面切出狀態、agent 的草稿與假設 | ⚪ |
| **3. 多腳本** | 優先序、搶占與恢復 | ⚪ |
| **4. 玩家** | 桌面 App、玩家模式、分享與匯入檢查 | ⚪ |
| **之後** | 即時修正、視窗類遊戲、Android 模擬器、分享平台、視覺化節點編輯器 | ⚪ |

---

## 🚫 不做什麼

PlayLikeMe 只自動化一個人看著螢幕、用滑鼠和鍵盤就能做的事。它**不會**繞過反作弊、讀寫遊戲記憶體、注入程式、自動化玩家對戰（PvP），也不會自動化真錢交易。自動化遊戲可能違反遊戲的服務條款，這個決定由你自己做。

---

## 📖 文件

文件以英文撰寫：

- **[Vision](docs/vision.md)**：目標、非目標、成功標準、里程碑。
- **[Design](docs/design.md)**：運作方式，從節點、排程到分享。
- **[Lessons](docs/lessons.md)**：形塑這個設計的失敗經驗。
- **[CLAUDE.md](CLAUDE.md)**：平台開發的工作守則。

---

## 🙏 致謝

- **[Klick'r (Smart AutoClicker)](https://github.com/Nain57/Smart-AutoClicker)**：腳本模型（事件、畫面與觸發條件、動作、計數器）和部分引擎改寫自它，App icon 的扁平風格也參考了它。詳見 [NOTICE.md](NOTICE.md)。
- **[ComfyUI](https://github.com/comfyanonymous/ComfyUI)**：有型別的節點接線和節點生態的靈感來源，也讓我們明白分享包為什麼不能帶程式碼。

---

## 📚 引用

如果你使用或延伸了 PlayLikeMe，請引用：

```bibtex
@software{playlikeme,
  author = {whats2000},
  title  = {{PlayLikeMe: Trustworthy, Node-Based Game Automation Authored from Recordings with an Agent}},
  year   = {2026},
  url    = {https://github.com/whats2000/PlayLikeMe}
}
```

---

## 📄 授權

[GPL-3.0-or-later](LICENSE) — © 2026 whats2000。改寫自 Klick'r 的部分 © Kevin Buzeau，同樣採用 GPL-3.0-or-later，詳見 [NOTICE.md](NOTICE.md)。
