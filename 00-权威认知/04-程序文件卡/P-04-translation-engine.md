# P-04 · `js/translation-engine.js` — local 侧多步引擎（"假节点"现场）

> **程序文件**：`盒子剪辑台/js/translation-engine.js`（752 行）

## 1. 因何而存在

它是 **local 模式的调度器**：把"故事↔分镜↔宏"的方向拆成有序步骤，逐步执行并产出 trace 给界面展示。

但要注意它的真实定位——**它不是算法本体，是调度壳**：多数步骤只写 `ctx` 供后续步骤用，真正的生成发生在委托出去的函数里。

## 2. 对外契约

| 导出 | 位置 | 说明 |
|---|---|---|
| `translationEngine.convert(from, to, input)` | `L:749` 实例 | 返回 `{output, reasoning:{trace, analysis, contract}}` |
| `PROCEDURES` | `L:50` | 四个方向：`story_to_storyboard` 9 步 / `storyboard_to_macro` 7 步 / `macro_to_storyboard` 3 步 / `storyboard_to_story` 2 步 |

**跨级**（`story→macro`、`macro→story`）不是 PROCEDURES，而是**两次 `convert()` 串联 + 文本往返**。

## 3. 关键入口

| 位置 | 内容 |
|---|---|
| `L:220` | `story_to_storyboard` 末步：`_storyToStoryboard(ctx.input)`——**只读 input** |
| `L:426` | `storyboard_to_macro` 里产出 **`move trajectory=…`（无 `to`/`lookAt`）** ← 第236轮 S1 的唯一来源 |
| `L:424` | 产出 `cut shot=…`（**无 `subject`**）⇒ 缺省取 A/B 中点 ← S2 |
| `L:416` / `L:435` | 把 `fade_in` / `fade_out` 写进 `[镜头]` 段 ⇒ **自动注入事件**（非幽灵节点，见 P-01 纠错）← 原 S4 判定已作废 |

## 4. 改它会波及什么（对应矩阵）

- 对照表 **`1→3 local` / `2→3 local` 两列**（local 侧宏产出的主路径）。
- `../CLI手册/14-转换路径图.md`、`08-工作台层次总图.md` L6 转换层（宏观现状）。原 `03-规格书/0-六方对比现状认知` 未迁入。

## 5. 已知缺陷

| 缺陷 | 证据 | 说明 |
|---|---|---|
| **前 8 步对产物零贡献** | 末步只读 `ctx.input`（`L:220`） | 9 步里真正影响产物的只有 1 步（第231轮死步检测） |
| **`move` 不带 `to`** | `L:426` | 执行层 `moveTo(undefined)` → TypeError 被吞 → 镜头不动 |
| **`cut` 不带 `subject`** | `L:424` | 全部镜头拍 A/B 中点 |
| **跨级靠文本往返** | `story→macro` = 两次 convert | 每跳一次 serialize→parse 就有损 |

## 6. 同步契约

> **改本文件必须同时改**：① 对照表 `1→3 local` / `2→3 local` 两列（重跑）② `../CLI手册/14-转换路径图.md` ③ `08-工作台层次总图` L6（若步骤数变）④ `判据/Q231-engine-baseline` 的基线（产物会变则必须人工确认）⑤ 本卡 §5。
> 验证：`Q231-verify-engine-contract.mjs` + `Q231-engine-baseline.mjs` + `Q227-a2-baseline.cjs`。
