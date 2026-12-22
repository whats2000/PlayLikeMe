<div align="center">

<img src="assets/icon/icon.svg" alt="PlayLikeMe logo" width="72" height="72" />

# PlayLikeMe

**ゲームのプレイを録画すると、PlayLikeMe があなたと同じようにプレイできるようになります。**

![Status](https://img.shields.io/badge/status-in%20development-orange)
![Phase 1](https://img.shields.io/badge/phase%201-browser%20games%20(CDP)-4285F4?logo=googlechrome&logoColor=white)
![Python](https://img.shields.io/badge/python-uv-3776AB?logo=python&logoColor=white)
![MCP](https://img.shields.io/badge/agent-MCP-8A2BE2)
![UI](https://img.shields.io/badge/UI-EN%20%C2%B7%20%E7%B9%81%E4%B8%AD%20%C2%B7%20%E7%AE%80%E4%B8%AD%20%C2%B7%20%E6%97%A5%E6%9C%AC%E8%AA%9E%20%C2%B7%20%ED%95%9C%EA%B5%AD%EC%96%B4-informational)
![License](https://img.shields.io/badge/license-GPL--3.0--or--later-blue)

[English](README.md) · **日本語** · [繁體中文](README.zh-TW.md) · [简体中文](README.zh-CN.md) · [한국어](README.ko.md)

</div>

---

PlayLikeMe は、画面を通してゲームを操作する自動化ツールです。プレイを 1 回録画すると、エージェントがそれをシナリオにまとめ、あなたはパネルで確認・調整します。シナリオは専用のコードではなくノードで組み立てます。画面上ではっきり認識できたものにだけ反応し、知らない画面に出会うと停止して理由を伝えます。

> [!NOTE]
> 現在は開発中で、リリースはまだありません。ここには予定中の機能も含まれています。マイルストーンは [docs/vision.md](docs/vision.md) を参照してください。

## ✨ 機能

- **録画から始める。** エージェントが録画から画面、手順、あなたの選び方についての推測をまとめ、あなたが確認・修正します。
- **手で微調整できる。** シナリオはエージェントが作り、あなたはその場で微調整します。ゲーム画面の枠を引き直す、値を変える、ルールのオン・オフを切り替える、保存前にノードを 1 つだけテストする、といった操作です。マイルストーン 1 で対応予定です。
- **コードではなくノード。** シナリオはゲーム状態のグラフです。各状態は数値の読み取り、リストの走査、最適な選択肢の選択などのノードで構成され、パラメーターを設定するだけです。
- **はっきり認識できたときだけ操作。** クリックはすべて確かな検出結果に基づきます。見つからないものは不明として扱い、推測はしません。
- **止まるときは理由を示す。** 知らない画面ではシナリオが一時停止し、パネル上で赤く表示して画面を保存します。そのまま自分のエージェントにデバッグを任せられます。
- **しきい値はサンプルから。** エージェントが正しいサンプルと誤ったサンプルからしきい値を求めるので、手で数値を調整する必要はありません。
- **複数のシナリオを同時に。** 1 つのゲームウィンドウで優先度付きの複数シナリオを動かせます。期間限定イベントを先に実行し、他のシナリオはその後に再開します。
- **シナリオの共有。** エクスポートしたシナリオにはデータしか含まれません。インポート時は環境との照合を行い、最初は観察のみで実行します。
- **バージョン履歴。** 変更ごとに誰がなぜ変えたかを記録し、元に戻すこともできます。
- **5 つの UI 言語。** 英語、繁体字中国語、簡体字中国語、日本語、韓国語。

---

## 🖥️ ローカルエンジン

`playlikeme serve` は、パネルとエージェントが共有するローカルエンジンを 1 つ起動します。`127.0.0.1` だけで待ち受け（既定のポートは 47615、`--port` で変更）、状態（トークン、設定、引き継ぎキュー、ログ）はワークスペースフォルダー（`--workspace`）に保存します。このリポジトリの clone から実行すると、ワークスペースは clone の `workspace/`（git の対象外）になり、clone の `scenarios/` を読み込み、`panel/dist` にビルドされたパネルを配信します。それ以外では、ワークスペースはユーザーデータフォルダーの `PlayLikeMe` で、シナリオはその中の `scenarios/` から読み込みます。各シナリオの実行記録とインシデントはそのシナリオ自身のフォルダー（`runs/`、`incidents/`、このコンピューターがそのシナリオのために保持するものを置く `.plm/`）にあり、シナリオの git がバージョンに含めることはありません。以前の配置のワークスペースは、最初の起動時にそれらをそこへ移します。`--scenarios` と `--ui-dir` で別のフォルダーを指定できます。起動すると、セッショントークン付きのパネル URL（トークンは cookie に交換され、同じトークンが MCP の bearer にもなります）と MCP のアドレスを表示します。トークンはワークスペースの `token` ファイルに保存され、再起動しても変わらないので、エージェントの MCP 設定はそのまま使えます（ファイルを削除すると、次の起動時に新しいトークンが作られます）。同じワークスペースで `serve` をもう一度実行すると拒否され、実行中のアドレスが表示されます。Ctrl+C で停止します。git 2.40 以降が必要です。

## 👥 対象ユーザー

| | すること | 必要なもの |
| :--- | :--- | :--- |
| 🎮 **プレイヤー** | シナリオをインポートし、グラフを確認して実行する | アプリ |
| ✍️ **シナリオ作成者** | 自分のコーディングエージェントと一緒にシナリオを録画・作成・共有する | このリポジトリの clone、[git](https://git-scm.com/) 2.40 以降、[uv](https://docs.astral.sh/uv/)、[Node.js](https://nodejs.org/) 20.19 以降または 22.12 以降、[pnpm](https://pnpm.io/) 9 以降、Chrome |
| 🛠️ **プラットフォーム開発者** | PlayLikeMe の開発とノードの貢献 | 同じもの。パネルのテストには Node.js 22.22 以降または 24.15 以降 |

---

## 🚀 クイックスタート（予定）

### 🎮 共有されたシナリオを実行する

1. PlayLikeMe の最新リリースをダウンロードします。
2. シナリオファイルをアプリにドラッグします。
3. グラフ、元に戻せない操作、パラメーターを確認します。
4. 実行します。初回は観察のみモードとセーフモードを経由します。

> [!WARNING]
> シナリオの実行中は、ゲームウィンドウのサイズを変えたり、ページを拡大・縮小したりしないでください。シナリオは画面のピクセルでゲームを認識するため、実行中にウィンドウのサイズを変えたりページを拡大・縮小（Ctrl + / Ctrl -）したりすると認識に失敗し、シナリオが停止します。知っているはずの画面で止まったときや、ゲーム画面のサイズが違うと表示されたときは、まずウィンドウのサイズを確認してください。元のサイズに戻し、Ctrl+0 で拡大率をリセットしてから続行してください。

### ✍️ シナリオを作る

```bash
git clone https://github.com/whats2000/PlayLikeMe.git
cd PlayLikeMe
uv sync
pnpm -C panel install
pnpm -C panel build
uv run playlikeme serve
```

最後のコマンドでエンジンが起動し、パネルの URL が表示されます。clone を VS Code で開き、URL を VS Code の内蔵ブラウザで開いて、隣にコーディングエージェントのチャットを置きます。シナリオは clone の `scenarios/` フォルダーに置かれ、それぞれが独立した git リポジトリです。`serve` は Claude Code、VS Code、Codex、Gemini CLI、Cursor の MCP 設定も clone に書き込むので、エージェントはすぐにパネルを使えます。初回はサーバーの承認を求められます。

### 🛠️ プラットフォームを開発する

```bash
uv sync
uv run pytest
pnpm -C panel install
pnpm -C panel test
```

貢献する前に [AGENTS.md](AGENTS.md) を読んでください。

---

## 🗺️ アーキテクチャ

```mermaid
flowchart LR
    rec[録画] --> agent[コーディングエージェント<br/>MCP 経由]
    agent --> draft[シナリオの下書き]
    draft --> panel[パネル]

    subgraph daemon[エンジン]
        sched[Scheduler] --> runner[Runner]
        runner --> states[状態グラフ]
        states --> nodes[ノード]
        nodes --> backend[Backend]
    end

    panel -- 実行 --> sched
    backend -- CDP --> game[Chrome 上のゲーム]
    runner -. 状態とインシデント .-> panel
    panel -. エージェントでデバッグ .-> agent
```

- **Backend** はゲームを見て操作します。フェーズ 1 では CDP でブラウザゲームに対応します。
- **ノード** は条件、読み取り、操作です。組み込みノードと貢献されたノードは同じプロトコルを使います。
- **Runner** は各シナリオを状態機械として実行し、**Scheduler** がどのシナリオが操作するかを決めます。
- **パネル** と **エージェント** は同じ状態と証拠を見ます。

---

## 📍 進捗

| マイルストーン | 範囲 | 状態 |
| :--- | :--- | :---: |
| 1. エンジン | ノードプロトコル、コアノード、CDP バックエンド、runner、インシデント記録、シナリオの実行・確認・微調整ができる作成者パネル、MCP | 🟡 進行中 |
| 2. 録画による作成支援 | レコーダー、画面からの状態分割、エージェントの下書き | ⚪ |
| 3. 複数シナリオ | 優先度、割り込み、再開 | ⚪ |
| 4. プレイヤー | デスクトップアプリ、プレイヤーモード、共有 | ⚪ |
| 今後 | 本格的なノードエディター（録画機能の成熟後、必要とされる場合のみ）、実行中の修正、ウィンドウ型ゲーム、Android エミュレーター | ⚪ |

---

## 🚫 対象外

PlayLikeMe は画面、マウス、キーボードだけを使います。アンチチートの回避、ゲームメモリの読み書き、コードの注入、PvP の自動化、リアルマネー取引の自動化は行いません。ゲームの自動化は利用規約に反する場合があるため、ご自身で判断してください。

---

## 📖 ドキュメント

ドキュメントは英語です：

- [Vision](docs/vision.md)：目標、対象外、マイルストーン
- [Design](docs/design.md)：仕組み
- [Lessons](docs/lessons.md)：設計に影響した問題
- [CLAUDE.md](CLAUDE.md)：プラットフォーム開発のルール

---

## 🙏 謝辞

- [Klick'r (Smart AutoClicker)](https://github.com/Nain57/Smart-AutoClicker)：シナリオモデルとエンジンの一部はこれを改変したもので、アイコンのスタイルも参考にしています。[NOTICE.md](NOTICE.md) を参照してください。
- [ComfyUI](https://github.com/comfyanonymous/ComfyUI)：ノード接続とノードエコシステムの参考。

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

## 📄 ライセンス

[GPL-3.0-or-later](LICENSE)。© 2026 whats2000。Klick'r から改変したコードは © Kevin Buzeau で、同じライセンスです。[NOTICE.md](NOTICE.md) を参照してください。
