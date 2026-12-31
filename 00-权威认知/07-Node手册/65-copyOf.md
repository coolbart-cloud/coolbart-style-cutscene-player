# Node 手册 · 65 · copyOf

> 权威表行号：**不在权威表 62 行内**（第三态，见第 2 节）｜侧：cam｜职责：组合机位｜执行层：✓消费（仅 `camera_cut`）
> 写作规范：ASD-STE100。一句一义。主动语态。术语统一。
> **本篇补写于第 4 轮完整性核验**：`node.copyOf` 在导入侧被实际写入，且执行层有消费者，但 01~64 篇与主索引均未收录。

## 1. 语义

`copyOf` 是**副本来源引用**。它记录「这份机位复制自哪个动作节点」。

`copyOf` 指向 `tracks[]` 里的**动作节点 id**，不是相机轨节点 id。这条区分写在 `js/cut-player.js:1706` 的注释里，是把 `copyOf` 接错对象时最常见的错。

`copyOf` 与 `lane` 是两个键。`copyOf` 回答「复制自谁」，`lane` 回答「占第几号位」。二者通常同时出现，但 `lane>0` 可以没有 `copyOf`（自由机位副本），`copyOf` 也可以 `lane=0`。

## 2. 值域

- 类型：字符串，节点 id。
- 空值不落字段。写入前判空：`if (camDef.copyOf) node.copyOf = camDef.copyOf;`（`js/cut-player.js:1709`）。
- 导入时经 `nodeIdMap` 重映射：`nodeIdMap.get(cam.copyOf) ?? cam.copyOf`（`:2802`）。来源节点若走「新生 id」分支，映射后仍指向原 id，副本因此可能变孤儿。
- **不在白名单，也不在拒绝表**。`js/cam-param-guard.js:58` 写明「copyOf **刻意不进本表**（N-04 裁决）：副本来源是归属引用」。所以 CLI 的 `setCameraParam` 不能写它。这是与 `trajectory` 同类的第三态，不是遗漏。

## 3. 落到哪

| 位置 | 写入点 | 说明 |
|---|---|---|
| `node.copyOf`（自由 cut 镜头） | `js/cut-player.js:1709` | `addCameraNode` |
| `node.copyOf`（宏导入） | `js/cut-player.js:2902` | `importMacroLanguage`，写的是映射后的值 |
| `entry.copyOf`（挂载 entry） | `js/cut-player.js:2064` | 写进了 entry，但 `buildMacro` 不搬它 ⇒ **死写**（`:1842` 注释点名） |
| 副本节点 | `js/cut-player.js:3247` | `createCopy` 写入 `copyOf: src.id` |

执行层消费在 `js/cinematic.js:1980-1986`：`camera_cut` 执行前调 `ctx.evaluateCopyValidity({copyOf})`，不合法就跳过；合法则写 `activeCamIdentity = {copyOf, lane}`。

## 4. 文本表达

- 宏语法：`copyOf=<id>`，位于 `shot` 行参数区。
- 解析：`const copyOfMatch = params.match(/copyOf\s*=\s*([\w-]+)/);`（`js/macro-system.js:401-403`）。
- 渲染：`if (cam.copyOf) line += ' copyOf=' + cam.copyOf;`（`js/macro-system.js:691`）。
- **稀疏风格**：无 `copyOf` 时整段不输出 ⇒ 老工程宏文本逐字节不变（`:689` 注释）。
- 分镜语法：无槽位。

## 5. 五段通路现状

| 段 | 状态 | 证据 |
|---|---|---|
| ① 落盘（node） | ✓ 通 | `cut-player.js:1709`、`:2902`、`:3247` |
| ② 写宏 | ✓ 通 | `macro-system.js:691` |
| ③ 读宏 | ✓ 通 | `macro-system.js:401-403` |
| ④ 存盘透传 | ✗ **断** | 挂载 entry 写了 `copyOf`（`:2064`），`buildMacro` 不搬 ⇒ 挂载路径丢 |
| ⑤ 执行消费 | ✓ 通 | `cinematic.js:1980-1986` |

第四段断裂不是缺陷，是 N-04 的裁决结果：`copyOf` 只对自由 cut 镜头有消费者，挂载镜头上写它没有读者。

## 6. 已知缺陷

- **孤儿副本**：`copyOf` 指向的节点被删后，宏里仍编译出 `camera_cut` 抢画面。导出侧过滤：`macro.camera.filter(c => !c.copyOf || this.evaluateCopyValidity(c).ok)`（`cut-player.js:2373`）。判定入口 `evaluateCopyValidity`（`:3206`）对空 `copyOf` 返 `{ok:false, reason:'orphan'}`。
- **副本上限 4**：导入时超过 4 份即拦截并告警（`:2906-2909`）。创建侧同样限制（`:3235`）。
- **同 lane 去重**：`createCopy` 拒绝「同来源 + 同 lane」的重复创建（`:3231`）。
- **排序权**：有副本或 `lane>0` 的机位排序权为 `100 + lane`，压过人物（`:2347`）。`lane=0` 的副本因此与 `lane` 缺失无法区分。
- **`copyOf` 无法经 CLI 写入**（第 2 节的第三态）。改副本关系只能走 UI 或宏文本。
