# Node 手册 · 58 · poseKeyframes

> 权威表行号：58｜侧：act｜职责：引擎专属｜执行层：✓消费
> 写作规范：ASD-STE100。一句一义。主动语态。术语统一。

## 1. 语义

`poseKeyframes` 是 pose 节点的完整关键帧序列数组，每项 `{ time, dur, joints }`。time 是相对序列起点的偏移秒。它只存在于内存节点模型，不进宏文本。播放时 buildMacro 把每个关键帧展开为独立 pose action。

## 2. 值域

- 类型：array，元素 `{ time:number, dur:number, joints:object }`。
- 门控：`Array.isArray(node.poseKeyframes) && length > 0` 才走展开路径（`js/cut-player.js:2075`）。
- joints 必须是非空关节快照对象，解析不出的行被过滤（`:1246-1248`）。
- Q162 六方可见性为 `?`（未查清，Q162-snapshot.json:655-668）。

## 3. 落到哪

- 动作节点：`tracks[].nodes[].poseKeyframes`。
- 写入点：`replaceNodeWithPose` `js/cut-player.js:1272`（`node.poseKeyframes = keyframes`）。
- 不进 addNode、不进 importMacroLanguage、不进宏文本。

## 4. 文本表达

- 无宏拼写（引擎专属）：macroToLanguage 不写、parseActionLine 不解析。输入契约来自 pose-studio macroText，由 replaceNodeWithPose 内部解析（cut-player.js:1226-1247）。

## 5. 五段通路现状

| 段 | 状态 | 证据 |
|---|---|---|
| 落盘 | 通（内存） | cut-player.js:1272 |
| 写宏文本 | 断 | 不进宏文本，注释 :1207 |
| 读宏文本 | 断 | 无解析位 |
| 存盘透传 | 断 | 不进存盘模型；往返塌缩为多个单快照节点 |
| 执行层消费 | 通 | buildMacro:2075-2103 展开 → macro-system.js:1822 → cinematic.js:1587-1589 |

## 6. 已知缺陷

1. **往返塌缩**：exportMacroLanguage 写多行 pose，importMacroLanguage 每行重建一个节点 ⇒ 序列往返后变成多个独立 pose 节点，poseKeyframes 结构丢失（播放效果不变）。证据：cut-player.js:1205-1207 注释。
2. Q162 六方 `?`：投影侧是否读该字段未查清。下一步：按字节扫描 cut-player.html 中 poseKeyframes 引用。
