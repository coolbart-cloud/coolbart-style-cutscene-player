# Coolbart-style Cutscene Player

**A human-in-the-loop 3D cutscene workbench.** Turn a story — or a shot-by-shot reference to a classic film scene — into a readable, editable **macro language**, then play it back as voxel-style 3D cuts in the browser.

[简体中文](README.zh-CN.md) · [License: MIT](LICENSE)

[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)
[![Node >= 18](https://img.shields.io/badge/Node-%E2%89%A518-339933.svg)](https://nodejs.org)
[![Dependencies: 0](https://img.shields.io/badge/dependencies-0-brightgreen.svg)](#quick-start)
[![Discussions: open](https://img.shields.io/badge/Discussions-open-blue.svg)](https://github.com/coolbart-cloud/coolbart-style-cutscene-player/discussions)

## Screenshots

All screenshots are captured from the English UI at a full-screen **2880×1620** viewport so that every panel of the workbench is visible at once. The sample story shown is the built-in *Cliff Trial* preset.

**Story → Storyboard → Macro** — the three-stage text workspace (`/`): write a story, convert it to a storyboard and then to macro language, or go backwards (6 directions × 2 engines = 12 paths). Each stage stays editable text; below the three windows are 12 one-click presets (6 quick-fill, 6 cinematic) and the entries to the cut player.

![Story, storyboard and macro workspace](docs/readme/01-story-storyboard-macro.png)

**Cut player** — the 42-shot *Cliff Trial* preset loaded in the cut player (playhead at 2.0 s): 3D viewport with live subtitle in the middle, camera tools on the left (shot size, camera blocking, anchor, focal length, look, launch angle), the action library on the right (80 character actions in families), and the timeline at the bottom — 42 colour-coded cut blocks on the camera track plus the two character action tracks.

![Cut player with the 42-shot Cliff Trial preset loaded at 2.0 seconds](docs/readme/02-cut-player.png)

**Scene minimap** — the same preset on the top-down blocking map (zoomed to 3.9×): motion paths with time labels, facing rings and camera coverage markers in the middle, live main view and third-person orbit camera in two picture-in-picture views on the left.

![Scene minimap editor](docs/readme/03-scene-minimap.png)

## What is this?

Coolbart-style Cutscene Player (internally 盒子剪辑台 / "Box Cutting Desk") is a browser-based 3D staging, cutting and playback workbench for creators who care about *how a shot is framed and cut*, not only about the final pixels.

The whole pipeline stays as text you can read, diff and version with Git:

```
Story  ──►  Storyboard  ──►  Macro language (plain text)  ──►  3D cut player (three.js, in the browser)
   ▲              ▲                  ▲                               │
   └──────────────┴──────────────────┴── 6 conversion directions, 2 engines each = 12 paths
```

- **Input**: a story text, a storyboard, or a reference image (pose detection → motion → macro).
- **Middle**: the **macro language** — a line-based DSL describing scenes, shots, character actions, subtitles, effects and dependencies. It is the editable contract between the director/editor and the player.
- **Output**: a playable voxel-style 3D cutscene rendered with three.js, plus the macro text you can hand to Git, a colleague, or an LLM for another revision.

### The macro language

```text
[场景]
type=plains
fog=0.3

[镜头]
0: cut shot=wide subject=center az=45 dist=8

[人物A]
0: walk path=-8,15,0;-1,15,0 speed=1.5
```

Every UI action in the workbench ultimately edits this node tree (8 node types, one node = one shot / one action / one subtitle / one dependency / one effect). Nothing is hidden in a binary project file: `exportMacroLanguage()` is the single serialization exit, so the macro text *is* the project.

## Why this exists

In late 2026, general LLMs such as **GPT‑6.3 Astra** began writing code to drive Blender / Three.js and rendering complete short films from a single prompt — "one prompt in, finished video out". That route is impressive at producing a clip. What it does not give you is a place for a **professional editor or cinematographer to stand**: the shot list is buried in generated code, and the only steering wheel is another prompt.

This project takes the complementary position:

- **The model drafts; the human decides.** Script → storyboard → macro can be drafted by an LLM (or by a deterministic local algorithm), but every intermediate step is a text window a human can read, correct and re-run.
- **The craft stays explicit.** Shot size, lens, camera azimuth/distance/elevation, the 180° axis, over-the-shoulder coverage, handheld vs. locked-off support, hit-stop timing and cut points are all written in the macro — not averaged away inside a model.
- **Film references become an executable shot list.** A classic scene can be broken down shot by shot (cut points, framing, action beats) and reproduced as macro lines, so "imitate this film language" ends in an editable timeline instead of a single opaque clip.
- **Nothing is a black box.** The workbench ships its own acceptance suite (559 registered judgments in `盒子剪辑台/判据/manifest.json`) and a 16-volume operating manual; behaviours are asserted, not assumed.

Put simply: **it is a workbench for the part where a director, editor or cinematographer is still making decisions** — human-in-the-loop shot design, cutting and playback.

## Who it is for

- Directors, editors, storyboard and previz artists who want shot-level control over AI-assisted filmmaking.
- AI-video creators who want to *edit* a sequence's language, not only re-roll a prompt.
- Game / machinima makers producing cutscenes in a voxel or stylized block world.
- Researchers exploring human–AI collaboration in film pre-production and editing.

## What's inside

### Pages

| Path | Page | Purpose |
|---|---|---|
| `/` | Home | Story → Storyboard → Macro, three text windows with 12 conversion paths |
| `/cut-player.html` | Cut player | The main tool: 6+1 panels — sidebar, splice view, 3D viewport, two minimap picture-in-pictures, top-down map, converge (node) graph |
| `/pose-studio.html` | Pose studio · single image | Image → keypoints → joint angles → macro |
| `/pose-studio-dual.html` | Pose studio · two images | Start/end images → motion sequence → macro |
| `/shot-reference.html` | Shot reference | 69-item shot-granularity reference table |
| `/studio/` | Studio | Voxel building / set production paths |

### Film-language vocabulary carried by the macro

| Dimension | Count | Examples |
|---|---|---|
| Shot sizes | 18 | `EXTREME_WIDE`, `MEDIUM`, `CLOSE_UP`, `OVER_SHOULDER`, `OTS_CLOSE`, `HIGH_ANGLE`, `BIRD_EYE`, `POV`, `INSERT` … |
| Camera rigs / moves | 20 | `dolly_in`, `whip_pan`, `orbit`, `dutch_tilt` … |
| Framing anchors | 30 | `head`, `chestplate`, `right_hand`, `leftProp`, `rightProp`, `hip` … |
| Lens presets | 5 | `wide_spatial`, `natural_35mm`, `portrait_compression`, `macro_detail`, `telephoto` |
| Support | 3 | `locked_off`, `handheld`, `gimbal` |
| Character actions | 80 | walk / run, `draw_sword`, `sheathe_sword`, `roll_out`, `pant_on_knee`, `talk` … |
| Scene presets | 12 | `cliff-duel-25`, `rain-duel-40`, `snow-platform-35`, `arena-finale-30` … |

### Two engines, 12 conversion paths

Every conversion between Story / Storyboard / Macro has a **deterministic local algorithm** and an optional **LLM-assisted pipeline**; LLM failures degrade to the local algorithm instead of failing silently. The workbench runs fully offline in local mode — an LLM API key is only needed for the API conversion mode.

### 6+1 panels of the cut player

1. Left sidebar (shot properties, forms)
2. Right splice view (character tabs + modelling cards, action library, macro text)
3. Main 3D viewport
4. Minimap PIP A — live main camera (wheel = time)
5. Minimap PIP B — third-person orbit (drag = orbit)
6. Top-down map (edit character dots)
+1. **Converge graph** — the full node graph; two or three characters meeting at the same time and place form a *converge group*, from which a 4-camera over-the-shoulder coverage (F1–F4) can derive.

## Quick start

Requirements: **Node.js ≥ 18** (ESM). No `npm install` — the repo has zero npm dependencies; Three.js r160 and MediaPipe are vendored in `盒子剪辑台/vendor/`.

```bash
cd 盒子剪辑台
DEPLOY_RUN_PORT=5010 node server.mjs
# open http://localhost:5010/          (story → storyboard → macro)
#      http://localhost:5010/cut-player.html   (3D cut player)
```

- The server **must be started inside `盒子剪辑台/`** (`ROOT` defaults to `process.cwd()`).
- `盒子剪辑台/` and `蓝图资产库/` **must stay siblings with these exact names** (the code hard-codes the Chinese directory names).
- `node server.mjs 5010` does not work — the port comes from the `DEPLOY_RUN_PORT` environment variable.
- Static fallback only covers `/` and trailing-slash paths: `/studio/` works, `/studio` is 404.
- **Display**: the workbench is laid out for a wide, full-screen window. The cut player's top toolbar is a single row of ~20 controls and needs roughly 2800 px of width — at 1920 px some of it is clipped. Use a full-screen window (the screenshots above are 2880×1620) or zoom the page out (Ctrl/⌘ −). The home page and mini-map work fine from 1440 px up.

Self-test (starts its own server, does not occupy port 5010):

```bash
node 盒子剪辑台/判据/selftest-5010.mjs
# → === 自检通过：7 页面 / 18 模块 / 3 API / 1 转换链路 ===
```

Optional extras:

- **Pose detection (DWPose)**: needs Python with `numpy`, `Pillow`, `onnxruntime`, `cv2` (`盒子剪辑台/requirements.txt`) plus the ONNX weights `dwpose_models/dw-ll_ucoco_384.onnx` (≈128 MB, not tracked in Git). Without them, the two pose endpoints are unavailable; everything else works.
- **LLM conversion mode**: needs an LLM API key configured through the workbench's model settings page (or its config file, excluded from Git). Local deterministic mode needs nothing.

## Repository layout

```
Coolbart-style Cutscene Player/
├── README.md                        ← you are here (English)
├── README.zh-CN.md                  ← 中文说明
├── LICENSE                          ← MIT
├── CLI手册/                          ← the operating manual (16 volumes + one bubble-text table)
├── 封装相关事项/                      ← design contracts and risk ledger
├── 多镜头汇流图-权威手册.md            ← engineering index (mechanisms, functions, assertions)
├── 00-权威认知/                      ← knowledge base (comparison tables, Node manual, file cards)
├── 蓝图资产库/                       ← execution assets (must sit next to 盒子剪辑台/)
└── 盒子剪辑台/                       ← the workbench itself
    ├── server.mjs                   ← single backend + static server
    ├── cli.mjs                      ← CLI entry (macros, validation, combat align, recipes …)
    ├── cut-player.html              ← cut player shell (6+1 panels)
    ├── index.html                   ← story / storyboard / macro page
    ├── js/                          ← engine, converters, action library, presets
    ├── studio/                      ← voxel studio
    ├── lib/                         ← cli.mjs core and headless player
    ├── docs/                        ← contracts, guides, evidence
    ├── vendor/                      ← Three.js r160, MediaPipe (vendored)
    ├── dwpose_models/               ← pose weights (not tracked; bring your own)
    └── 判据/                         ← acceptance assertions (manifest.json is the registry)
```

## Documentation

The detailed documentation is written in Chinese (the code comments and manuals use it as the primary language). Entry points:

- `CLI手册/00-总览.md` — terminology, node tree, 6+1 modules, how to read the manual set.
- `CLI手册/12-宏语言语法.md` — full macro-language grammar.
- `CLI手册/16-运行与验证.md` — how to run, depend on, and verify the workbench.
- `盒子剪辑台/docs/macro-author-guide.html` / `macro-author-guide-en.html` — a guided macro authoring tour.
- `盒子剪辑台/docs/WP34-电影复刻宏语言与播放态自动协同指导说明-20261227.md` — how to reproduce a film scene shot-by-shot in macro language.
- `多镜头汇流图-权威手册.md` — where every mechanism lives in code.

The UI ships with a Chinese/English toggle (English screenshots are used in this README); set `workbench-ui-lang=en` in `localStorage` or use the language switch in the page.

## Status & roadmap

- **Status**: active personal research project, early public release. The workbench runs, the acceptance suite is green on the current baseline, but APIs, macro grammar details and page layouts may still change.
- **Near-term**: publish the English documentation index, add more shot-by-shot film-reference breakdowns, and continue the human-in-the-loop shot design workflow (film-reference → executable shot list, pose-based motion entry, coverage tools).
- **Not included**: the DWPose ONNX weights, large sample assets and local scratch folders are kept out of Git (see `.gitignore`).

## Contributing

Issues and pull requests are welcome — bug reports, shot-language ideas, docs/translation fixes and small features.

- Read [CONTRIBUTING.md](CONTRIBUTING.md) for the dev setup, self-test command and PR checklist.
- Questions, ideas and show-and-tell: use [Discussions](https://github.com/coolbart-cloud/coolbart-style-cutscene-player/discussions).
- Please follow the [Code of Conduct](CODE_OF_CONDUCT.md).
- Report security problems privately via [SECURITY.md](SECURITY.md) (Security tab → Report a vulnerability), not in a public issue.
- Issue templates: `.github/ISSUE_TEMPLATE/` (bug report, feature request).

## License & credits

- Code and documentation: **MIT** (see [LICENSE](LICENSE)).
- Vendored third-party: [Three.js r160](https://threejs.org/) (MIT), MediaPipe (Apache-2.0) — see `盒子剪辑台/vendor/README.md`.
- DWPose weights are not distributed in this repository; obtain them under their own license if you enable pose detection.
