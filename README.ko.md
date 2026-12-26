<div align="center">

<img src="assets/icon/icon.svg" alt="PlayLikeMe 로고" width="72" height="72" />

# PlayLikeMe

**게임하는 모습을 녹화하면 PlayLikeMe가 당신처럼 플레이하는 법을 배웁니다.**

![Status](https://img.shields.io/badge/status-in%20development-orange)
![Phase 1](https://img.shields.io/badge/phase%201-browser%20games%20(CDP)-4285F4?logo=googlechrome&logoColor=white)
![Python](https://img.shields.io/badge/python-uv-3776AB?logo=python&logoColor=white)
![MCP](https://img.shields.io/badge/agent-MCP-8A2BE2)
![UI](https://img.shields.io/badge/UI-EN%20%C2%B7%20%E7%B9%81%E4%B8%AD%20%C2%B7%20%E7%AE%80%E4%B8%AD%20%C2%B7%20%E6%97%A5%E6%9C%AC%E8%AA%9E%20%C2%B7%20%ED%95%9C%EA%B5%AD%EC%96%B4-informational)
![License](https://img.shields.io/badge/license-GPL--3.0--or--later-blue)

[English](README.md) · [日本語](README.ja.md) · [繁體中文](README.zh-TW.md) · [简体中文](README.zh-CN.md) · **한국어**

</div>

---

PlayLikeMe는 화면을 통해 게임을 자동화하는 도구입니다. 플레이를 녹화하면 에이전트가 이를 시나리오로 만들고, 당신은 패널에서 확인하고 조정합니다. 시나리오는 직접 짠 코드가 아니라 노드로 구성되며, 화면에서 확실하게 인식한 것에만 반응합니다. 모르는 것을 보면 멈추고 그 이유를 알려 줍니다.

<div align="center">

<img src="assets/demo/panel.gif" alt="패널에서 기록된 실행을 한 단계씩 보는 모습: 상태 그래프, 상태 안의 규칙, 모르는 화면을 에이전트에게 넘기기" width="960" />

<sub>패널에서 기록된 실행을 한 단계씩 보는 모습입니다. 게임이 어떤 상태였는지, 각 동작이 무엇으로 결정됐는지 볼 수 있습니다. 마지막에는 모르는 화면에서 멈추고, 그대로 에이전트에게 넘길 수 있습니다.</sub>

</div>

> [!NOTE]
> PlayLikeMe는 개발 중이며 아직 릴리스가 없습니다. 이 페이지에는 아직 계획 중인 기능도 포함되어 있습니다. 마일스톤은 [docs/vision.md](docs/vision.md)를 참고하세요.

## ✨ 기능

- **녹화에서 시작합니다.** 에이전트가 화면, 단계, 당신의 선택에 대한 추측을 초안으로 만듭니다. 당신은 확인하거나 바로잡습니다.
- **직접 미세 조정할 수 있습니다.** 시나리오는 에이전트가 만들고, 당신은 그 자리에서 다듬습니다. 게임 화면에 상자를 다시 그리고, 값을 바꾸고, 규칙을 켜거나 끄고, 저장하기 전에 노드 하나만 테스트할 수 있습니다. 마일스톤 1에서 제공할 예정입니다.
- **코드 대신 노드.** 시나리오는 게임 상태의 그래프입니다. 각 상태는 숫자 읽기, 목록 훑기, 가장 좋은 선택지 고르기 같은 노드를 사용하며, 당신은 매개변수를 설정합니다.
- **확실하게 일치할 때만 동작합니다.** 모든 클릭은 신뢰할 수 있는 감지에 근거합니다. 무언가를 찾지 못하면 시나리오는 알 수 없는 것으로 처리하고 추측하지 않습니다.
- **이유를 남기고 멈춥니다.** 알 수 없는 화면을 만나면 시나리오가 일시정지하고, 패널에 빨간색으로 표시하며, 프레임을 저장합니다. 거기서 바로 에이전트에게 넘겨 디버그할 수 있습니다.
- **샘플에서 얻는 임계값.** 에이전트가 좋은 샘플과 나쁜 샘플로 일치 임계값을 계산하므로 숫자를 직접 조정할 필요가 없습니다.
- **여러 시나리오를 동시에.** 시나리오들이 우선순위를 두고 하나의 게임 창을 함께 쓸 수 있어, 시간제한 이벤트가 먼저 실행되고 나머지는 그 뒤에 재개됩니다.
- **시나리오 공유.** 내보낸 시나리오에는 데이터만 들어 있습니다. 가져올 때는 당신의 환경과 맞는지 검사하고, 처음에는 관찰 전용 모드로 실행합니다.
- **버전 기록.** 변경마다 누가 왜 했는지 기록되며 롤백할 수 있습니다.
- **다섯 가지 UI 언어.** 영어, 중국어 번체, 중국어 간체, 일본어, 한국어.

---

## 🖥️ 로컬 엔진

`playlikeme serve`는 패널과 에이전트가 함께 쓰는 로컬 엔진 하나를 시작합니다. `127.0.0.1`에서만 수신하며(기본 포트 47615, `--port`로 변경), 상태(토큰, 설정, 인계 대기열, 로그)는 작업 공간 폴더(`--workspace`)에 보관합니다. 엔진이 쓰는 모든 것은 앱 자신의 폴더에 남습니다. 이 저장소의 클론에서 실행하면 그 폴더는 클론입니다(클론의 `workspace/`와 `scenarios/`는 둘 다 git이 추적하지 않으며, `panel/dist`에 빌드된 패널도 제공합니다). 정식 앱에서는 설치된 폴더입니다. 사용자 데이터 폴더에는 아무것도 쓰지 않으며, 디버그용 Chrome의 프로필은 `workspace/chrome-profile/`입니다. 각 시나리오의 실행 기록은 그 시나리오 자신의 폴더(`runs/<run>/`, 각각 로그, 프레임, 인시던트를 가짐)에, 이 컴퓨터가 그 시나리오를 위해 보관하는 것(여러분의 마크 포함)은 `.plm/`에 있으며, 시나리오의 git은 이를 버전에 넣지 않습니다. 이전 배치의 폴더나 이전 버전이 사용자 데이터 폴더에 둔 작업 공간은 처음 시작할 때 이 배치로 옮겨집니다. `--workspace`, `--scenarios`, `--ui-dir`로 다른 폴더를 지정할 수 있습니다. 세션 토큰이 담긴 패널 URL(토큰은 쿠키로 교환되며, 같은 토큰이 MCP bearer로도 쓰입니다)과 MCP 주소를 출력합니다. 토큰은 작업 공간의 `token` 파일에 저장되어 다시 시작해도 그대로이므로, 에이전트의 MCP 설정은 계속 동작합니다(파일을 지우면 다음에 시작할 때 새 토큰이 만들어집니다). 같은 작업 공간에서 `serve`를 한 번 더 실행하면 거부하고 실행 중인 주소를 알려 줍니다. Ctrl+C로 종료합니다. git 2.40 이상이 필요합니다.

## 👥 누구를 위한 것인가

| | 하는 일 | 필요한 것 |
| :--- | :--- | :--- |
| 🎮 **플레이어** | 시나리오를 가져와 그래프를 살펴보고 실행 | 앱 |
| ✍️ **시나리오 작성자** | 자신의 코딩 에이전트와 함께 시나리오를 녹화, 제작, 공유 | 이 저장소의 클론, [git](https://git-scm.com/) 2.40 이상, [uv](https://docs.astral.sh/uv/), [Node.js](https://nodejs.org/) 20.19 이상 또는 22.12 이상, [pnpm](https://pnpm.io/) 9 이상, Chrome |
| 🛠️ **플랫폼 개발자** | PlayLikeMe를 개발하고 노드를 기여 | 위와 같음. 패널 테스트에는 Node.js 22.22 이상 또는 24.15 이상 |

---

## 🚀 빠른 시작 (예정)

### 🎮 공유받은 시나리오 실행

1. 최신 PlayLikeMe 릴리스를 내려받습니다.
2. 시나리오 파일을 앱에 끌어다 놓습니다.
3. 그래프, 되돌릴 수 없는 동작, 매개변수를 살펴봅니다.
4. 실행합니다. 첫 실행은 관찰 전용 모드와 안전 모드를 거칩니다.

> [!WARNING]
> 게임 창은 실행을 시작했을 때의 크기를 유지하고, 페이지 확대/축소는 건드리지 마세요. 시나리오는 픽셀로 게임을 인식하므로, 실행 중에 창 크기를 바꾸거나 페이지를 확대/축소하면(Ctrl + / Ctrl -) 감지에 실패하고 시나리오가 멈춥니다. 알아야 할 화면에서 멈추거나 게임 화면의 크기가 다르다고 나오면 먼저 창 크기를 확인하세요. 이전 크기로 되돌리고 Ctrl+0으로 확대/축소를 초기화한 뒤 계속합니다.

### ✍️ 시나리오 만들기

```bash
git clone https://github.com/whats2000/PlayLikeMe.git
cd PlayLikeMe
uv sync
pnpm -C panel install
pnpm -C panel build
uv run playlikeme serve
```

마지막 명령은 엔진을 시작하고 패널 URL을 출력합니다. VS Code에서 클론을 열고, VS Code의 내장 브라우저로 URL을 연 다음, 코딩 에이전트의 채팅을 그 옆에 두세요. 시나리오는 클론의 `scenarios/` 폴더에 있으며, 각각이 별도의 git 저장소입니다. `serve`는 Claude Code, VS Code, Codex, Gemini CLI, Cursor의 MCP 설정도 클론에 써 두므로 에이전트가 바로 패널을 쓸 수 있습니다. 처음에는 서버 승인을 요청합니다. 패널에서 에이전트에게 넘긴 것은 에이전트의 받은편지함에 들어갑니다. 에이전트 채팅에 `/plm-inbox`를 입력하면 지금 처리하고, `/plm-inbox watch`를 입력하면 넘길 때마다 바로 받아 갑니다.

### 🛠️ 플랫폼 개발하기

```bash
uv sync
uv run pytest
pnpm -C panel install
pnpm -C panel test
```

기여하기 전에 [AGENTS.md](AGENTS.md)를 읽어 주세요.

---

## 🗺️ 아키텍처

```mermaid
flowchart LR
    rec[녹화] --> agent[코딩 에이전트<br/>MCP 경유]
    agent --> draft[시나리오 초안]
    draft --> panel[패널]

    subgraph daemon[엔진]
        sched[스케줄러] --> runner[러너]
        runner --> states[상태 그래프]
        states --> nodes[노드]
        nodes --> backend[백엔드]
    end

    panel -- 실행 --> sched
    backend -- CDP --> game[Chrome의 게임]
    runner -. 상태와 인시던트 .-> panel
    panel -. 에이전트와 디버그 .-> agent
```

- **백엔드**는 게임을 보고 조작합니다. 1단계에서는 브라우저 게임에 CDP를 사용합니다.
- **노드**는 조건, 읽기, 동작입니다. 내장 노드와 기여받은 노드는 같은 프로토콜을 사용합니다.
- **러너**는 각 시나리오를 상태 머신으로 실행하고, **스케줄러**는 어느 시나리오가 입력을 가질지 정합니다.
- **패널**과 **에이전트**는 같은 상태와 근거를 읽습니다.

---

## 📍 진행 상황

| 마일스톤 | 범위 | 상태 |
| :--- | :--- | :---: |
| 1. 엔진 | 노드 프로토콜, 핵심 노드, CDP 백엔드, 러너, 인시던트, 시나리오를 실행하고 살펴보고 미세 조정하는 작성자 패널, MCP | 🟡 진행 중 |
| 2. 녹화 기반 작성 | 녹화기, 프레임에서 상태 추출, 에이전트 초안 | ⚪ |
| 3. 여러 시나리오 | 우선순위, 선점, 재개 | ⚪ |
| 4. 플레이어 | 데스크톱 앱, 플레이어 모드, 공유 | ⚪ |
| 이후 | 완전한 노드 편집기(녹화 기능이 성숙한 뒤 필요할 때만), 실행 중 보정, 네이티브 창, Android 에뮬레이터 | ⚪ |

---

## 🚫 다루지 않는 것

PlayLikeMe는 화면, 마우스, 키보드를 통해서만 동작합니다. 안티치트를 우회하거나, 게임 메모리를 읽고 쓰거나, 코드를 주입하거나, PvP를 자동화하거나, 현금 거래를 자동화하지 않습니다. 게임 자동화는 해당 게임의 이용 약관에 위배될 수 있으며, 그 판단은 사용자의 몫입니다.

---

## 📖 문서

- [비전](docs/vision.md): 목표, 비목표, 마일스톤
- [설계](docs/design.md): 동작 원리
- [교훈](docs/lessons.md): 설계에 영향을 준 문제들
- [CLAUDE.md](CLAUDE.md): 플랫폼 개발 규칙

---

## 🙏 감사의 말

- [Klick'r (Smart AutoClicker)](https://github.com/Nain57/Smart-AutoClicker): 시나리오 모델과 엔진 일부는 이 프로젝트를 바탕으로 했으며, 아이콘 스타일도 따랐습니다. [NOTICE.md](NOTICE.md)를 참고하세요.
- [ComfyUI](https://github.com/comfyanonymous/ComfyUI): 노드 연결 방식과 노드 생태계에 영감을 주었습니다.

---

## 📚 인용

```bibtex
@software{playlikeme,
  author = {whats2000},
  title  = {{PlayLikeMe}},
  year   = {2026},
  url    = {https://github.com/whats2000/PlayLikeMe}
}
```

---

## 📄 라이선스

[GPL-3.0-or-later](LICENSE). © 2026 whats2000. Klick'r에서 가져와 고친 코드는 같은 라이선스에 따라 © Kevin Buzeau입니다. [NOTICE.md](NOTICE.md)를 참고하세요.
