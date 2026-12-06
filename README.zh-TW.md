# PlayLikeMe

[English](README.md) | **繁體中文** | [简体中文](README.zh-CN.md) | [日本語](README.ja.md)

錄下你玩遊戲的過程，PlayLikeMe 就學會像你一樣玩。

> **狀態：設計階段。** 目前還沒有程式碼，也沒有發布版本。下面描述的是正在打造的
> 使用流程，里程碑請見 [docs/vision.md](docs/vision.md)。

## 這是什麼

PlayLikeMe 讓你不寫專屬程式碼，就能做出會下複雜決策、**而且值得信賴**的遊戲自動化。

- **從錄影到草稿。** 錄下你玩一輪，agent 把錄影轉成腳本草稿：有哪些畫面、哪些步驟，
  以及它對你決策方式的推測。你在視覺化面板上確認或修正。
- **用節點組成。** 腳本是一張遊戲狀態圖，每個狀態由節點組成，例如讀數值、掃清單、
  挑最好的、執行動作。你組合和設定節點，而不是寫程式。
- **值得信賴。** 每個動作都基於確認過的辨識。遇到不認識的畫面時，腳本會停下來，
  在面板上變紅並說明原因，同時保留證據，讓你和 agent 一起除錯。
- **可以分享。** 腳本可以匯出給別人匯入，在點擊任何東西之前先檢查相容性。

第一階段支援網頁遊戲，視窗類遊戲之後加入。App 介面將提供英文、繁體中文、
簡體中文和日文。

## 適合誰

| | 做什麼 | 需要什麼 |
|---|---|---|
| **玩家** | 下載 App、匯入腳本、預覽圖譜、執行 | 只要 App |
| **腳本作者** | 在 VS Code 裡一邊看面板、一邊和自己的 coding agent 合作錄製、搭建、分享腳本 | clone 這個 repo；建議使用 [uv](https://docs.astral.sh/uv/) |
| **平台開發者** | 開發 PlayLikeMe 本身、貢獻節點 | clone 這個 repo；建議使用 uv，也支援 pip |

規劃中的作者流程：

```sh
uv sync
uv run playlikeme author
```

## 不做什麼

PlayLikeMe 只自動化一個人看著螢幕、用滑鼠和鍵盤就能做的事。它不會繞過反作弊、
不讀寫遊戲記憶體、不注入程式、不自動化玩家對戰（PvP），也不自動化真錢交易。
自動化遊戲可能違反遊戲的服務條款，這個決定由你自己做。

## 文件

文件以英文撰寫：

- [docs/vision.md](docs/vision.md)：目標、非目標、成功標準、里程碑
- [docs/design.md](docs/design.md)：運作方式
- [docs/lessons.md](docs/lessons.md)：形塑這個設計的失敗經驗
- [CLAUDE.md](CLAUDE.md)：平台開發的工作守則

## 授權

GPL-3.0-or-later，見 [LICENSE](LICENSE)。腳本模型和部分引擎改寫自
[Klick'r (Smart AutoClicker)](https://github.com/Nain57/Smart-AutoClicker)，
同樣採用 GPL-3.0-or-later，詳見 [NOTICE.md](NOTICE.md)。
