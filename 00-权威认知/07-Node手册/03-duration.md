# Node 手册 · 03 · duration

> 权威表行号：3｜侧：both｜职责：算法应产出｜执行层：✓消费  
> 写作规范：ASD-STE100。一句一义。主动语态。术语统一。
## 1. 语义

`duration` 是节点持续时间，单位秒。它决定节点从起始到结束的长度。动作节点和镜头节点都使用此字段。

## 2. 值域

- 类型：非负浮点数。
- 缺省值：动作节点2秒（`js/cut-player.js:890`）；镜头cut类型0，其余2（`:2658`）。
- 执行层各分支独立缺省：move=2/follow=3/orbit=5/shot=1.2/cut=1.2/rig=2/group/converge=1.5。证据：`js/macro-system.js:1460-1645`。

## 3. 落到哪

- 动作节点：`tracks[].nodes[].duration`。写入：`js/cut-player.js:890`（`actionDef.duration || 2`）、`:2580`（`act.duration || 2`）。
- 镜头节点：`cameraTrack.nodes[].duration`。写入：`js/cut-player.js:2658`（`cam.duration || (cam.type==='cut'?0:2)`）。

## 4. 文本表达

- 宏语言：`dur=<秒>`。镜头行解析`js/macro-system.js:280`→`:354`；动作行`:418`→`:445`。
- 分镜语法：时间区间`(0.0-2.6s)`，duration=右端-左端。
- 序列化：镜头行`js/macro-system.js:653`；动作行`:697`（均`if duration!==undefined`）。

## 5. 五段通路现状

| 段     | 状态 | 证据                                                  |
| ----- | -- | --------------------------------------------------- |
| 落盘    | 通  | cut-player.js:890/:2580/:2658                       |
| 写宏文本  | 通  | macro-system.js:653/:697                            |
| 读宏文本  | 通  | macro-system.js:280→354/:418→445                    |
| 存盘透传  | 通  | importMacroLanguage回写duration                       |
| 执行层消费 | 通  | 各分支`cam.duration \|\| N`（macro-system.js:1460-1645） |

## 6. 已知缺陷

1. **duration=0除零风险**：若真为0，执行层elapsed/duration产出NaN。Q162 F09d。当前cut缺省0但执行层`??1.2`兜底不触发。
2. **truthy丢零值**：`act.duration || 2`模式下显式0被回退。仅cut用`??`正确处理0。证据：`js/cut-player.js:890/:2580`。
3. **各分支缺省不一致**：同一缺失在不同镜头类型回退0/1.2/1.5/2/3/5。证据：`js/macro-system.js:1460-1645`。
