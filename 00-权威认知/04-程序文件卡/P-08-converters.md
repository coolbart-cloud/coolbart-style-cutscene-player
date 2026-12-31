# P-08 · `js/converters/` — 12 条路径的路由 + api 侧 IR

> **程序文件**：`盒子剪辑台/js/converters/registry.js`（170 行）｜`storyboard-ir.js`（589 行）｜`storyboard-ir-pipeline.js`｜`macro-ir*.js`｜`local/*.js`｜`api/*.js`
> **入口**：`index.html` 6 个按钮 → `js/game.js convertViaRegistry` → 本目录

## 1. 因何而存在

它把「6 个按钮 × local/api」变成 12 条可执行路径：

```
convert(key, input) → currentMode==='local' ? localConverters[key] : apiConverters[key]
```

local = 确定性算法；api = 后端 LLM 管线（本目录只是薄包装，key 在后端）。

## 2. 对外契约

| 导出 | 位置 | 说明 |
|---|---|---|
| `CONVERTER_KEYS` | `registry.js:30` | 6 个键：story→sb / story→macro / sb→story / sb→macro / macro→sb / macro→story |
| `setConvertMode` / `getConvertMode` | `:46` / `:54` | local / api 切换 |
| `convert(key, input)` | `:87` | **12 路径的唯一入口**，返回 `{output, ok, errors, reasoning, intermediate}` |
| `normalizeStoryboardIR` | `storyboard-ir.js:238` | api 侧 IR 归一（永不抛） |
| `validateStoryboardIR` | `:407` | 硬门禁（镜头时序/动作归属/节拍覆盖） |
| **`renderStoryboard`** | `:462` | ★ 分镜渲染——**实际输出的是宏语法**（见 §4） |
| `irToStoryboardText` | `:583` | 渲染 + 校验包装 |

## 3. 改它会波及什么（对应矩阵）

- 对照表**全部 12 列**（每列的产出都从这里流出去）。
- `../CLI手册/14-转换路径图.md`、`../CLI手册/13-分镜格式契约.md`。
- `Q222-verify-12paths.mjs`（12 条 smoke）。

## 4. 已知缺陷（第237轮新发现，两处）

| 缺陷 | 证据 | 说明 |
|---|---|---|
| **api 的「分镜」其实是宏** | `renderStoryboard` `L:462+` 输出 `[场景] type=` / `[人物A] skin= pos=` / `[镜头] 0: cut shot=` | 与 local 的 `镜头N (a-b s)：景别·视角 \| …` **互不认**（`parseShotLine` 不认 `0: cut`，`parseBlocks` 不认 `镜头N (`）⇒ **同一个「2」在两种模式下是两种语言**，12 条路径不能自由组合 |
| **api 列是抽样不是契约** | 同输入 3 次 `story_to_macro` → 11 / 11 / 8 个键 | api 的产出不能冻结成期望值；只有 local 列可作契约 |
| `storyboard_to_story` 的 api 版对自由文本降级 | `api/storyboard_to_story.js` 走本地降级 | 会说 "degraded:true" 但界面不一定看得见 |

## 5. 同步契约

> **改本目录必须同时改**：① 对照表（重跑生成器；12 列全变）② `../CLI手册/14-转换路径图.md` ③ `../CLI手册/13-分镜格式契约.md`（若动 `renderStoryboard` 的格式）④ `P-04/P-05` 卡（local 侧依赖）⑤ `Q222-verify-12paths.mjs`（12 条烟测）⑥ 本卡 §2/§4。
> 验证：`Q222-verify-12paths.mjs` + `Q236-align-audit.mjs` + `Q236-coverage.mjs`。
