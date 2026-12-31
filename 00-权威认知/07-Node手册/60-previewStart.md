# Node 手册 · 60 · previewStart

> 权威表行号：60｜侧：act｜职责：引擎专属｜执行层：✓消费
> 写作规范：ASD-STE100。一句一义。主动语态。术语统一。

## 1. 语义

`previewStart` 是 pose 序列首帧的压缩缩略图 dataURL。它由 pose-studio-dual.html 截屏产出，经 postMessage 传给 replaceNodeWithPose 落字段。本函数只落字段不渲染。

## 2. 值域

- 类型：string，压缩后的缩略图 dataURL（JPEG/PNG）。
- 缺省：不传则不写（`if (poseDef.previewStart)`）。证据：`js/cut-player.js:1311`。
- Q162 六方可见性为 `?`（未查清，Q162-snapshot.json:715-728）。

## 3. 落到哪

- 动作节点：`tracks[].nodes[].previewStart`。
- 写入点：`replaceNodeWithPose` `js/cut-player.js:1311`。
- 产出方：`pose-studio-dual.html:4639`（compressPreviewToThumb）→ postMessage `:4654`。

## 4. 文本表达

- 无宏拼写（引擎专属）。macroToLanguage 不写，parseActionLine 不解析，不进存盘模型。

## 5. 五段通路现状

| 段 | 状态 | 证据 |
|---|---|---|
| 落盘 | 通（内存） | cut-player.js:1311 |
| 写宏文本 | 断 | 无序列化位 |
| 读宏文本 | 断 | 无解析位 |
| 存盘透传 | 断 | 不进存盘模型 |
| 执行层消费 | 断（源码定位/待验证） | 全仓 grep 无 node.previewStart 读取点；pose-preview.js 零引用 |

## 6. 已知缺陷

1. **无读取点**：除发送方 pose-studio-dual.html:4654 外，js/html 全仓无 `node.previewStart` 消费；缩略图落字段后不渲染。下一步：按字节扫描 cut-player.html 桥接端 onmessage 是否回读该字段。
2. Q162 六方 `?` 未查清。
