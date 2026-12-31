# Node 手册 · 05 · blend

> 权威表行号：5｜侧：act｜职责：算法应产出｜执行层：✓消费
> 写作规范：ASD-STE100。一句一义。主动语态。术语统一。

## 1. 语义
`blend` 是手动覆盖的动作过渡时长（秒）。`undefined` 表示交还底层 TransitionConfig 自动规则。它是动作节点字段，镜头节点不使用。执行层把它写入 blender 的 `_manualDuration` 通道。

## 2. 值域
- 类型：浮点秒。`undefined` = 自动规则。证据：`js/cut-player.js:895-896` 注释与赋值。
- 解析正则 `[\d.]+`：`js/macro-system.js:421`。
- UI 可达：无独立控件；仅预览读取 `cut-player.html:4906`。CLI/宏可写。

## 3. 落到哪
- 动作节点：`tracks[].nodes[].blend`。
- addNode 写入：`js/cut-player.js:896`（`blend: actionDef.blend`）。
- importMacroLanguage 写入：`js/cut-player.js:2585`（`blend: act.blend`）。

## 4. 文本表达
- 宏语言：`blend=<秒>`。解析：`js/macro-system.js:421` → `:448` 赋值。
- 序列化：`js/macro-system.js:712`（`!== undefined` 才写）。
- buildMacro 搬运：`js/cut-player.js:2127`。
- 分镜语法：无槽位（权威表 1→2 local 列为 ·）。

## 5. 五段通路现状

| 段 | 状态 | 证据 |
|---|---|---|
| 落盘 | 通 | cut-player.js:896 / :2585 |
| 写宏文本 | 通 | macro-system.js:712 |
| 读宏文本 | 通 | macro-system.js:421→:448 |
| 存盘透传 | 通 | cut-player.js:2127 |
| 执行层消费 | 通 | macro-system.js:1913 附加；cinematic.js:1372-1373 |

## 6. 已知缺陷
1. **Q162 快照误标**：快照记 `inNodeWrite:false`（`Q162-snapshot.json:250-263`），但代码在对象字面量键写入（`:896`/`:2585`），快照扫描未识别字面量键。
2. **六方全不可见**：Q162 fields.blend 六方全 `-`（`Q162-snapshot.json:250-263`）。
3. Q238 未覆盖动作字段，执行层为代码定位、待实测。
