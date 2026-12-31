# Node 手册 · 17 · category

> 权威表行号：17｜侧：act｜职责：派生｜执行层：✓消费
> 写作规范：ASD-STE100。一句一义。主动语态。术语统一。

## 1. 语义
`category` 是由 type 唯一确定的派生分类。它不进宏语言、不进事件链，消费点在 UI 节点配色与小地图语义。CLI 手写的值会被重算覆盖。

## 2. 值域
- 枚举：`movement` / `standard` / `exaggerated` / `pose`。
- addNode 派生：`js/cut-player.js:888`（isMovementType ? movement : standard）。
- import 重算：`js/cut-player.js:2566-2568`（movement / pose / intensity>1 ? exaggerated : standard）。

## 3. 落到哪
- 动作节点：`tracks[].nodes[].category`。
- addNode 写入：`js/cut-player.js:888`。
- importMacroLanguage 写入：`js/cut-player.js:2566-2568`。
- buildMacro 不搬（`js/cut-player.js:2118-2175`）；macroToLanguage 不写（`js/macro-system.js:678-725`）。

## 4. 文本表达
- 无宏拼写（派生字段，IR schema 不含 category，`js/converters/macro-ir.js:127-147`）。
- 无分镜槽位。

## 5. 五段通路现状

| 段 | 状态 | 证据 |
|---|---|---|
| 落盘 | 通（派生） | cut-player.js:888 / :2566 |
| 写宏文本 | 断 | macro-system.js:678-725 无 category |
| 读宏文本 | 断 | parseActionLine 无 category 键 |
| 存盘透传 | 断 | buildMacro:2118-2175 不搬，import 重算 |
| 执行层消费 | 断（事件链） | cinematic.js 零命中；UI 配色 cut-player.html:8347-8349 |

## 6. 已知缺陷
1. **P22 派生覆盖**：CLI 写 category 被重算覆盖（Q162 P22，`js/cut-player.js:888`；拒绝表 `js/cam-param-guard.js:24`）。
2. **六方全不可见**：Q162 fields.category 六方全 `-`（`Q162-snapshot.json:265-278`）。
3. **未查清**：事件链零读取已由 grep 证实；权威表 ✓消费 的消费点定位为 UI 配色（`cut-player.html:8348`），浏览器渲染实测未做。下一步：开页面选中 movement/pose 节点，核对色块是否按 category 上色。
