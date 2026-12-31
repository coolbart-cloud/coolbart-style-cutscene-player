# Node 手册 · 06 · blend2d

> 权威表行号：6｜侧：act｜职责：算法应产出｜执行层：✗丢失
> 写作规范：ASD-STE100。一句一义。主动语态。术语统一。

## 1. 语义
`blend2d` 是 walk/run 的 2D 移动混合坐标 `{x, y}`。解析层、序列化层、事件层、执行消费者都存在，但 node 无落点。它是动作侧字段，node 链路到不了执行层。

## 2. 值域
- 类型：对象 `{ x: number, y: number }`。宏文本 `blend2d=x,y`。
- 解析：`js/macro-system.js:423`（`blend2d\s*=\s*([\d.]+)\s*,\s*([\d.]+)`）→ `:458` 组装对象。
- IR schema 声明：`js/converters/macro-ir.js:141`。
- UI 可达：无控件。

## 3. 落到哪
- **node 无落点**：addNode 字面量（`js/cut-player.js:884-912`）无 blend2d；importMacroLanguage（`:2574-2627`）不写；buildMacro（`:2118-2175`）不搬。
- 白名单含此键：`js/cam-param-guard.js:62`（FROM_ADDNODE），但放行后无存储点。

## 4. 文本表达
- 宏语言：`blend2d=x,y`。解析：`js/macro-system.js:423` → `:458`。
- 序列化：`js/macro-system.js:714`。
- 分镜语法：无槽位。

## 5. 五段通路现状

| 段 | 状态 | 证据 |
|---|---|---|
| 落盘 | 断 | cut-player.js:884-912 / :2574-2627 零赋值 |
| 写宏文本 | 通 | macro-system.js:714（仅宏对象层） |
| 读宏文本 | 通 | macro-system.js:423→:458 |
| 存盘透传 | 断 | cut-player.js:2118-2175 不搬 |
| 执行层消费 | 断 | 事件 :1730 携带；cinematic.js:1452/:1469 读，但 node 喂不进事件 |

## 6. 已知缺陷
1. **白名单有、node 无落点**：权威表 ★★ 四字段之一（`01-对照表/node字段×12算法-对照表.md:27,197`）。
2. **执行消费者存在但接不上**：`js/characters.js:2303` setMoveBlend2D；cinematic.js:1455/:1472 调用。
3. 第236轮审计 :21 列 29 个零产出键，blend2d 在 :73 清单内。
