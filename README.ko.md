<div align="center">

<img src="apps/desktop/build/icon.png" alt="DirectCut Logo" width="108" />

# DirectCut

**오픈소스 · 로컬 퍼스트 통합 AI 영상 제작 · 전용 음악 스튜디오 & 4K60 전문 NLE 단일 데스크톱 앱 —— 9단계 워크벤치(`Ctrl+1–9`), `v3.1.0` 실전 배치 편집·이중언어 애니메이션·3D 해설 12대 업그레이드(`#153 apply_timeline_blueprint` 단일 선언형 블루프린트 + 독립 이중언어/ASS 자막 + Windows 비-ASCII 경로 자동 스테이징, `#154 align_script_to_audio` 대본 강제 정렬 & 프레임 무음 트림, 44종 CC0 오디오[14종 코미디 SFX + `place_batch` + `bgm_duck_db`], 얼굴 회피 그라데이션 커버 & `1440×1440` 플래시카드, 루프백 MCP 자동 세션 갱신, `verify_export_qa` 3D/애니 프로파일 + 모바일 UI 세이프존 + `.srt` 대본 대조, `set_transform` 풀클립 줌 & 블랙 보더 클램프, 무점프 `color_only` 자막 & 32종 팩, `--mcp-serve --ready-file --keep-alive` & `add_clip(path)` 원스텝 삽입, 원클릭 `release_vram`), 감독급 멀티 Agent 크루, 소비자 6G+ GPU 소규모 크루, 엑스트라 캐스팅 스튜디오(`#147`), 비트 온셋 드럼 락 컷(`#27`) & 산업 납품 팩(`#148`), 전용 음악 제작 페이지(`Ctrl+7`), AI MV 엔진(`#142–145`), OFL 본고딕/본명조 SC 폰트 관리자(`#146`), 5D 포렌식 QA, 로컬 보이스·성문 스튜디오, 154개 통합 MCP(`:47920` · `?compact=1` -58.1% 토큰 절감), 외부 Tela `v0.6.1` 전체 모델 지원, C++20 & WebGPU 4K 145+ FPS(캐시 338+ FPS), 통합 단일 `.dcut` v2 컨테이너.**

[![Version v3.1.0](https://img.shields.io/badge/Version-v3.1.0-ff4a1c?style=for-the-badge&logo=github)](https://github.com/superfang-119/DirectCut/releases/tag/v3.1.0)
[![Windows x64](https://img.shields.io/badge/Download-Windows%20x64-0078d6?style=for-the-badge&logo=windows)](https://github.com/superfang-119/DirectCut/releases/tag/v3.1.0)
[![MCP Tools 154/154](https://img.shields.io/badge/MCP%20Tools-154%2F154%20(5%20Groups)-10b981?style=for-the-badge)](#mcp-154-ko)
[![9-Stage Unified App](https://img.shields.io/badge/Workflow-9--Stage%20Video%20%2B%20Music%20%2B%20NLE-f59e0b?style=for-the-badge)](#why-ko)
[![4K GPU 145 FPS](https://img.shields.io/badge/4K%20GPU-145.4%20FPS%20%7C%20338.4%20Cached-8b5cf6?style=for-the-badge)](#benchmarks-ko)
[![License GPLv3 OR Commercial](https://img.shields.io/badge/License-GPLv3%20%2F%20Commercial-3b82f6?style=for-the-badge)](LICENSE)

[![Cross-Platform CI](https://github.com/superfang-119/DirectCut/actions/workflows/ci-cross-platform.yml/badge.svg)](https://github.com/superfang-119/DirectCut/actions/workflows/ci-cross-platform.yml)

[v3.1.0 다운로드](https://github.com/superfang-119/DirectCut/releases/tag/v3.1.0) ·
[로컬 AI 제작 활성화 (Tela)](#tela-ai-production-ko) ·
[AI 편집 데모](#demo-ko) ·
[30초 빠른 시작 (154 MCP)](#quickstart-ko) ·
[주요 기능](#capabilities-ko) ·
[v3.1.0 벤치마크](#benchmarks-ko) ·
[FAQ](#faq-ko) ·
[English](README.md) ·
[简体中文](README.zh-CN.md) ·
[日本語](README.ja.md)

<br />

<img src="docs/assets/hero-workspace.jpg" alt="DirectCut v3.1.0 통합 9단계 AI 영상·음악 제작 & 4K60 NLE 데스크톱 스튜디오 —— 실시간 WebGPU 프리뷰, 리소스 독, 속성 인스펙터, 마그네틱 멀티 타임라인 및 154개 MCP 도구 제어" width="100%" />

<sub><em>DirectCut v3.1.0은 AI 제작 · 전용 이미지／비디오／보이스／음악 워크벤치 · 4K60 비선형 편집을 하나의 앱으로 통합했습니다: 9개 작업 페이지(<code>Ctrl+1–9</code>, <code>Alt+0</code> 비디오 페이지), 단일 <code>:47920</code> MCP(154도구 / 5그룹 / 9 Resources / 14 별칭), 제로 오버헤드 편집 전용 모드를 제공합니다.</em></sub>

</div>

---

<a id="why-ko"></a>

## ✨ 왜 DirectCut `v3.1.0`인가요?

캐릭터 카드, 엑스트라 군상, 무한 캔버스 DAG, AI 이미지·영상·음악 생성, 립싱크, 업스케일링, 그리고 프레임 정밀 타임라인 편집이 서로 단절된 스크립트나 값비싼 클라우드 구독 플랫폼에 흩어져 있으면 제작 흐름이 끊깁니다. **DirectCut `v3.1.0`**은 **풀스택 AI 영상 제작 · 멀티 Agent 크루 협업 · 전용 음악 스튜디오 · 4K60 비선형 편집**을 **단일 오픈소스 · 로컬 퍼스트 데스크톱 애플리케이션**으로 결합하여 **C++20 + `wgpu-native` + FFmpeg 9.1 LGPL + DirectML ONNX** 및 선택형 외부 **Tela**·로컬 오디오 엔진 관리를 한 창에서 제공합니다:

- 🚀 **`v3.1.0` 신규 · 실전 배치 편집·이중언어 애니메이션·3D 해설 12대 업그레이드(`DC-F33 ～ DC-F44`)**: `#153 apply_timeline_blueprint` 단일 선언형 블루프린트 + 독립 이중언어/ASS 자막 & Windows 비-ASCII 경로 자동 스테이징, `#154 align_script_to_audio` 대본 강제 정렬 & 프레임 무음 트림, 44종 CC0 오디오(14종 코미디 SFX + `place_batch` + `bgm_duck_db`), 얼굴 회피 그라데이션 커버 & `1440×1440` 플래시카드, 루프백 MCP 자동 세션 갱신, `verify_export_qa` 3D/애니 프로파일 + 모바일 UI 3색 세이프존 + `.srt` 대본 대조, `set_transform` 풀클립 줌 & 블랙 보더 클램프, 무점프 `color_only` 자막(32종 팩), `--mcp-serve --ready-file --keep-alive` & `add_clip(path)` 원스텝 삽입, 및 `manage_engine(action="release_vram")` 원클릭 VRAM 해제를 지원합니다.
- 🎬 **통합 9단계 워크벤치(`Ctrl+1–9`) + 감독급 멀티 Agent 크루 + 6G+ GPU 소규모 크루 8대 보강**:
  - **감독급 멀티 Agent 크루(`#138/#139` · 도구 수 0 증가)**: 일시정지 프레임 벡터 주석(사각형/타원/화살표) + 정규화 ROI 및 사용자 지정 PNG 폴더, 실행 중 자동 대기열 + 원클릭 **「대기열 모두 병합」**, 실제 CLI `session_id` 이어받기(`claude --resume` / `codex exec resume`) + 턴 요약 카드, 통합 **`Needs You` 수신함**(`Ctrl+F` 필터 + 인라인 답변으로 즉시 재개), 글로벌+프로젝트 2계층 평문 **`CREW_MEMORY.md`** 승인 게이트.
  - **6G+ 소비자 GPU 소규모 크루 8대 실기 보강**: Windows `.cmd`/`.bat` 제로 `EINVAL` 런처(로컬 CLI 8/8 실측), `?groups=` `-32003 GROUP_SCOPE_DENIED` 서버 강제 차단 & CLI 자동 바인딩, 중문 Windows `PROGRAMFILES` 자동 제거, **4단계 VRAM 프리셋(`6G–8G` / `12G–16G` / `24G` / `32G+`)**(`--spill-dir` + 양자화 VAE `int8:bf16` + 드래프트 전용 `--spectral on`), 번들거림/역광 프롬프트 정화, `<=1024px` 16px 정렬 참조 자동 리사이즈 캐시, 원클릭 **3데스크 크루** + `Ctrl+Shift+J` 퍼지 전환, 크로스 프로세스 OS 원자 GPU 락 파일(`~/.directcut/gpu_serial.lock`).
  - **9개 작업 페이지**: ① 홈 · ② 에셋 · ③ 제작(React Flow 캔버스 + 스토리보드 서브모드) · ④ 이미지 · ⑤ 비디오(`Alt+0`) · ⑥ 편집(4K60 NLE) · ⑦ 음악 · ⑧ 보이스 · ⑨ 납품. 단축키: `Ctrl+1` 홈, `Ctrl+2` 에셋, `Ctrl+3` 제작, `Ctrl+4` 스토리보드, `Ctrl+5` 편집, `Ctrl+6` 납품, `Ctrl+7` 음악, `Ctrl+8` 보이스, `Ctrl+9` 이미지, `Alt+0` 비디오. **편집 전용 모드**는 시작 시 **Tela 탐지 0회**를 보장합니다.
- 🤖 **통합 154도구 SSOT MCP(`:47920` · `?compact=1` -58.1% · 5대 그룹 · 9 Resources · 14 별칭)**: Streamable HTTP / Stdio 통합(`edit` 62 / `studio` 47 / `media` 13 / `export` 8 / `system` 24, 기본 Edit-Only **`107`** 도구), **`?compact=1`**로 `tools/list` JSON을 **`251.5 KB → 105.3 KB`**로 압축, `Ctrl+K`+`Ctrl+Shift+J`+`>` Magic AI, `?draft=` 샌드박스 및 양 엔진 원자적 롤백을 지원합니다(`called=154/154 missing=none`).
- ⚡ **4K 145+ FPS WebGPU · 락프리 60Hz 재생 · DirectML AI · 선언형 패키지**: 상주 GPU 캐시 **`338.39 fps`**, `ETag/304` 비동기 캐시 및 RAF/Memo 최적화로 60Hz 부드러운 재생, SPSC 내보내기 **`348.90 fps`**, **DirectML GPU ONNX**(SlimSAM-77 `20.74×` · Spleeter `3.39×` · Kokoro TTS · 보이스 클로닝 · SenseVoice · Silero-VAD · MODNet) 및 12종 선언형 WGSL 이펙트·전환 패키지를 제공합니다.
- 🧭 **작업 중심 제작·납품 루프**: 9개 작업 페이지에 통합 에셋 라이브러리, 공유 사전 점검·작업 센터, Take A/B 비교, 다중 선택 인스펙터, 독립 생성 기록 및 용도별 QA 복구 미리보기를 제공합니다.
- 🎨 **React Flow 캔버스, 인라인 멘션 및 복구 센터**: 제어된 React Flow 그래프, 원자적 엣지 재연결과 서브그래프 복사, 안정적인 ID와 `@[이름]` 텍스트 호환을 유지하는 Lexical `@` 참조, 프롬프트 지우기·우클릭 붙여넣기, 중복 제거 이미지 일괄 배치와 한 번의 Undo, 공유 오류 카테고리별 복구 그룹과 그룹 재시도.
- 🚀 **전용 제작 워크벤치 + Tela `v0.6.1`**: 독립 이미지·비디오·보이스 페이지, 전역 엔진 설정, SQLite 생성 기록, 모델 상주 및 자동 언로드, CUDA `cu128`／`cu134` 추천, 무손실 잠재 공간 이어하기, 캐릭터 일관성 잠금, 포즈·참조 워크플로 및 역사 영상 제작을 지원합니다.
- 💬 **자막 및 JianYing 프로젝트 호환**: 실제 단어별 타이밍·부분 스타일, 32종 자막 팩(무점프 `color_only` & `us_shorts_static` 포함), 剪映／CapCut 평문·암호화 프로젝트 가져오기·내보내기, 소스 경로 복원, 원자적 쓰기, 구조화된 호환 보고서와 `.dcut`／`.room`／`.dstudio` 무손실 왕복을 제공합니다.
- ⚡ **MCP·역방향 디코딩 가속**: `list_media` **`10.567 → 2.273 ms(-78.5%)`**, 16방향 워크스페이스 처리량 **`471.05 → 940.60 calls/s`**. `get_frame` 스냅숏 렌더링 중 전역 프로젝트 잠금을 해제하며, 4K 역순 디코딩은 **`23.10 → 31.26 fps(+35.3%)`**, GOP 캐시 상한은 512 MiB입니다.
- 🔄 **통합 단일 파일 `.dcut` v2 컨테이너 + `.room` / `.dstudio` 100% 무손실 호환**: `.dcut` v2(`v2.0.0` 도입, `v3.1.0` 완벽 호환) 단일 파일에 편집 `project`와 AI 제작 `studio`를 함께 저장하며 표준 `.room`([robbietilton/Editroom](https://github.com/robbietilton/Editroom)) 및 구버전 `.dstudio`와 완벽히 호환됩니다.

| 비교 항목 | 클라우드 AI 영상 SaaS | 기존 데스크톱 NLE | **DirectCut `v3.1.0`** |
|---|---|---|---|
| **워크플로 범위** | 파편화된 생성 · 약한 타임라인 | 편집 전용 · AI 제작 미지원 | **단일 앱: 9단계 AI 영상 + 음악 + 엑스트라 + 4K60 NLE** |
| **비용 및 개인정보** | 월 구독료 · 원본 클라우드 전송 | 영구 구매 또는 구독 · 로컬 | **GPLv3 오픈소스 · 100% 로컬 · 강제 가중치 번들 0** |
| **AI 제어 깊이** | 블랙박스 생성 · 미세 제어 어려움 | API 없음 또는 제한적 플러그인 | **154 / 154 SSOT MCP (5그룹 + 9 Resources) + `?draft=`** |
| **미리보기 및 렌더링** | 클라우드 대기열 지연 | 빠른 GPU · 폐쇄적 SDK | **C++20 + WebGPU (4K `145.4 fps` · 캐시 `338.4 fps`) + NVENC/AV1** |
| **프로젝트 호환성** | 플랫폼 종속 포맷 | 독점 바이너리 | **무손실 `.room` + `.dcut` + `.dstudio` + FCPXML 1.10** |

<a id="capcut-comparison-ko"></a>

### 剪映 프로페셔널 버전과 비교

剪映 공식 [기능 소개](https://www.capcut.cn/)와 [지원 기기 안내](https://www.capcut.cn/learning) 및 이 저장소에서 검증된 기능을 기준으로 합니다. 기능과 아키텍처 비교이며, 剪映과 같은 컴퓨터에서 성능을 측정하지는 않았습니다.

| 비교 항목 | 剪映 프로페셔널 버전 | **DirectCut `v3.1.0`** |
|---|---|---|
| **핵심定位** | 낮은 학습 비용의 일반 영상 제작, 성숙한 템플릿·소재·크로스 디바이스 생태계 | 로컬 우선의 프로그래밍 가능한 AI 제작, 정밀 편집 및 감사 가능한 납품 |
| **편집 경험** | 직관적 GUI와 풍부한 템플릿·필터·음악 소스로 빠른 제작 | 9개 작업 페이지, 공유 사전 점검·작업 센터 및 필요한 심층 제어 |
| **AI 제작 범위** | AI 생성, 뷰티·체형 보정, 화질 개선, 스마트 컷아웃, 색 보정, AI 프레임 보간 | 시나리오·스토리보드, 시리즈 에셋 일관성, Take 비교, 타임라인 생성, 음악·MV, QA 복구 루프 |
| **Agent 자동화** | 확인한 공식 기능 페이지에는 MCP 제어 인터페이스가 나와 있지 않음 | HTTP/Stdio의 154개 MCP 도구, 드래프트 샌드박스, 데스크별 권한, 편집·제작 통합 원자적 실행 취소 |
| **로컬 제어 및 개인정보** | 데스크톱 편집과 온라인 AI·플랫폼을 함께 사용하며 데이터 범위는 기능과 계정 설정에 따라 달라짐 | 모델 없이 로컬 편집 가능; 선택형 로컬 엔진·모델의 의존성, 비용, 권한 및 데이터 경계를 명시 |
| **개방성과 마이그레이션** | 상용 제품으로 자체 프로젝트 및 크로스 디바이스 생태계 제공 | GPL/상용 듀얼 라이선스, `.dcut`·`.room`·`.dstudio` 호환 및 FCPXML/FCP7/EDL/ZIP 낸볼내기 |
| **성능 근거** | 동일 소스·기기·낸볼내기 조건의 별도 측정 필요 | [MCP 벤치마크](docs/测试/65-DirectCut-MCP调用延迟与吞吐优化验收报告.md)와 [역방향 디코딩 A/B](docs/测试/64-DirectCut-倒放GOP缓存提速与全栈回归验收报告.md)는 DirectCut 자체 실측 결과 |

**빠른 범용 편집과 템플릿·크로스 디바이스 협업에는 剪映이 적합합니다. 반복 가능한 AI 제작, 외부 Agent 자동화, 로컬 제어와工程 감사에는 DirectCut이 적합합니다.**

기능 격차·우선순위·검수 조건은 [개발 대기 요구사항 목록](docs/需求/17-DirectCut-待开发功能与竞品差距需求清单.md)에서 관리합니다.

---

<a id="tela-ai-production-ko"></a>

## 🧠 로컬 AI 제작 활성화 (외부 Tela 엔진 및 모델 관리)

DirectCut `v3.1.0`은 **영상 편집**과 **대용량 생성형 AI 추론**을 구조적으로 분리합니다:

- **설치 파일에 Tela 바이너리(`BUSL-1.1`) 및 대용량 모델 가중치 미포함**: DirectCut 설치 및 포터블 패키지에는 `tela.exe`나 확산/업스케일 모델 가중치가 **전혀 포함되지 않습니다**. 편집 전용 모드는 추가 의존성 없이 즉시 실행되며 콜드 스타트 시 Tela 탐지가 **0회**입니다.
- **설정 › AI 엔진(Tela) 4개 탭 & 최초 4단계 마법사**:
  1. **「엔진 구성」 탭**: GitHub `sfumato-ai/tela` Releases에서 권장 안정판(카탈로그 **`2026.12.26.1`** · 권장 **`v0.6.1`**, `v0.6.1` 이상, `cu128` / `cu134` 및 선택 `tela_w4a4` DLL)을 `SHA256SUMS.txt` 검증과 함께 설치하고 다중 버전 전환 및 **기존 로컬 `tela.exe` 제로카피 연결**을 지원합니다.
  2. **「모델 및 가중치」 탭(`v0.6.1` 풀 스위트)**: 원클릭 권장 프리셋(**최소 ~47 GB / 표준 권장 ~128 GB / 전체 ~204 GB**)과 함께 **MiniMax H3-Image `4K`/`16MP` & Ostris 2D VAE**, **Ideogram 4.6 dev 네이티브 Inpaint**, **6종 신규 영상 엔진(`anyflow2_ref2va`/`anyflow2_t2va`/`pika_h3_flex`/`lightx2v_turbo`/`singularity_v1_3`/`codec_opsd_ref2va`)**, **`TaoMate-RefVSR` 2× 잠재공간 업스케일**, **최대 1,433 프레임 장편 슬라이딩 윈도우 & `--step-cache`**를 지원합니다. Blackwell(`sm_120`)에서는 NVFP4를 자동 추천합니다.
  3. **「다운로드 및 저장소」 탭**: 기본 쓰기 디렉터리와 추가 읽기 전용 디렉터리(`TELA_MODELS` / `COMFYUI_MODELS` 호환) 지정, **기존 Tela / ComfyUI 모델 폴더 재다운로드 없는 즉시 연결**(백그라운드 SHA-256 검증), **GitHub / Hugging Face 공식 소스와 미러/커스텀 소스 간 수시 전환**, 프록시·HF Token·동시성·속도 제한, **HTTP Range 이어받기(재개)**, **디스크 여유 공간 사전 검사**, **LFS SHA-256 무결성 검증**, 하단 상태 표시줄 **통합 작업 센터** 일시정지/재개/취소 연동을 지원합니다.
  4. **「AI Providers」 탭**: 비식별 프로바이더 라우팅, 기능 프리셋, 예산 한도와 Spend Desk 차단을 관리하며 공유 Tela 엔진 구성을 덮어쓰지 않습니다.
- **최초 AI 단계 진입 4단계 안내 마법사**: Tela 미설치 상태에서 AI 단계에 진입하면 중앙에 4단계 마법사(*1. Tela 엔진 → 2. 저장 위치 → 3. 모델 프리셋 → 4. 라이선스 확인 및 시작*)가 표시되며 백그라운드 다운로드 중에도 편집 작업을 계속할 수 있습니다.
- **`manage_engine` MCP 안전 게이트**: 외부 AI 에이전트가 `manage_engine`으로 **5 GB**(설정 가능) 초과 다운로드나 미동의 라이선스(`BUSL-1.1` / 모델 카드)가 필요한 작업을 요청하면 `PENDING_USER_CONFIRMATION`으로 차단하고 데스크톱 UI에서 사용자의 명시적 승인을 요청합니다. Tela 미구성 시 Tela 의존 도구는 일관되게 `ENGINE_NOT_CONFIGURED`를 반환합니다.

<br />

<div align="center">

<img src="docs/assets/tela-v0525-engine-center.jpg" alt="DirectCut Tela 모델 라이브러리 및 실행 전 검토 모달" width="100%" />

<sub><em>좌: 설정 › AI 엔진(Tela) 모델 라이브러리(원클릭 3 프리셋 & AI 준비 상태표, 경로 마스킹 완료; 현재 카탈로그 <code>2026.12.26.1</code> / Tela <code>v0.6.1</code>). 우: 캔버스 <code>CanvasRunReviewModal</code> 실행 전 검토 모달(<code>실행 / 재사용 / 차단</code> 요약 · 원클릭 자동 수정 · 분기 범위).</em></sub>

</div>

---

<a id="demo-ko"></a>

## 🎬 실시간 AI 자동 편집 데모

외부 AI 에이전트가 **Streamable HTTP MCP(`:47920/mcp`)** 로 DirectCut에 연결해 멀티트랙 타임라인에 Ghost Clips 애니메이션으로 클립을 배치하고, 트랜지션과 원형 PiP를 구성하며 `?draft=` 샌드박스에서 **96개 편집 작업**을 실시간 적용하는 화면입니다:

<div align="center">

<img src="docs/assets/demo-mcp-live.gif" alt="DirectCut 실시간 AI MCP 편집 데모" width="96%" />

</div>

**연결 즉시 AI 에이전트에게 시킬 수 있는 작업 예시:**

> *"엑스트라 캐스팅 스튜디오(`manage_extras_studio`)에서 내장 '심야 야키니쿠 포장마차 `2×6`' 시트를 열고 `R1C1` 셀을 `4px` 페더로 무손실 교체한 뒤, `Ref2VA` 카드 3장을 잘라 샷 1로 보내 줘 (`M4` 가드 준수)."*

> *"`auto_edit(action='beat_onset_cut')`으로 드럼 트랙 어택에 맞춰 `24fps` 프레임 락 컷을 실행하고 `manage_delivery_pack(blind_review)` 통과 후 `V2`에 세로 현판을 얹어 클린/서명 MP4와 `16:9`/`3:4`/`4:3` 커버를 생성해 줘."*

> *"제작 단계에서 9:16 숏드라마 4컷을 만들고 Tela 렌더링 후 `studio_shots_to_timeline`으로 V1/A1에 보내고, DirectML Spleeter 보컬 분리와 `verify_export_qa`로 `-14 LUFS`를 검증해 줘."*

---

<a id="quickstart-ko"></a>

## 🚀 빠른 시작: 다운로드 & 30초 만에 AI 연결 (154 MCP)

### 1. DirectCut `v3.1.0` 다운로드 (Windows x64)

별도의 Python 환경, 수동 FFmpeg 설치, 컴파일러 없이 바로 실행됩니다. 동적 링크된 **FFmpeg 9.1(GNU LGPL v3.0)**, `wgpu_native.dll`, 선언형 WGSL 패키지, `tela-catalog.json`, 44종 CC0 오디오 에셋(14종 코미디 SFX 포함), **내장 9개 사례 & 엑스트라 샘플 시트 5종**, `directcut-cli.exe`가 포함되어 있습니다(**Tela 바이너리 및 모델 가중치 미포함**).

| 패키지 | 추천 대상 | 다운로드 |
|---|---|---|
| **Windows x64 설치 버전 (NSIS Setup)** | 일반 데스크톱 사용, 시작 메뉴 등록 및 `.room`/`.dcut`/`.dstudio` 연결 | [**`DirectCut-3.1.0-win-x64-setup.exe`**](https://github.com/superfang-119/DirectCut/releases/tag/v3.1.0) (`205.34 MiB`) |
| **Windows x64 포터블 버전 (Portable)** | 설치 없는 단일 실행 파일 | [**`DirectCut-3.1.0-win-x64-portable.exe`**](https://github.com/superfang-119/DirectCut/releases/tag/v3.1.0) (`185.14 MiB`) |
| **체크섬 및 업데이트 메타데이터** | 다운로드 무결성 검증 (`SHA256SUMS.txt`, `latest.yml`, `appcast.xml`) | [**릴리스 에셋 전체 보기**](https://github.com/superfang-119/DirectCut/releases/tag/v3.1.0) |

> **미서명 빌드 안내:** 현재 `v3.1.0` Windows 설치 파일은 `--unsigned` 모드로 빌드되었습니다. `SHA256SUMS.txt` 해시를 확인한 뒤 SmartScreen 표시 시 **추가 정보 → 실행**을 선택하세요. macOS / Linux CI는 [ci-cross-platform.yml](.github/workflows/ci-cross-platform.yml)에 구성되어 있습니다.

### 2. 30초 만에 AI 에이전트 연결하기 (통합 포트 `:47920`)

DirectCut `v3.1.0`은 편집·AI 제작·엑스트라 캐스팅·음악 스튜디오·산업 납품을 단일 루프백 포트 **`:47920`**(구 `:47921` 폐지, `403` DNS 리바인딩 방어·루프백 세션 자동 갱신 및 `?groups=` `-32003` 스코프 차단 적용)으로 통합했습니다. `pnpm setup:mcp` 또는 앱 내 설정으로 **Claude Code, Codex CLI, Claude Desktop, Cursor, Antigravity, Windsurf, DeepSeek DSH, WorkBuddy, OpenCode, Gemini CLI, Kimi Code, Qwen**에 바로 연결할 수 있으며 기존 `directstudio:47921` 설정을 자동 감지해 마이그레이션합니다.

**옵션 A — Streamable HTTP MCP (전체 154도구 또는 그룹 지정)**

```json
{
  "mcpServers": {
    "directcut": {
      "url": "http://127.0.0.1:47920/mcp?groups=all"
    }
  }
}
```

<sub>팁: `?groups=all`을 생략하면 경량 편집 기본 **`107`** 도구(`edit,media,export,system`)만 노출됩니다. **`&compact=1`** 추가 시 `tools/list` JSON이 **`251.5 KB → 105.3 KB`**(**-58.1%** 토큰)로 축소됩니다. `?groups=studio` 등 제한 스코프 외부 호출은 `-32003 GROUP_SCOPE_DENIED`로 엄격히 차단됩니다.</sub>

**옵션 B — 헤드리스 Stdio 브리지 (`directcut-cli --mcp`)**

```json
{
  "mcpServers": {
    "directcut": {
      "command": "directcut-cli.exe",
      "args": ["--mcp", "--groups=all", "--from", "cursor"]
    }
  }
}
```

---

<a id="capabilities-ko"></a>

## 🎨 주요 기능 및 비주얼 갤러리

<div align="center">

<img src="docs/assets/extras-casting-v29-showcase.jpg" alt="DirectCut v2.9.0 엑스트라 캐스팅 스튜디오 (#147) & 내장 9개 사례 —— 다크 1x6+1x6 시트콤 시트와 M4 가드, 라이트 1280x800 심야 포장마차 2x6 무손실 교체, case8 타임라인" width="100%" />

<sub><em><strong><code>v2.9.0</code> 신규 · 엑스트라 캐스팅 스튜디오(<code>에셋 → 엑스트라</code> · <code>#147</code>) &amp; 내장 9개 사례:</strong> 상단: 다크 모드 <code>1×6+1×6</code> 시트콤 표정 시트(<code>M4</code> 가드 자동 활성화 &amp; 28개 프리셋) · 좌하: 라이트 <code>1280×800</code> 오버플로 제로 심야 포장마차 <code>2×6</code> &amp; 무손실 단일 셀 교체(나머지 11셀 <code>PSNR=∞</code>) · 우하: 내장 <code>case8</code> 6개 실사 군중 몽타주 <code>1920×1080 24fps</code> 타임라인 로드.</em></sub>

<br /><br />

<img src="docs/assets/music-studio-v28-showcase.jpg" alt="DirectCut 전용 음악 제작 스튜디오" width="100%" />

<sub><em><strong>전용 음악 제작 페이지(<code>Ctrl+7</code> · Tela 강제 차단 해제):</strong> 상단: 중앙 세리프 송북 캔버스(AI 한 줄 다듬기·운율 가이드·송북 초안·회전 바이닐 파형 재생) · 좌하: 편곡 및 클래식 8종 코드 시연 팝오버 · 우하: 560px 슬라이드오버 후반 드로어(6-스템 M/S 믹서·ABC 소프트신스·Qwen3+VAD 가사 정렬 및 MV).</em></sub>

<br /><br />

<img src="docs/assets/canvas-v25-showcase.jpg" alt="DirectCut 차세대 스트리밍 캔버스 v2.5" width="100%" />

<sub><em><strong>차세대 스트리밍 캔버스 <code>v2.5</code>(③ 구성):</strong> RAF 60Hz 팬/줌, 멀티 페이지 탭 <code>CanvasPagesBar</code>, 비율 적응형 <code>16:9</code>/<code>9:16</code> 카드, <code>&lt; 2/2 &gt;</code> Take 캐러셀 &amp; 정지 프레임 <code>i2va</code> 연속 샷 생성, <code>A/B</code> 분기, 시맨틱 발광 엣지, 플로팅 <code>NodeParamDock</code>(<code>@</code> 칩 + <code>+ 스타일</code> 9종 시네마 프리셋), <code>Undo/Redo</code> · <code>자동/마우스/패드</code> 전환.</em></sub>

<br /><br />

<img src="docs/assets/six-stage-studio-grid.jpg" alt="DirectCut 통합 워크벤치 4분할" width="100%" />

<sub><em><strong>기존 6단계 화면(현재는 9개 작업 페이지이며 Produce는 Compose 하위 모드):</strong> 좌상 ① 시작(26종 AI 템플릿 &amp; 내장 9개 사례) · 우상 ④ 제작(3카드 &amp; 멀티 Take <code>A/B</code> 비교) · 좌하 ⑤ 편집(<code>studio_shots_to_timeline</code> + <strong>「새 버전」</strong> 유지 교체) · 우하 ⑥ 납품(2열 내보내기 &amp; 산업 납품 팩 &amp; 사전 점검 완료).</em></sub>

<br /><br />

<img src="docs/assets/features-showcase.jpg" alt="DirectCut 기능 쇼케이스" width="100%" />

<sub><em>왼쪽 위부터 시계 방향: 멀티 에이전트 Ghost Clips · 내장 GPU 비주얼 갤러리 · 9:16 Auto-Reframe &amp; 얼굴 회피 안전 영역 · 다중 레이어 PiP &amp; 비교 오버레이.</em></sub>

<br /><br />

<img src="docs/assets/directml-fx-transitions-grid.jpg" alt="DirectCut DirectML SlimSAM, 선언형 WGSL 패키지, 그라데이션 도형 & DirectWrite 다국어 타이포그래피" width="100%" />

<sub><em>좌상: DirectML SlimSAM-77 매팅 + CRT 선언형 FX · 우상: ZNCC 추적 + 4종 듀얼 텍스처 전환 · 좌하: 그라데이션 별/화살표 도형 · 우하: DirectWrite 컬러 이모지 &amp; 15개 언어 RTL 조판.</em></sub>

<br /><br />

<img src="docs/assets/text-animations-12-grid.jpg" alt="DirectCut 12종 프로 텍스트 애니메이션 실기 렌더링" width="100%" />

<sub><em>네이티브 C++20 + `h264_nvenc` 1080p60으로 렌더링된 내장 12종 프로 텍스트 애니메이션 (4개 카테고리 × 3).</em></sub>

<br /><br />

<img src="docs/assets/portrait-matte-showcase.jpg" alt="DirectCut AI 인물 누끼 & 글자 뒤배치 쇼케이스" width="100%" />

<sub><em>크로마키 없는 2K 실사 테스트: 원클릭 글자 뒤배치 <code>text_behind</code>, 온디맨드 <code>MODNet ONNX</code> 배경 교체 및 무의존 C++20 가이드 필터 비교.</em></sub>

</div>

<table>
<tr>
<td width="50%" valign="top">

### 🎬 9단계 AI 제작 · 엑스트라 캐스팅 · 음악 스튜디오
- **엑스트라 캐스팅 스튜디오(`mode-extras` · `#147`)**: 28개 프리셋, 16MP `2×6`/`1×6+1×6` 프롬프트 컴파일 & 금지어 정화, 순수 Node `zlib` 무손실 크롭 & `4px` 페더 단일 셀 교체(나머지 11셀 **`PSNR=∞`**), `M4` 가드 & 내장 샘플 5종
- **캔버스 `v2.5` · 2D 블로킹 · 26 템플릿**: 양방향 DAG, `NodeParamDock`, `< Take m/n >`, 정지 프레임 `i2va` 파생, 2D 탑다운 블로킹(12 커버), Sculta `.glb`, Overnight Batch Hunt, Website Sizzle(`#141`), 시리즈 바이블(`#137`), 멀티 Agent 크루 & 단일 GPU 락
- **전용 음악(`Ctrl+7`) & 보이스 스튜디오**: 세리프 송북, AI 작사/운율, 클래식 8종 코드 시연, 6-스템 M/S 믹서, ABC 소프트신스, VoxCPM2 48kHz / IndexTTS 2.5 & `build_mv_pipeline`(`#142–145`)

</td>
<td width="50%" valign="top">

### 🎞️ 4K60 NLE · 드럼 락 컷 · OFL 타이포그래피
- **프레임 정밀 타임라인 & `#27 beat_onset_cut`**: 프레임 퀀타이즈, 마그네틱 연동, **드럼 트랙 어택 `24fps` 프레임 락 컷(오차 `0.000f`)**, 제자리 생성 편집(`#140`), `merge_clips`, 멀티 타임라인, 8종 GPU 블렌드, 6종 SDF 마스크, ChromaKey V2, LK+RANSAC 보정 & 960p 프록시
- **112+ 실시간 WGSL & 12 선언형 패키지**: 44종 FX(리얼 인물 광학 WGSL 팩 포함), 32종 전환, 36종 룩, 28종 모션 & `effect.toml + effect.wgsl` 패키지
- **OFL 본고딕/본명조 SC 폰트 관리자(`#146`) & DirectWrite**: 내장 15종 서체(이어받기 지원), 컬러 이모지, 15개 언어 RTL, 12종 텍스트 애니, 19종 자막, `18×32` 얼굴 회피 & 멀티캠 3단계 동기화

</td>
</tr>
<tr>
<td width="50%" valign="top">

### 🧠 DirectML 실가중치 AI · Qwen3+VAD 정렬 · 5D 검수
- **DirectML GPU ONNX 추론**: **SlimSAM-77** 점 선택 매팅 + ZNCC 추적, **Spleeter 2-stems FP16** 분리, **Kokoro 82M** TTS, **Chatterbox Turbo / Pocket** 보이스 클로닝, **`sherpa-onnx` SenseVoice** ASR, **Silero-VAD**, **MODNet** 인물 누끼 & **Qwen3-ForcedAligner 0.6B** 가사 정렬
- **선언형 `timeline.md` & 단어 단위 대본 편집**: 해시 검증 Markdown 구조 편집(`script_edit`) 및 추임새/무음 연동 컷(`transcript_edit`)
- **5D 포렌식 QA & 통합 헬스체크**: `forensic_qa_repair`(YuNet 립싱크), `verify_export_qa`(`repair_patches`), `view_contact_sheet`(`review_36`/`review_108`), DC 7차원 + 제작 5차원 통합 점검

</td>
<td width="50%" valign="top">

### 📦 산업 납품 팩(`#148`) · 방송 오디오 · 보안 가드
- **산업 납품 팩(`Ctrl+6` · `#148 manage_delivery_pack`)**: `blind_review` 블라인드 검수, 네이티브 DirectWrite 투명 RGBA8 세로 한자 현판 + 낙관, 클린/서명 듀얼 MP4 & `.room`/`.dcut` 익스포트, 중복 없는 `16:9`/`3:4`/`4:3` 커버 & 4플랫폼 초안
- **마스터 익스포트 & `miniaudio`**: NVENC H.264/HEVC, **AV1 8/10-bit**, 10-bit **HLG/PQ HDR**, **ProRes 422 HQ/4444**, FCPXML 1.10, **ITU-R BS.1770-4**(`-14 LUFS`, `<= -1.3 dBTP`), 30종 CC0 음원 & 3-in-1 스코프
- **안전 장치**: `?draft=` 샌드박스, 양 엔진 통합 `batch_edit` 원자적 롤백, 200단계 Undo, HTTP `403` DNS 리바인딩 & SSRF 3xx 방어, 12대 형식 불변량

</td>
</tr>
</table>

<a id="mcp-135-ko"></a>
<a id="mcp-152-ko"></a>
<a id="mcp-154-ko"></a>

<details>
<summary><b>🧰 전체 154개 통합 MCP 도구 목록 (5대 그룹 · 9 Resources · 14개 v2.x 호환 별칭)</b></summary>

| 그룹 | 개수 | 주 구현 도구 (`schemas/mcp-tools.ssot.json` · `v3.1.0`) |
|---|---:|---|
| **`edit`** | 62 | `get_transcript`, `add_clip`, `add_title`, `move_clip`, `trim_clip`, `set_speed`, `set_speed_ramp`, `set_captions`, `split_clip`, `delete_clips`, `set_grade`, `list_looks`, `set_audio`, `set_transition`, `add_track`, `auto_edit`, `set_marker`, `delete_markers`, `set_in_out`, `set_effects`, `set_transform`, `set_title_style`, `freeze_frame`, `reverse_clip`, `detach_audio`, `duplicate_clip`, `set_track`, `add_solid`, `set_solid_color`, `delete_track`, `close_gaps`, `get_histogram`, `measure_loudness`, `draft_session`, `remove_silences`, `get_scopes`, `import_export_captions`, `copy_attributes`, `transcribe_media`, `magic_director`, `quick_timeline_ops`, `script_edit`, `transcript_edit`, `set_fx_stack`, `manage_keyframes`, `apply_layout_and_reframe`, `track_and_safe_zones`, `multicam_edit`, `ffmpeg_filter`, `manage_shape`, `set_clip_motion`, `manage_transition_clip`, `sound_library`, `merge_clips`, `manage_masks`, `enhance_and_stabilize`, `separate_vocals`, `generate_speech`, `record_voiceover`, `interactive_matte`, `manage_fx_packages`, `apply_timeline_blueprint` |
| **`studio`** | 47 | `get_studio_state`, `list_assets`, `import_asset`, `generate_asset_image`, `bake_refmod`, `update_asset`, `delete_asset`, `list_shots`, `add_shot`, `update_shot`, `reorder_shots`, `delete_shots`, `bind_shot_refs`, `set_shot_prompt`, `manage_takes`, `render_shot_draft`, `refine_shot`, `upscale_media`, `batch_render_shots`, `get_job_queue`, `cancel_job`, `wait_for_jobs`, `lint_h3_prompt`, `compare_takes`, `get_canvas_graph`, `mutate_canvas_graph`, `build_drama_workflow`, `apply_lip_sync`, `manage_templates`, `manage_stage3d`, `adapt_short_drama`, `manage_interactive_story`, `manage_sculta_3d`, `studio_shots_to_timeline`, `manage_providers`, `manage_series_bible`, `timeline_generative_edit`, `build_website_sizzle`, `manage_music_studio`, `manage_voice_studio`, `build_mv_pipeline`, `forensic_qa_repair`, `manage_extras_studio`, `manage_consistency_lock`, `manage_canvas_documents`, `stitch_rough_cut`, `manage_history_film` |
| **`media`** | 13 | `list_media`, `import_media`, `download_media`, `analyze_media`, `look_at_media`, `note_media`, `search_media`, `load_demo_media`, `remove_media`, `organize_media`, `relink_media`, `manage_proxies`, `align_script_to_audio` |
| **`export`** | 8 | `get_frame`, `export`, `export_status`, `verify_export_qa`, `view_contact_sheet`, `manage_localization`, `list_recent_projects`, `manage_delivery_pack` |
| **`system`** | 24 | `get_project`, `set_sequence`, `playback`, `history`, `save_project`, `new_project`, `open_project`, `set_ui_state`, `get_workspace_state`, `batch_edit`, `project_health_check`, `case_library`, `model_manager`, `manage_tabs`, `get_telemetry`, `manage_shortcuts`, `app_updater`, `manage_versions`, `manage_timelines`, `manage_tela_workers`, `manage_engine`, `manage_agent_crew`, `manage_director_notes`, `manage_fonts` |

- **9개 MCP Resources** (기본 `directcut://` + 7개 `directstudio://` 읽기 전용 호환 URI): `directcut://skills/director`, `directcut://skills/short-drama`, `directcut://skills/motion2va`, `directcut://skills/upscaler`, `directcut://skills/drama-byoa`, `directcut://skills/editor`, `directcut://project/current/state`, `directcut://project/current/canvas`, `directcut://tools/groups`.
- **14개 v2.x 호환 별칭** (`v3.1.0`에서도 `_deprecation` 안내와 함께 사용 가능, `v4.0.0` 제거 예정): `batch_studio_ops→batch_edit`, `set_studio_ui→set_ui_state`, `new_studio_project→new_project`, `open_studio_project→open_project`, `open_in_directcut→open_project`, `save_studio_project→save_project`, `export_rough_cut→export`, `export_to_directcut→export`, `verify_media_qa→verify_export_qa`, `get_shot_contact_sheet→view_contact_sheet`, `inspect_asset_frame→look_at_media`, `manage_subtitles→import_export_captions`, `synthesize_voiceover→generate_speech`, `get_hardware_and_tela_status→manage_engine`.

</details>

---

## 🏗️ 통합 단일 프로세스 아키텍처

```mermaid
flowchart LR
    Agent["AI 에이전트 (Claude / Codex / Cursor / Antigravity / BYOA)"] <-->|"Streamable HTTP :47920/mcp (?groups= & ?compact=1) 또는 --mcp"| MCP["154도구 SSOT MCP (5그룹 · 9 Resources · 14 별칭) + ?draft="]
    MCP <-->|"단일 Node-API v8 (directcut_core.node)"| Desktop["Electron 42 + React 19 · 9단계 셸 (영상 + 음악 + 엑스트라 + 캔버스 v2.5)"]
    MCP --> Core["C++20 코어 엔진 (.dcut v2 / .room / .dstudio · 블루프린트 · 드럼 락 · 납품 팩)"]
    MCP -.->|"AI 단계 진입 시 지연 로드"| Studio["C++20 제작 엔진 (DAG · 3카드 · 엑스트라 · 바이블 · 멀티 Agent)"]
    Studio -.->|"독립 외부 프로세스 (사용자 다운로드)"| Tela["Tela v0.6.1+ & 로컬 오디오 (H3 / AnyFlow2 / YuE2 / VoxCPM2 / IndexTTS 2.5)"]
    Core --> GPU["wgpu-native WGSL GPU (8 블렌드 · 112+ FX · 12 선언형 패키지 · DirectWrite)"]
    Core --> Media["FFmpeg 9.1 LGPL v3.0 (D3D11VA / NVENC / AV1 / ProRes / libavfilter / libass)"]
    Core --> Audio["miniaudio 마스터 클럭 (WASAPI / BS.1770-4 / 44종 CC0 음원 + Ducking)"]
    Core --> AI["DirectML ONNX & Qwen3/sherpa-onnx (SlimSAM / Spleeter / Kokoro / SenseVoice / MODNet)"]
```

---

<a id="benchmarks-ko"></a>

## 📊 검증된 `v3.1.0` 벤치마크 및 풀스택 품질 게이트

Windows 11 x64(`NVIDIA RTX PRO 6000 Blackwell Workstation Edition [Vulkan / D3D11VA / DirectML / NVENC]`) 실측 결과:

| # | 게이트 / 벤치마크 | 실행 명령 | `v3.1.0` 실측 결과 | 상태 |
|---:|---|---|---|---|
| 1 | **SSOT 스키마 코드 생성** | `node scripts/codegen-mcp-schema.mjs --check --strict-cpp` | **`154/154`** 동기화 (`v3.1.0`, `sha256=ede4ce911d66`, `ssot_full_driven=true`, 최대 `7,981 B` `[manage_music_studio]`) | **PASS** |
| 2 | **i18n·TestID·파일 크기 게이트** | `check-studio-i18n.mjs`, `check-testid-conflicts.mjs`, `check-file-size.mjs` | 제작 91파일 **0/0** · 223파일 1,622 testid **충돌 0** · 620파일 **위반 0** | **PASS** |
| 3 | **C++20 네이티브 & 색재현 검증** | `pnpm selftest`, `pnpm studio:selftest`, `pnpm format-check` | **`517/517`** + **`95/95`** (`STUDIO SELFTEST OK`) + `FORMAT_CHECK OK` (`MAE=0.3093`, 10-bit HLG/PQ) | **PASS** |
| 4 | **프런트엔드 단위 테스트 & 빌드** | `pnpm test:unit && pnpm typecheck && pnpm build` | **`400/400`** 통과 · **0 TS errors** · `electron-vite build` PASS | **PASS** |
| 5 | **Stdio MCP 프로토콜 점검** | `pnpm mcp:check` | **`154 tools, 5 groups, 9 resources, 14 aliases`** (`?compact=1` **`251.5 KB → 105.3 KB` / `-58.1%`**) | **PASS** |
| 6 | **실제 HTTP MCP E2E (154/154)** | `pnpm test:mcp` | **`160/160`** 통과(`46.92s`, `DC-F33..F44` 포함 · **`called=154/154 missing=none`**) | **PASS** |
| 7 | **CDP 클릭 레벨 UI 회귀** | `pnpm test:ui` | **`71/71`** (`410.50s`) · **`exceptions=0, consoleErrors=0`** | **PASS** |
| 8 | **4K GPU·역방향 디코딩·MCP 핫 패스** | `pnpm bench` & `pnpm bench:mcp -- --iterations 256` | 4K60+ 목표 달성; 4K 역순 A/B **`23.10 → 31.26 fps(+35.3%)`**; `list_media` **`10.567 → 2.273 ms`**; 16방향 **`471.05 → 940.60 calls/s`** | **PASS** |
| 9 | **패키징 & 미번들 감사** | `pnpm release:dry-run` & 산출물 감사 | **`DRY-RUN OK (v3.1.0)`**, `445` 파일 **`forbidden=0`** (5곳 버전 일치 · 가중치 미번들) | **PASS** |

---

<details>
<summary><b>🛠️ 소스에서 빌드 및 패키징 (Windows 10/11)</b></summary>

### 필수 요구 사항
- Windows 10/11 x64, Visual Studio 2022+ (MSVC C++20) & CMake 3.24+
- Node.js 22+ & `pnpm` 10+

```powershell
# 1. 네이티브 의존성 가져오기 (wgpu-native, FFmpeg 9.1 LGPL v3.0, miniaudio, nlohmann/json)
pwsh -File scripts/fetch-deps.ps1

# 2. JS 의존성 설치 및 네이티브 CLI / 단일 Node-API 애드온 직렬 빌드
pnpm install
pnpm build:native
pnpm build:addon

# 3. v3.1.0 전체 품질 게이트 실행
node scripts/codegen-mcp-schema.mjs --check --strict-cpp
node scripts/check-studio-i18n.mjs
node scripts/check-testid-conflicts.mjs
pnpm selftest
pnpm test:unit && pnpm typecheck && pnpm build
pnpm mcp:check
pnpm release:dry-run
pnpm test:mcp:full
pnpm test:ui

# 4. 데스크톱 앱 실행 또는 ./dist/에 Windows 설치 파일 빌드
.\start-directcut.bat
# 또는:
pnpm dev
pnpm dist:win
```

</details>

---

<a id="faq-ko"></a>

## ❓ 자주 묻는 질문 (FAQ)

<details>
<summary><b>1. 기존 `.room`, `.dcut` 및 구버전 DirectStudio `.dstudio` 프로젝트와 호환되나요?</b></summary>
네. DirectCut `v3.1.0`은 **통합 단일 파일 `.dcut` v2 컨테이너**(`v2.0.0` 도입, 한 파일에 편집 `project`와 AI 제작 `studio`를 함께 저장)를 계속 사용하며 표준 `.room`, 기존 `.dstudio`/`.dstudio.zip` 프로젝트를 모두 무손실 양방향으로 지원합니다. 계보 필드(`studioShotId`, `studioTakeId`, `studioProjectPath`)는 미사용 시 생략되며 구버전 `.dstudio`의 하드코딩 로컬 드라이브 경로는 로컬 설정 가져오기 후 저장 시 자동 제거됩니다.
</details>

<details>
<summary><b>2. 영상 편집만 하려는데 Tela나 47–204 GB 모델을 설치해야 하나요?</b></summary>
전혀 필요 없습니다. 설치 파일에는 Tela 바이너리도 모델 가중치도 없으며 4K60 편집·컬러·자막·오디오·**내장 9개 사례 & 엑스트라 샘플 시트 5종**·하드웨어 내보내기 기능이 즉시 작동합니다. 설정에서 **편집 전용 모드**(또는 `DIRECTCUT_EDIT_ONLY=1`)를 켜면 AI 단계를 완전히 숨기고 Tela 탐지도 0회로 유지됩니다.
</details>

<details>
<summary><b>3. AI 에이전트가 대용량 모델을 임의로 받거나 타임라인을 망가뜨리면 어떻게 하나요?</b></summary>
모델·엔진 관리에서는 `manage_engine`이 **5 GB** 임계치 및 미동의 라이선스 게이트(`PENDING_USER_CONFIRMATION`)를 적용해 데스크톱 UI에서 사용자의 직접 승인을 받아야만 실행됩니다. 타임라인 편집은 `?draft=` 샌드박스, `?groups=`(`-32003`) 권한 격리, 양 엔진 통합 `batch_edit` 원자적 롤백, `manage_versions` 스냅샷, 200단계 Undo가 보호합니다.
</details>

<details>
<summary><b>4. Windows `v3.1.0` 설치 시 SmartScreen 경고가 뜨는 이유는 무엇인가요?</b></summary>
현재 `v3.1.0` Windows 설치 파일은 상용 EV 코드 서명 없이 `--unsigned` 모드로 빌드되었습니다. 동봉된 `SHA256SUMS.txt` 해시를 대조한 뒤 **추가 정보 → 실행**을 클릭하세요.
</details>

<details>
<summary><b>5. DirectCut, FFmpeg, Tela 및 AI 모델의 라이선스는 어떻게 구분되나요?</b></summary>
DirectCut 본체는 **GNU GPL v3.0 or later**([LICENSE](LICENSE))와 **상업용 듀얼 라이선스**([COMMERCIAL_LICENSE.ko.md](COMMERCIAL_LICENSE.ko.md) · [CLA.ko.md](CLA.ko.md) · [TRADEMARKS.ko.md](TRADEMARKS.ko.md))를 따릅니다. 창작자가 내보낸 결과물이나 외부 프로세스 MCP 연결에는 GPL이 전염되지 않습니다. FFmpeg 9.1은 `app.asar` 외부에 순수 **GNU LGPL v3.0** 공유 라이브러리로 동적 링크됩니다. 외부 **Tela**(`BUSL-1.1`)와 Hugging Face 모델은 **번들·재배포하지 않으며**, 사용자가 각 라이선스 동의 후 직접 다운로드합니다([THIRD_PARTY_NOTICES.ko.md](THIRD_PARTY_NOTICES.ko.md)).
</details>

---

<a id="star-history-ko"></a>

## ⭐ Star 히스토리

<div align="center">
<a href="https://star-history.com/#superfang-119/DirectCut&amp;Date">
  <img src="https://api.star-history.com/svg?repos=superfang-119/DirectCut&amp;type=Date" alt="DirectCut GitHub Star 성장 차트" width="96%" />
</a>
</div>

---

## 📄 작성자 · 라이선스 · 문서 · 크레딧

- **작성자 및 저작권자**: **方知微 (Fang Zhiwei)** ([`@superfang119`](https://github.com/superfang119))
- **듀얼 라이선스 · 거버넌스**: **GPL-3.0-or-later OR Commercial** — [LICENSE](LICENSE), [COMMERCIAL_LICENSE.ko.md](COMMERCIAL_LICENSE.ko.md), [CLA.ko.md](CLA.ko.md), [TRADEMARKS.ko.md](TRADEMARKS.ko.md), [THIRD_PARTY_NOTICES.ko.md](THIRD_PARTY_NOTICES.ko.md), [CONTRIBUTING.ko.md](CONTRIBUTING.ko.md)를 참고하세요.
- **엔지니어링 문서(4개 국어 동기화 · 총 272편)**: 총괄 색인은 [docs/i18n/ko/INDEX.md](docs/i18n/ko/INDEX.md) 및 [docs/INDEX.md](docs/INDEX.md)에서 확인할 수 있습니다 (주요 보고서: **[v3.1.0 배치 편집·이중언어 워크플로 검수 보고서(107)](docs/测试/107-DirectCut-v3.1.0-生产一线六大批量剪辑与双语动画工作流升级验收报告.md)**, **[v3.1.0 Wave 4 6대 실전 개선 검수 보고서(108)](docs/测试/108-DirectCut-v3.1.0-Wave4-六项高价值实战改进验收报告.md)**, **[v3.0.0 9페이지 제작 워크벤치 요약(39)](docs/总结/39-DirectCut-v3.0.0-九页面创作工作台与全栈互通升级总结.md)**, **[v2.10.0 감독 멀티 Agent 아키텍처 설계(31)](docs/模块设计/31-DirectCut-v2.9.0-方案A对标Orca导演交互代差清零架构设计.md)**, **[엑스트라 캐스팅 스튜디오 설계(29)](docs/模块设计/29-DirectCut-群众演员工坊专项页面与147工具MCP架构设计.md)**, **[내장 9개 사례 & 샘플 인덱스](samples/INDEX.md)**, **[`directcut-editor` Skill](skills/directcut-editor/SKILL.md)**, **[`directstudio-director` Skill](skills/directstudio-director/SKILL.md)**).
- **크레딧**: `.room` 단일 파일 오픈 편집 패러다임을 개척한 [robbietilton/Editroom](https://github.com/robbietilton/Editroom) (MIT License)에 깊은 감사를 전합니다.

<div align="center">

<br />

**DirectCut v3.1.0이 로컬 AI 영상·멀티 Agent 크루·음악·엑스트라 캐스팅·4K60 전문 편집을 하나로 이어 주었다면 저장소에 ⭐ Star를 눌러 응원해 주세요!**

[![Download v3.1.0](https://img.shields.io/badge/Get%20DirectCut%20v3.1.0-ff4a1c?style=for-the-badge&logo=github)](https://github.com/superfang-119/DirectCut/releases/tag/v3.1.0)
[![English README](https://img.shields.io/badge/Read-English%20README-3b82f6?style=for-the-badge)](README.md)
[![简体中文 README](https://img.shields.io/badge/阅读-简体中文说明-10b981?style=for-the-badge)](README.zh-CN.md)
[![日本語 README](https://img.shields.io/badge/読む-日本語版%20README-8b5cf6?style=for-the-badge)](README.ja.md)

</div>
