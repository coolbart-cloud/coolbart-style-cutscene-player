# Node 手册 · 55 · easing

> 权威表行号：55｜侧：cam｜职责：算法应产出｜执行层：✗无
> 写作规范：ASD-STE100。一句一义。主动语态。术语统一。

## 1. 语义

`easing` 是镜头过渡的缓动函数名。编译层只有 group/converge 分支携带它到执行事件。node 层无该字段落点：app 任何写入口都不写 `node.easing`。

## 2. 值域

- 类型：string。Easing 表 8 键：linear / easeInQuad / easeOutQuad / easeInOutQuad / easeInCubic / easeOutCubic / easeInOutCubic / easeInOutSine。证据：`js/cinematic.js:63-72`。
- 未知名兜底 easeInOutCubic：`js/cinematic.js:209`。
- 白名单含 easing（`js/cam-param-guard.js:56` FROM_ADDCAMERANODE），但无 node 写入点。

## 3. 落到哪

- node 无落点。addCameraNode（cut-player.js:1655-1707）、`_applyCamFieldsToNode`（:1803-1828）、`_snapshotCamFields`（:1715-1762）、buildMacro 自由镜头（:1991-2038）、importMacroLanguage（:2654-2702）均不写 `node.easing`。

## 4. 文本表达

- 宏语言：`easing=name`。解析：`js/macro-system.js:344` → `:382`。
- 序列化：`js/macro-system.js:657`（app 侧 cam.easing 恒 undefined，实际不产出）。
- 分镜语法：无槽位。

## 5. 五段通路现状

| 段 | 状态 | 证据 |
|---|---|---|
| 落盘 | 断 | 五个写入口均不写 node.easing |
| 写宏文本 | 通（空转） | macro-system.js:657 |
| 读宏文本 | 通 | macro-system.js:344→:382 |
| 存盘透传 | 断 | importMacroLanguage:2654-2702 不写；buildMacro 不搬 |
| 执行层消费 | △仅 converge | macro-system.js:1648 → cinematic.js:2050；move/shot/cut 编译不携带 |

## 6. 已知缺陷

1. **S6（第236轮）**：easing 只对 converge 有意义，但导入层不落、buildMacro 不搬 ⇒ 宏文本写的 `easing=` 永远到不了 converge。证据：第236轮审计 S6（:200-204）；编译携带点 macro-system.js:1648。
2. cinematic.js 的 move(:1689) 与 shot/cut(:1820/:1825/:1838/:1874/:1942) 也读 `action.easing`，但这些分支编译不携带，恒走缺省。
