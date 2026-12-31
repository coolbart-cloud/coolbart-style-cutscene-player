# Node 手册 · 56 · trajectory

> 权威表行号：56｜侧：cam｜职责：算法应产出｜执行层：✗无
> 写作规范：ASD-STE100。一句一义。主动语态。术语统一。

## 1. 语义

`trajectory` 是中文运镜轨迹词（如「拉镜」「推镜」「环绕」），供分镜展示，不是执行参数。执行层认的是 `rig=<20 个函数镜头 id>`。node 层无该字段落点。

## 2. 值域

- 类型：string，中文词或英文词。解析正则 `[\w\u4e00-\u9fa5]+`：`js/macro-system.js:397`。
- **不在白名单**：cam-param-guard.js 三个来源数组 FROM_SNAPSHOT(:47-51)、FROM_ADDCAMERANODE(:54-57)、FROM_ADDNODE(:60-65) 均无 trajectory ⇒ `setCameraParam` 写它被拒（:163-168 unknown）。

## 3. 落到哪

- node 无落点。addCameraNode（cut-player.js:1655-1707）、importMacroLanguage（:2654-2702）、buildMacro 自由镜头（:1991-2038）均不写 `node.trajectory`。

## 4. 文本表达

- 宏语言：`trajectory=拉镜`。解析：`js/macro-system.js:397-398`（第232轮补回）。
- 序列化：`js/macro-system.js:634-636`，限 move/orbit/follow。
- 分镜语法：1→2 local 槽位产出（权威表行56 S）。

## 5. 五段通路现状

| 段 | 状态 | 证据 |
|---|---|---|
| 落盘 | 断 | 三个写入口均不写 node.trajectory |
| 写宏文本 | 通 | macro-system.js:634-636 |
| 读宏文本 | 通 | macro-system.js:397-398 |
| 存盘透传 | 断 | importMacroLanguage 不写 node ⇒ 重载丢失 |
| 执行层消费 | 断 | macroToTimeline:1453-1653 零命中；cinematic.js 零读取；唯一展示出口 macroToStoryboard：trajByTime 收集 translation-agent.js:3044-3045 → motionName 消费 :3087(orbit)/:3094(move/follow) 写入 last.motion |

## 6. 已知缺陷

1. **S5（第236轮）**：`trajectory=拉镜` 无执行消费者，算法的运镜意图在播放链不存在。映射表现成未接线：`js/shot-lexicon.js:203 matchRigByText`（推镜→dolly_in、环绕→arc），仅 translation-agent.js:2939（_inferCinematicCamera 内）调用过一次，translation-engine.js:426 路径没用。证据：第236轮审计 S5（:185-196）。
2. **权威表口径已对齐（本轮R250复核闭环）**：权威表行56 现行口径为「白名单与拒绝表均未登记（第三态）」，与代码一致；旧版「图例误列白名单」的登记已不存在，本条关闭。
